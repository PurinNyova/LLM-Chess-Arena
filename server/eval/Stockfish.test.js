import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInfo, toWhitePerspective } from './Stockfish.js';

test('parseInfo reads cp and mate scores', () => {
  assert.deepEqual(parseInfo('info depth 12 seldepth 17 multipv 1 score cp -34 nodes 1 pv e7e5'), { depth: 12, cp: -34, mate: null });
  assert.deepEqual(parseInfo('info depth 5 score mate 3 pv a1a8'), { depth: 5, cp: null, mate: 3 });
  assert.equal(parseInfo('info string NNUE loaded'), null);
});

test('scores are converted to White perspective', () => {
  const b = 'k7/8/8/8/8/8/8/K7 b - - 0 1';
  const w = 'k7/8/8/8/8/8/8/K7 w - - 0 1';
  assert.equal(toWhitePerspective({ cp: 50, mate: null }, b).cp, -50);
  assert.equal(toWhitePerspective({ cp: 50, mate: null }, w).cp, 50);
  assert.equal(toWhitePerspective({ cp: null, mate: -2 }, b).mate, 2);
  assert.ok(toWhitePerspective({ cp: null, mate: 0 }, b).cp > 0); // black is mated
  assert.ok(toWhitePerspective({ cp: null, mate: 0 }, w).cp < 0);
});
