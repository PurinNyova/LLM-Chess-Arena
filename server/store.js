import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const K = 32;
const START = 1500;

export function resultToken(result) {
  if (!result) return '*';
  if (result.startsWith('White wins')) return '1-0';
  if (result.startsWith('Black wins')) return '0-1';
  if (result.startsWith('Draw')) return '1/2-1/2';
  return '*';
}

export function expectedScore(ra, rb) {
  return 1 / (1 + 10 ** ((rb - ra) / 400));
}

/** Applies one game record to a leaderboard map (model → stats). Ignores Human and unfinished games. */
export function applyRecord(board, rec) {
  if (rec.resultToken === '*' || !rec.white || !rec.black) return;
  if (rec.white === 'Human' || rec.black === 'Human') return;
  const get = (m) => board.get(m) || board.set(m, { model: m, rating: START, games: 0, wins: 0, draws: 0, losses: 0 }).get(m);
  const w = get(rec.white);
  const b = get(rec.black);
  const sw = { '1-0': 1, '0-1': 0, '1/2-1/2': 0.5 }[rec.resultToken];
  const ew = expectedScore(w.rating, b.rating);
  w.rating += K * (sw - ew);
  b.rating += K * ((1 - sw) - (1 - ew));
  for (const [p, s] of [[w, sw], [b, 1 - sw]]) {
    p.games++;
    if (s === 1) p.wins++;
    else if (s === 0) p.losses++;
    else p.draws++;
  }
}

export function sortLeaderboard(board) {
  return [...board.values()]
    .map(p => ({ ...p, rating: Math.round(p.rating) }))
    .sort((a, b) => b.rating - a.rating);
}

export function createStore(file = path.resolve(process.env.DATA_DIR || path.resolve(__dirname, '..', 'data'), 'games.jsonl')) {
  const records = [];
  const board = new Map();
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line);
        records.push(rec);
        applyRecord(board, rec);
      } catch { /* skip corrupt line */ }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') console.log(`[store] Could not read ${file}: ${err.message}`);
  }

  return {
    add(rec) {
      const full = { id: crypto.randomUUID(), date: new Date().toISOString(), ...rec, resultToken: resultToken(rec.result) };
      records.push(full);
      applyRecord(board, full);
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, JSON.stringify(full) + '\n');
      } catch (err) {
        console.log(`[store] Failed to save game: ${err.message}`);
      }
      return full;
    },
    leaderboard: () => sortLeaderboard(board),
    recent: (limit = 20) => records.slice(-limit).reverse().map(({ pgn, ...rest }) => rest),
    get: (id) => records.find(r => r.id === id) || null,
  };
}
