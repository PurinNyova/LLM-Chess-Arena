import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resultToken, expectedScore, createStore } from './store.js';

test('resultToken mapping', () => {
  assert.equal(resultToken('White wins by checkmate!'), '1-0');
  assert.equal(resultToken('Black wins on time'), '0-1');
  assert.equal(resultToken('Draw by stalemate'), '1/2-1/2');
  assert.equal(resultToken('Game stopped by user'), '*');
  assert.equal(resultToken(null), '*');
});

test('Elo math', () => {
  assert.equal(expectedScore(1500, 1500), 0.5);
  assert.ok(Math.abs(expectedScore(1900, 1500) - 0.909) < 0.001);
});

test('leaderboard from jsonl, skips Human and unfinished, persists new games', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));
  const file = path.join(dir, 'sub', 'games.jsonl');
  fs.mkdirSync(path.dirname(file));
  const lines = [
    { id: '1', white: 'A', black: 'B', resultToken: '1-0' },
    { id: '2', white: 'A', black: 'Human', resultToken: '1-0' },
    { id: '3', white: 'B', black: 'A', resultToken: '*' },
  ];
  fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join('\n') + '\nnot json\n');

  const store = createStore(file);
  let lb = store.leaderboard();
  assert.deepEqual(lb.map(p => [p.model, p.rating, p.games, p.wins, p.losses]), [['A', 1516, 1, 1, 0], ['B', 1484, 1, 0, 1]]);

  const rec = store.add({ white: 'B', black: 'A', result: 'Draw by stalemate', pgn: '1. e4', moves: ['e4'] });
  assert.equal(rec.resultToken, '1/2-1/2');
  lb = store.leaderboard();
  assert.equal(lb.find(p => p.model === 'B').draws, 1);
  assert.equal(store.recent(1)[0].id, rec.id);
  assert.equal(store.recent(1)[0].pgn, undefined);
  assert.equal(store.get(rec.id).pgn, '1. e4');
  assert.equal(createStore(file).recent(10).length, 4);
  fs.rmSync(dir, { recursive: true, force: true });
});
