import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOG_FILE = path.resolve(__dirname, '..', '..', 'llm_requests.log');
const LOG_ENABLED = process.env.LLM_LOG === '1';
const LOG_MAX_BYTES = parseInt(process.env.LLM_LOG_MAX_BYTES || '10485760', 10);

/**
 * Append a structured entry to the LLM request log file (opt-in via LLM_LOG=1).
 * Rotates to llm_requests.log.1 once LLM_LOG_MAX_BYTES is reached.
 */
function logLLMExchange(entry) {
  if (!LOG_ENABLED) return;
  // Never persist credentials, even if a caller passes them in
  const line = JSON.stringify(entry, (k, v) => (/^(apikey|authorization|headers)$/i.test(k) ? undefined : v)) + '\n';
  try {
    if (fs.statSync(LOG_FILE, { throwIfNoEntry: false })?.size >= LOG_MAX_BYTES) {
      fs.renameSync(LOG_FILE, LOG_FILE + '.1');
    }
    fs.appendFileSync(LOG_FILE, line);
  } catch (err) {
    console.error('Failed to write LLM log:', err.message);
  }
}

/**
 * Outbound rate limiter — spaces requests at least `intervalMs` apart
 * (default 3000 ms ≈ 0.33 req/s). One instance per Game, shared by its
 * white and black clients.
 */
export class RateLimiter {
  constructor(intervalMs = 3000) {
    this.intervalMs = intervalMs;
    this.nextAllowedAt = 0;
  }

  wait() {
    const now = Date.now();
    const wait = Math.max(0, this.nextAllowedAt - now);
    this.nextAllowedAt = Math.max(now, this.nextAllowedAt) + this.intervalMs;
    return wait > 0 ? new Promise(resolve => setTimeout(resolve, wait)) : Promise.resolve();
  }
}

export const DEFAULT_TIMEOUT_MS = parseInt(process.env.LLM_TIMEOUT_MS, 10) || 120000;

/**
 * Returns the length of the longest suffix of `text` that matches a
 * prefix of `tag`.  Used to detect partial `<think>` / `</think>` tags
 * at the boundary of a streaming chunk.
 */
function trailingPartialMatch(text, tag) {
  const maxLen = Math.min(text.length, tag.length - 1);
  for (let len = maxLen; len >= 1; len--) {
    if (text.endsWith(tag.slice(0, len))) return len;
  }
  return 0;
}

/**
 * Streaming HTTP client for OpenAI-compatible LLM APIs.
 * Ported from LLMClient.java.
 */
export class LLMClient {
  constructor(apiUrl, apiKey, model, { rateLimiter, temperature = 0.3, maxTokens = 4096, reasoningEffort = null, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    this.apiUrl = apiUrl;
    this.apiKey = apiKey;
    this.model = model;
    this.rateLimiter = rateLimiter || new RateLimiter();
    this.temperature = temperature;
    this.maxTokens = maxTokens;
    this.reasoningEffort = reasoningEffort;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Sends a streaming chat completion request.
   * Rate-limited by this client's RateLimiter (shared per game).
   * @param {string} systemPrompt
   * @param {string} userMessage
   * @param {(type: string, text: string) => void} onChunk  callback for streamed chunks
   * @param {AbortSignal} [signal]  caller cancellation; rejects with the abort reason
   * @returns {Promise<string>} the final content (the move)
   */
  async chat(systemPrompt, userMessage, onChunk, signal) {
    await this.rateLimiter.wait();
    signal?.throwIfAborted();
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    // Timeouts must surface as a message containing "timeout" (Game refunds clock time on it)
    const fail = (err) => {
      if (timeoutSignal.aborted && !signal?.aborted) throw new Error(`LLM request timeout after ${this.timeoutMs}ms`);
      throw err;
    };
    const requestTimestamp = new Date().toISOString();
    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ];
    const body = JSON.stringify({
      model: this.model,
      messages,
      temperature: this.temperature,
      max_tokens: this.maxTokens,
      ...(this.reasoningEffort && { reasoning_effort: this.reasoningEffort }),
      stream: true,
    });

    const res = await fetch(this.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body,
      signal: combined,
    }).catch(fail);

    if (!res.ok) {
      const errText = await res.text().catch(fail);
      logLLMExchange({
        timestamp: requestTimestamp,
        model: this.model,
        apiUrl: this.apiUrl,
        request: { messages },
        error: { status: res.status, body: errText },
      });
      throw new Error(`LLM API returned ${res.status}: ${errText}`);
    }

    let thinkingBuf = '';
    let contentBuf = '';

    // State for parsing <think>...</think> tags that arrive within
    // the content stream (e.g. DeepSeek R1 in some providers).
    let insideThinkTag = false;
    // Partial tag buffer — holds characters that *might* be the start
    // of a <think> or </think> tag but haven't been confirmed yet.
    let tagMatchBuf = '';
    const OPEN_TAG = '<think>';
    const CLOSE_TAG = '</think>';

    /**
     * Route a piece of content text, parsing any inline <think>
     * blocks and forwarding the appropriate chunks.
     */
    const processContentText = (text) => {
      // Append to a working buffer so we can detect tags that span chunks
      let work = tagMatchBuf + text;
      tagMatchBuf = '';

      while (work.length > 0) {
        if (insideThinkTag) {
          // Look for </think>
          const closeIdx = work.indexOf(CLOSE_TAG);
          if (closeIdx !== -1) {
            // Everything before the tag is thinking content
            const thinkPart = work.slice(0, closeIdx);
            if (thinkPart) {
              thinkingBuf += thinkPart;
              if (onChunk) onChunk('thinking', thinkPart);
            }
            insideThinkTag = false;
            work = work.slice(closeIdx + CLOSE_TAG.length);
          } else {
            // Check if the trailing chars could be the start of </think>
            const possiblePartial = trailingPartialMatch(work, CLOSE_TAG);
            if (possiblePartial > 0) {
              const safe = work.slice(0, work.length - possiblePartial);
              if (safe) {
                thinkingBuf += safe;
                if (onChunk) onChunk('thinking', safe);
              }
              tagMatchBuf = work.slice(work.length - possiblePartial);
            } else {
              thinkingBuf += work;
              if (onChunk) onChunk('thinking', work);
            }
            break;
          }
        } else {
          // Look for <think>
          const openIdx = work.indexOf(OPEN_TAG);
          if (openIdx !== -1) {
            // Everything before the tag is real content
            const contentPart = work.slice(0, openIdx);
            if (contentPart) {
              contentBuf += contentPart;
              if (onChunk) onChunk('content', contentPart);
            }
            insideThinkTag = true;
            work = work.slice(openIdx + OPEN_TAG.length);
          } else {
            // Check if trailing chars could be the start of <think>
            const possiblePartial = trailingPartialMatch(work, OPEN_TAG);
            if (possiblePartial > 0) {
              const safe = work.slice(0, work.length - possiblePartial);
              if (safe) {
                contentBuf += safe;
                if (onChunk) onChunk('content', safe);
              }
              tagMatchBuf = work.slice(work.length - possiblePartial);
            } else {
              contentBuf += work;
              if (onChunk) onChunk('content', work);
            }
            break;
          }
        }
      }
    };

    // Process the SSE stream line by line
    const reader = res.body.getReader();
    combined.addEventListener('abort', () => reader.cancel().catch(() => {}), { once: true });
    const decoder = new TextDecoder();
    let buffer = '';
    let rawChunks = []; // collect raw SSE data lines for debug logging

    while (true) {
      const { done, value } = await reader.read().catch(fail);
      if (combined.aborted) fail(combined.reason);
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop(); // keep the last incomplete line

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === 'data: [DONE]') continue;
        if (!trimmed.startsWith('data: ')) continue;
        const json = trimmed.substring(6).trim();
        rawChunks.push(json);

        try {
          const parsed = JSON.parse(json);
          const delta = parsed.choices?.[0]?.delta;
          if (!delta) continue;

          // Thinking / reasoning (native API fields)
          const thinkText = delta.reasoning_content || delta.thinking || null;
          if (thinkText) {
            thinkingBuf += thinkText;
            if (onChunk) onChunk('thinking', thinkText);
          }

          // Content — route through <think> tag parser
          const contentText = delta.content || null;
          if (contentText) {
            processContentText(contentText);
          }
        } catch {
          // Skip malformed JSON chunks
        }
      }
    }

    // Flush any remaining partial-tag buffer as content
    if (tagMatchBuf) {
      if (insideThinkTag) {
        thinkingBuf += tagMatchBuf;
      } else {
        contentBuf += tagMatchBuf;
      }
      tagMatchBuf = '';
    }

    const finalContent = contentBuf.trim();

    // Log the full request/response exchange
    logLLMExchange({
      timestamp: requestTimestamp,
      model: this.model,
      apiUrl: this.apiUrl,
      request: { messages },
      response: {
        content: finalContent,
        thinking: thinkingBuf || null,
        rawChunkCount: rawChunks.length,
        rawFirstChunk: rawChunks[0] || null,
      },
    });

    return finalContent;
  }

  getModel() {
    return this.model;
  }
}
