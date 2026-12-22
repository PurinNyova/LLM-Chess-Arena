import { Board } from './Board.js';
import { MoveHistory } from './MoveHistory.js';
import { LLMClient, RateLimiter } from './LLMClient.js';
import { Color, oppositeColor, colorName } from './Piece.js';
import { boardToAscii, legalMovesList } from './context.js';

const SYSTEM_PROMPT_TEMPLATE =
  'You are playing chess as {{color}}. Respond ONLY with a JSON object containing two keys:\n' +
  '1. "move" — your move in standard algebraic notation (e.g. "e4", "Nf3", "bxd3", "O-O"; promotions must name the piece, e.g. "e8=Q")\n' +
  '2. "dialogue" — a brief explanation of why you chose this move and what strategic goal it serves (1-2 sentences)\n\n' +
  'Consider your every move carefully. When you move a piece, cross-check with the previous location to see if it is legal (trace the movement). ' +
  'Keep a mental image of all the pieces by using the move history.\n\n' +
  'Example response: {"move": "Nf3", "dialogue": "Developing the knight to control the center and prepare for kingside castling."}\n' +
  'Respond with ONLY the JSON object, no extra text.';

const JSON_FORMAT_REMINDER =
  '\n\nRespond ONLY with a JSON object: {"move": "<your move in standard algebraic notation>", "dialogue": "<1-2 sentence explanation>"}';

// OpenAI-style reasoning_effort values; null = don't send (model default)
const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high'];

const clampNum = (v, min, max, def) => {
  const n = Number(v);
  return v == null || v === '' || !Number.isFinite(n) ? def : Math.min(max, Math.max(min, n));
};

/** Validate/clamp per-game LLM options from an untrusted request body. */
export function parseLLMOptions(body = {}) {
  const opts = {
    includeFen: body.includeFen !== false,
    includeAscii: body.includeAscii === true,
    includeLegalMoves: body.includeLegalMoves === true,
    timeoutMs: clampNum(body.timeoutMs, 5000, 600000, undefined),
  };
  for (const side of ['white', 'black']) {
    const prompt = typeof body[`${side}SystemPrompt`] === 'string' ? body[`${side}SystemPrompt`].trim().slice(0, 8000) : '';
    opts[`${side}Temperature`] = clampNum(body[`${side}Temperature`], 0, 2, 0.3);
    opts[`${side}MaxTokens`] = Math.round(clampNum(body[`${side}MaxTokens`], 16, 32768, 4096));
    opts[`${side}SystemPrompt`] = prompt || null;
    opts[`${side}ReasoningEffort`] = REASONING_EFFORTS.includes(body[`${side}ReasoningEffort`]) ? body[`${side}ReasoningEffort`] : null;
  }
  return opts;
}

/** Build the system prompt for a side, from a custom template or the default. */
export function buildSystemPrompt(custom, color) {
  const name = colorName(color);
  if (!custom) return SYSTEM_PROMPT_TEMPLATE.replace('{{color}}', name);
  let prompt = custom.includes('{{color}}')
    ? custom.replaceAll('{{color}}', name)
    : `${custom}\n\nYou are playing as ${name}.`;
  if (!/move/i.test(custom)) prompt += JSON_FORMAT_REMINDER;
  return prompt;
}

/**
 * Manages a chess game between two LLM players.
 * Emits events via a callback so the SSE handler can push them to the client.
 */
export class Game {
  constructor(config, emit) {
    this.startFen = config.fen || null;
    this.board = this.startFen ? Board.fromFEN(this.startFen) : new Board();
    this.currentTurn = this.board.turn || Color.WHITE;
    this.history = new MoveHistory(this.board.fullmoveNumber || 1, this.currentTurn === Color.BLACK);
    this.startDate = new Date();
    this.timeControl = config.baseTime != null ? `${Math.round(config.baseTime * 60)}+${config.increment || 0}` : '-';
    this.result = null;
    this.positionCounts = new Map([[this.board.positionKey(this.currentTurn), 1]]);
    this.positions = [{ board: this.board.toJSON(), lastMove: null }]; // index = ply
    this.maxRetries = config.maxRetries || 3;
    this.emit = emit; // (eventType, data) => void

    // Human side support
    this.humanSide = config.humanSide || null; // 'WHITE', 'BLACK', or null
    this._humanMoveResolve = null; // resolver for human move promise

    const opts = parseLLMOptions(config);
    this.llmOptions = opts;
    this.abortController = null; // in-flight LLM request
    const rateLimiter = new RateLimiter();
    const clientOpts = (side) => ({
      rateLimiter,
      temperature: opts[`${side}Temperature`],
      maxTokens: opts[`${side}MaxTokens`],
      reasoningEffort: opts[`${side}ReasoningEffort`],
      ...(opts.timeoutMs && { timeoutMs: opts.timeoutMs }),
    });
    this.whiteClient = this.humanSide === 'WHITE' ? null : new LLMClient(config.whiteApiUrl, config.whiteApiKey, config.whiteModel, clientOpts('white'));
    this.blackClient = this.humanSide === 'BLACK' ? null : new LLMClient(config.blackApiUrl, config.blackApiKey, config.blackModel, clientOpts('black'));

    this.whiteModel = this.humanSide === 'WHITE' ? 'Human' : config.whiteModel;
    this.blackModel = this.humanSide === 'BLACK' ? 'Human' : config.blackModel;

    this.aborted = false;
    this.snapshots = []; // per applied move: { board, timeWhite, timeBlack, lastMove } (state before it + its from/to)

    // Time control
    const baseTimeMs = config.baseTime != null ? config.baseTime * 60 * 1000 : null; // null = unlimited
    this.timeWhite = baseTimeMs;
    this.timeBlack = baseTimeMs;
    this.increment = (config.increment || 0) * 1000; // seconds → ms
    this.unlimited = baseTimeMs == null;
    this.turnStartedAt = null;
    this.clockInterval = null;
  }

  /** Returns current state snapshot */
  getState() {
    return {
      board: this.board.toJSON(),
      turn: this.currentTurn,
      pgn: this.toFullPGN(),
      fen: this.fen(),
      moveCount: this.history.getMoveCount(),
      result: this.result,
      whiteModel: this.whiteModel,
      blackModel: this.blackModel,
      captured: {
        white: this.board.capturedByWhite,
        black: this.board.capturedByBlack,
      },
      clock: this.unlimited ? null : {
        whiteTime: this.timeWhite,
        blackTime: this.timeBlack,
      },
      humanSide: this.humanSide,
    };
  }

  fen() {
    return this.board.toFEN(this.currentTurn, this.history.fullmoveNumber());
  }

  /** PGN result token for this.result */
  resultToken() {
    const r = this.result || '';
    if (r.startsWith('White wins')) return '1-0';
    if (r.startsWith('Black wins')) return '0-1';
    if (r.startsWith('Draw')) return '1/2-1/2';
    return '*';
  }

  /** Full exportable PGN (headers + movetext + result token) */
  toFullPGN() {
    const d = this.startDate;
    const headers = {
      Event: 'LLM Chess Arena',
      Site: 'LLM Chess Arena',
      Date: `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`,
      Round: '-',
      White: this.whiteModel,
      Black: this.blackModel,
      Result: this.resultToken(),
      TimeControl: this.timeControl,
    };
    if (this.startFen) {
      headers.SetUp = '1';
      headers.FEN = this.startFen;
    }
    return this.history.toFullPGN(headers, this.resultToken());
  }

  /** Runs the full game loop asynchronously */
  async play() {
    this.emit('status', { message: `Game started! White: ${this.whiteModel} vs Black: ${this.blackModel}` });
    this.emit('board', { squares: this.board.toJSON(), turn: this.currentTurn, fen: this.fen() });

    // Start clock tick interval (every 1s) if time control is active
    if (!this.unlimited) {
      this._emitClock();
      this.clockInterval = setInterval(() => {
        if (this.result || this.aborted) {
          clearInterval(this.clockInterval);
          return;
        }
        this._checkFlag();
        this._emitClock();
      }, 1000);
    }

    while (!this.result && !this.aborted) {
      await this._playTurn();
    }

    if (this.clockInterval) {
      clearInterval(this.clockInterval);
      this.clockInterval = null;
    }

    if (this._finishedAt) return; // already announced by _endByUser
    this._finishedAt = Date.now();
    this.emit('gameOver', { result: this.result, pgn: this.toFullPGN() });
  }

  _emitClock() {
    if (this.unlimited) return;
    // Calculate live time remaining for active player
    let whiteTime = this.timeWhite;
    let blackTime = this.timeBlack;
    if (this.turnStartedAt) {
      const elapsed = Date.now() - this.turnStartedAt;
      if (this.currentTurn === Color.WHITE) {
        whiteTime = Math.max(0, whiteTime - elapsed);
      } else {
        blackTime = Math.max(0, blackTime - elapsed);
      }
    }
    this.emit('clock', { whiteTime, blackTime });
  }

  /** Ends the game immediately if the side to move has run out of time mid-turn */
  _checkFlag() {
    if (this.unlimited || !this.turnStartedAt || this.result) return;
    const color = this.currentTurn;
    const remaining = (color === Color.WHITE ? this.timeWhite : this.timeBlack) - (Date.now() - this.turnStartedAt);
    if (remaining > 0) return;
    if (color === Color.WHITE) this.timeWhite = 0;
    else this.timeBlack = 0;
    this.turnStartedAt = null;
    this.result = `${colorName(oppositeColor(color))} wins on time`;
    this.abortController?.abort();
    // Unblock a waiting human turn so the loop exits
    if (this._humanMoveResolve) {
      this._humanMoveResolve(null);
      this._humanMoveResolve = null;
    }
  }

  async _playTurn() {
    const color = this.currentTurn;
    const isHumanTurn = this.humanSide === color;
    const client = color === Color.WHITE ? this.whiteClient : this.blackClient;
    const model = color === Color.WHITE ? this.whiteModel : this.blackModel;
    const pgn = this.history.toPGN();
    const systemPrompt = buildSystemPrompt(this.llmOptions[color === Color.WHITE ? 'whiteSystemPrompt' : 'blackSystemPrompt'], color);
    let moveNumber = this.history.fullmoveNumber();
    let userMessage = pgn || 'Game starts now. Your move.';
    if (this.startFen) userMessage = `The game started from this position (FEN): ${this.startFen}\n${pgn ? `Moves since then: ${pgn}` : 'Your move.'}`;
    if (!isHumanTurn) {
      const { includeFen, includeAscii, includeLegalMoves } = this.llmOptions;
      if (includeFen) userMessage += `\n\nCurrent position (FEN): ${this.board.toFEN(color, moveNumber)}`;
      if (includeAscii) userMessage += `\n\nBoard (uppercase = White, lowercase = Black):\n${boardToAscii(this.board)}`;
      if (includeLegalMoves) userMessage += `\n\nLegal moves: ${legalMovesList(this.board, color).join(', ')}`;
    }

    this.emit('status', {
      message: isHumanTurn
        ? `Your turn (${colorName(color)}) — Move ${moveNumber}`
        : `${colorName(color)}'s turn (${model}) — Move ${moveNumber}`,
    });

    // Start timing this turn
    this.turnStartedAt = Date.now();

    let moveStr = null;
    let appliedMove = null;
    let snapshot = { board: this.board.copy(), timeWhite: this.timeWhite, timeBlack: this.timeBlack };

    if (isHumanTurn) {
      // Wait for human move via promise
      moveStr = await new Promise((resolve) => {
        this._humanMoveResolve = resolve;
      });
      this._humanMoveResolve = null;

      if (this.aborted || this.result) return;

      // Taken here (not at turn start) so a takeback while waiting is respected
      snapshot = { board: this.board.copy(), timeWhite: this.timeWhite, timeBlack: this.timeBlack };
      moveNumber = this.history.fullmoveNumber();

      // Try to apply
      appliedMove = this.board.applyMove(moveStr, color);
      if (!appliedMove) {
        // This shouldn't normally happen since we validate in the endpoint,
        // but handle gracefully
        this.emit('error', { color, model, message: `Invalid move "${moveStr}"`, attempt: 1, maxRetries: 1 });
        return; // Will loop again and wait for another move
      }
    } else {
      // LLM turn (existing logic)
      let lastIllegalMove = null; // Track last illegal move for retry injection
      for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      if (this.aborted || this.result) return;
      try {
        let thinkingBuf = '';

        // Build user message, injecting illegal move warning on retries
        let turnMessage = userMessage;
        if (lastIllegalMove) {
          turnMessage += `\n\nIMPORTANT: Your last move "${lastIllegalMove}" was ILLEGAL. That move is not valid in the current position. Please carefully analyze the board and provide a different, legal move.`;
        }

        // Call LLM with streaming
        this.abortController = new AbortController();
        const rawResponse = await client.chat(systemPrompt, turnMessage, (type, text) => {
          if (type === 'thinking') {
            thinkingBuf += text;
            this.emit('thinking', { color, model, text, accumulated: thinkingBuf });
          }
        }, this.abortController.signal);
        // Game may have ended (flag fall / stop / resign) while awaiting the LLM
        if (this.aborted || this.result) return;

        const parsed = this._parseResponse(rawResponse);
        moveStr = parsed.move;

        this.emit('chat', {
          color,
          model,
          raw: rawResponse,
          move: moveStr,
          dialogue: parsed.dialogue,
          thinking: thinkingBuf || null,
          attempt,
          moveNumber,
        });

        // Try to apply
        appliedMove = this.board.applyMove(moveStr, color);

        if (appliedMove) {
          break;
        } else {
          lastIllegalMove = moveStr;
          this.emit('error', {
            color,
            model,
            message: `Invalid move "${moveStr}"`,
            attempt,
            maxRetries: this.maxRetries,
          });
          // Brief cooldown before retrying in case of transient API issues
          await new Promise(r => setTimeout(r, 1000));
        }
      } catch (err) {
        if (this.aborted || this.result) return; // stopped / flagged: not a failed attempt
        this.emit('error', {
          color,
          model,
          message: err.message,
          attempt,
          maxRetries: this.maxRetries,
        });

        // Refund 2 minutes on fetch/network errors
        if (!this.unlimited && (err.message.toLowerCase().includes('fetch') || err.message.toLowerCase().includes('econnrefused') || err.message.toLowerCase().includes('network') || err.message.toLowerCase().includes('enotfound') || err.message.toLowerCase().includes('timeout'))) {
          const REFUND_MS = 2 * 60 * 1000; // 2 minutes
          if (color === Color.WHITE) {
            this.timeWhite += REFUND_MS;
          } else {
            this.timeBlack += REFUND_MS;
          }
          this._emitClock();
          this.emit('status', { message: `2 minutes refunded to ${colorName(color)} due to API error` });
        }

        if (attempt === this.maxRetries) break;
      }
    }

    if (!appliedMove) {
      this.result = `${colorName(oppositeColor(color))} wins by forfeit (${colorName(color)} failed to make a legal move)`;
      return;
    }
    } // end else (LLM turn)

    // Deduct time and add increment
    if (!this.unlimited && this.turnStartedAt) {
      const elapsed = Date.now() - this.turnStartedAt;
      if (color === Color.WHITE) {
        this.timeWhite = Math.max(0, this.timeWhite - elapsed) + this.increment;
        if (this.timeWhite <= 0) {
          this.timeWhite = 0;
          this.result = `${colorName(oppositeColor(color))} wins on time`;
          this._emitClock();
          return;
        }
      } else {
        this.timeBlack = Math.max(0, this.timeBlack - elapsed) + this.increment;
        if (this.timeBlack <= 0) {
          this.timeBlack = 0;
          this.result = `${colorName(oppositeColor(color))} wins on time`;
          this._emitClock();
          return;
        }
      }
      this.turnStartedAt = null;
      this._emitClock();
    }

    this.history.addMove(appliedMove.san);
    this.snapshots.push({ ...snapshot, lastMove: { from: appliedMove.from, to: appliedMove.to } });
    this.positions.push({ board: this.board.toJSON(), lastMove: { from: appliedMove.from, to: appliedMove.to } });

    this.emit('move', {
      color,
      model,
      notation: appliedMove.san,
      from: appliedMove.from,
      to: appliedMove.to,
      moveNumber,
    });

    this.emit('board', {
      squares: this.board.toJSON(),
      turn: oppositeColor(color),
      fen: this.board.toFEN(oppositeColor(color), this.history.fullmoveNumber()),
      lastMove: { from: appliedMove.from, to: appliedMove.to },
      captured: {
        white: this.board.capturedByWhite,
        black: this.board.capturedByBlack,
      },
    });

    // Check game-over conditions
    const opponent = oppositeColor(color);

    if (this.board.isCheckmate(opponent)) {
      this.result = `${colorName(color)} wins by checkmate!`;
      return;
    }
    if (this.board.isStalemate(opponent)) {
      this.result = 'Draw by stalemate';
      return;
    }
    if (this.board.isFiftyMoveDraw()) {
      this.result = 'Draw by 50-move rule';
      return;
    }
    const key = this.board.positionKey(opponent);
    const count = (this.positionCounts.get(key) || 0) + 1;
    this.positionCounts.set(key, count);
    if (count >= 3) {
      this.result = 'Draw by threefold repetition';
      return;
    }
    if (this.board.isInsufficientMaterial()) {
      this.result = 'Draw by insufficient material';
      return;
    }
    if (this.board.isInCheck(opponent)) {
      this.emit('status', { message: `${colorName(opponent)} is in check!` });
    }
    if (this.history.getMoveCount() >= 300) {
      this.result = 'Draw by excessive length (150+ moves)';
      return;
    }

    this.currentTurn = opponent;
  }

  /**
   * Parse the LLM response, trying JSON first, then falling back to regex.
   * Returns { move: string, dialogue: string | null }
   */
  _parseResponse(response) {
    // Strip any <think>...</think> blocks that may have leaked through
    let clean = response.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

    // Try JSON parse first
    try {
      // Extract JSON object from the response (in case there's extra text around it)
      const jsonMatch = clean.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.move) {
          return {
            move: parsed.move.trim(),
            dialogue: parsed.dialogue || null,
          };
        }
      }
    } catch {
      // JSON parsing failed, fall back to text extraction
    }

    // Fallback: treat as plain text move (legacy behavior)
    if (clean.startsWith('"') && clean.endsWith('"')) {
      clean = clean.slice(1, -1).trim();
    }
    const parts = clean.split(/\s+/);
    if (parts.length > 1) {
      for (const part of parts) {
        const candidate = part.replace(/[.!?]$/, '');
        if (this._looksLikeMove(candidate)) return { move: candidate, dialogue: null };
      }
      clean = parts[parts.length - 1];
    }
    clean = clean.replace(/[.!?]+$/, '');
    return { move: clean, dialogue: null };
  }

  _looksLikeMove(s) {
    if (!s) return false;
    if (['O-O', 'O-O-O', '0-0', '0-0-0'].includes(s)) return true;
    return /^[KQRBNa-h][a-h1-8x=+#]*$/.test(s);
  }

  /** Immediately stop the game */
  stop() {
    this.aborted = true;
    this.abortController?.abort();
    if (!this.result) {
      this.result = 'Game stopped by user';
    }
    if (this.clockInterval) {
      clearInterval(this.clockInterval);
      this.clockInterval = null;
    }
    // Resolve any pending human move promise
    if (this._humanMoveResolve) {
      this._humanMoveResolve(null);
      this._humanMoveResolve = null;
    }
  }

  /** Ends the game with a result (resign/draw), unblocking the loop and announcing gameOver once. */
  _endByUser(result) {
    this.result = result;
    this.stop();
    this._finishedAt = Date.now();
    this.emit('gameOver', { result: this.result, pgn: this.toFullPGN() });
  }

  _humanCheck() {
    if (!this.humanSide) return 'Not a human game';
    if (this.result) return 'No active game';
    return null;
  }

  resign() {
    const err = this._humanCheck();
    if (err) return { error: err };
    this._endByUser(`${colorName(oppositeColor(this.humanSide))} wins by resignation`);
    return { ok: true, result: this.result };
  }

  async offerDraw() {
    const err = this._humanCheck();
    if (err) return { error: err };
    if (this.currentTurn !== this.humanSide) return { error: 'Not your turn' };
    if (this._drawPending) return { error: 'A draw offer is already pending' };

    const llmColor = oppositeColor(this.humanSide);
    const client = llmColor === Color.WHITE ? this.whiteClient : this.blackClient;
    const model = llmColor === Color.WHITE ? this.whiteModel : this.blackModel;
    const moveCount = this.history.getMoveCount();
    const systemPrompt =
      `You are playing chess as ${colorName(llmColor)}. Your opponent offers a draw. ` +
      'Given the game so far (PGN movetext), decide whether to accept. Respond ONLY with a JSON object: ' +
      '{"accept": true|false, "dialogue": "a brief reply to your opponent (1 sentence)"}';

    this._drawPending = true;
    let accept = false;
    let dialogue = null;
    try {
      const raw = await client.chat(systemPrompt, this.history.toPGN() || '(no moves yet)', () => {});
      const json = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').match(/\{[\s\S]*\}/);
      const parsed = json ? JSON.parse(json[0]) : {};
      accept = parsed.accept === true || parsed.accept === 'true';
      dialogue = typeof parsed.dialogue === 'string' ? parsed.dialogue : null;
    } catch {
      accept = false;
    } finally {
      this._drawPending = false;
    }

    // The position may have changed (or the game ended) while waiting on the LLM
    if (this.result || this.history.getMoveCount() !== moveCount) accept = false;

    this.emit('status', {
      message: `${model} ${accept ? 'accepts' : 'declines'} the draw offer${dialogue ? `: "${dialogue}"` : ''}`,
    });
    if (accept) this._endByUser('Draw by agreement');
    return { ok: true, accept, dialogue };
  }

  takeback() {
    const err = this._humanCheck();
    if (err) return { error: err };
    if (this.currentTurn !== this.humanSide || !this._humanMoveResolve) return { error: 'Not your turn' };
    const n = this.snapshots.length;
    // On the human's turn the last move is the LLM's, so n >= 2 means a human move + LLM reply exist
    if (n < 2) return { error: 'Nothing to take back' };

    // Forget the two positions being undone so threefold repetition stays correct
    const forget = (key) => this.positionCounts.set(key, (this.positionCounts.get(key) || 1) - 1);
    forget(this.board.positionKey(this.currentTurn));
    forget(this.snapshots[n - 1].board.positionKey(oppositeColor(this.currentTurn)));

    const snap = this.snapshots[n - 2];
    this.board = snap.board;
    this.timeWhite = snap.timeWhite;
    this.timeBlack = snap.timeBlack;
    this.history.moves.length = n - 2;
    this.snapshots.length = n - 2;
    this.positions.length = n - 1;
    this.turnStartedAt = Date.now();

    this.emit('board', {
      squares: this.board.toJSON(),
      turn: this.currentTurn,
      fen: this.fen(),
      lastMove: this.snapshots[n - 3]?.lastMove ?? null,
      captured: {
        white: this.board.capturedByWhite,
        black: this.board.capturedByBlack,
      },
    });
    this.emit('state', this.getState());
    this._emitClock();
    this.emit('status', { message: 'Takeback: last two moves undone' });
    return { ok: true };
  }

  /**
   * Called by the human move endpoint to submit a move.
   * Returns the applied move or null if invalid.
   */
  applyHumanMove(moveStr) {
    if (!this.humanSide || this.currentTurn !== this.humanSide) {
      return { error: 'Not your turn' };
    }
    // Validate the move on a copy first
    const testBoard = this.board.copy();
    const testMove = testBoard.applyMove(moveStr, this.currentTurn);
    if (!testMove) {
      return { error: `Invalid move: ${moveStr}` };
    }
    // Resolve the pending promise — the game loop will apply the move
    if (this._humanMoveResolve) {
      this._humanMoveResolve(moveStr);
      return { ok: true, notation: testMove.san };
    }
    return { error: 'No pending move request' };
  }
}
