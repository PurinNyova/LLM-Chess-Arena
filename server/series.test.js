import test from 'node:test';
import assert from 'node:assert/strict';
import { seriesKeys, createSeries } from './series.js';

test('same model names get distinguishable keys', () => {
  assert.deepEqual(seriesKeys('gpt', 'gpt'), ['gpt (A)', 'gpt (B)']);
  assert.deepEqual(seriesKeys('a', 'b'), ['a', 'b']);
});

test('series swaps colours and aggregates score', () => {
  const s = createSeries({ whiteModel: 'A', whiteApiKey: 'ka', blackModel: 'B', blackApiKey: 'kb' }, 3);
  const g2 = s.finish('1-0'); // A (white) wins
  assert.equal(g2.whiteModel, 'B');
  assert.equal(g2.whiteApiKey, 'kb');
  const g3 = s.finish('0-1'); // A (black) wins
  assert.equal(g3.whiteModel, 'A');
  assert.equal(s.finish('1/2-1/2'), null);
  assert.deepEqual(s.info(), { current: 3, total: 3, score: { A: 2.5, B: 0.5 } });
});

test('cancelled series stops', () => {
  const s = createSeries({ whiteModel: 'A', blackModel: 'B' }, 5);
  s.cancelled = true;
  assert.equal(s.finish('*'), null);
});
