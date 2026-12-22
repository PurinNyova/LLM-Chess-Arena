import { spawn } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

/** Parse a UCI "info" line into { depth, cp, mate } (side-to-move relative) or null. */
export function parseInfo(line) {
  const m = line.match(/^info .*?\bdepth (\d+)\b.*?\bscore (cp|mate) (-?\d+)/);
  if (!m) return null;
  const v = parseInt(m[3], 10);
  return { depth: parseInt(m[1], 10), cp: m[2] === 'cp' ? v : null, mate: m[2] === 'mate' ? v : null };
}

/** Convert a side-to-move score to White's perspective using the FEN's side field. */
export function toWhitePerspective(score, fen) {
  const sign = fen.split(' ')[1] === 'b' ? -1 : 1;
  // "mate 0" = side to move is checkmated; the sign can't carry that, so put it in cp
  if (score.mate === 0) return { ...score, cp: -sign * 100000 };
  return { ...score, cp: score.cp == null ? null : sign * score.cp, mate: score.mate == null ? null : sign * score.mate };
}

function spawnEngine() {
  if (process.env.STOCKFISH_PATH) return spawn(process.env.STOCKFISH_PATH, [], { stdio: 'pipe' });
  const script = require('stockfish').findEngine('lite-single');
  return spawn(process.execPath, [script], { stdio: 'pipe' });
}

/**
 * One shared engine process, evaluating one position at a time.
 * Requests are keyed (e.g. by game token); a newer request for the same key replaces a queued one.
 * evaluate() never rejects: it resolves null when superseded or when no engine is available.
 */
class StockfishEngine {
  constructor() {
    this.proc = null;
    this.dead = false;
    this.queue = new Map(); // key → { fen, depth, resolve }
    this.current = null;    // { fen, depth, resolve, last }
    this.buf = '';
    this.crashes = 0;
  }

  evaluate(key, fen, depth = parseInt(process.env.EVAL_DEPTH || '14', 10)) {
    if (this.dead) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.queue.get(key)?.resolve(null);
      this.queue.set(key, { fen, depth, resolve });
      this._next();
    });
  }

  _start() {
    try {
      this.proc = spawnEngine();
    } catch (err) {
      return this._fail(err);
    }
    const proc = this.proc;
    proc.on('error', (err) => this._fail(err));
    // A crash (e.g. an illegal position) drops the current job; restart up to 3 times
    proc.on('exit', (code) => {
      if (this.dead || this.proc !== proc) return;
      if (++this.crashes > 3) return this._fail(new Error(`engine exited (${code})`));
      this.proc = null;
      this.buf = '';
      this.current?.resolve(null);
      this.current = null;
      this._next();
    });
    this.proc.stdin.on('error', () => {});
    this.proc.stdout.on('data', (d) => {
      this.buf += d.toString();
      const lines = this.buf.split(/\r?\n/);
      this.buf = lines.pop();
      for (const line of lines) this._onLine(line);
    });
    this.proc.stdin.write('uci\nucinewgame\n');
  }

  _fail(err) {
    if (this.dead) return;
    this.dead = true;
    console.log(`[eval] Stockfish unavailable, evaluation disabled: ${err.message}`);
    this.current?.resolve(null);
    this.current = null;
    for (const job of this.queue.values()) job.resolve(null);
    this.queue.clear();
    try { this.proc?.kill(); } catch { /* already gone */ }
  }

  _next() {
    if (this.current || this.dead || this.queue.size === 0) return;
    if (!this.proc) this._start();
    if (this.dead) return;
    const [key, job] = this.queue.entries().next().value;
    this.queue.delete(key);
    this.current = { ...job, last: null };
    this.proc.stdin.write(`position fen ${job.fen}\ngo depth ${job.depth}\n`);
  }

  _onLine(line) {
    if (!this.current) return;
    const info = parseInfo(line);
    if (info) this.current.last = info;
    if (!line.startsWith('bestmove')) return;
    const { fen, resolve, last } = this.current;
    this.current = null;
    const bestMove = line.split(' ')[1];
    resolve(last ? { ...toWhitePerspective(last, fen), bestMove: bestMove === '(none)' ? null : bestMove } : null);
    this._next();
  }
}

export const engine = new StockfishEngine();
