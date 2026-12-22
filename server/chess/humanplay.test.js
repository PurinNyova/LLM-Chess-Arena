import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from './Game.js';

const tick = () => new Promise(r => setImmediate(r));

// Human plays White; Black's LLM replies with queued responses.
function makeGame(replies, config = {}) {
  const events = [];
  const game = new Game({ humanSide: 'WHITE', blackApiKey: 'x', blackModel: 'stub', ...config }, (type, data) => events.push({ type, data }));
  game.blackClient = {
    chat: async () => {
      const r = replies.shift();
      if (r instanceof Error) throw r;
      return r;
    },
  };
  const done = game.play();
  return { game, events, done };
}

test('resign ends the game with the LLM side winning and exits the loop', async () => {
  const { game, events, done } = makeGame([]);
  await tick();
  assert.deepEqual(game.resign(), { ok: true, result: 'Black wins by resignation' });
  await done;
  assert.equal(events.filter(e => e.type === 'gameOver').length, 1);
  assert.equal(game.result, 'Black wins by resignation');
});

test('takeback restores board, history and clocks', async () => {
  const { game, done } = makeGame(['{"move": "e5"}', '{"move": "Nc6"}'], { baseTime: 5, increment: 2 });
  await tick();
  assert.equal(game.takeback().error, 'Nothing to take back');

  const before = JSON.stringify(game.board.toJSON());
  const clocks = [game.timeWhite, game.timeBlack];
  game.applyHumanMove('e4');
  while (game.history.getMoveCount() < 2 || !game._humanMoveResolve) await tick();
  assert.notEqual(game.timeWhite, clocks[0]); // increment applied

  assert.deepEqual(game.takeback(), { ok: true });
  assert.equal(JSON.stringify(game.board.toJSON()), before);
  assert.equal(game.history.getMoveCount(), 0);
  assert.deepEqual([game.timeWhite, game.timeBlack], clocks);
  assert.deepEqual([...game.positionCounts.values()].filter(c => c > 0), [1]); // only the start position remains

  // Loop still works after takeback
  assert.deepEqual(game.applyHumanMove('d4').ok, true);
  while (game.history.getMoveCount() < 2) await tick();
  assert.equal(game.history.toPGN(), '1. d4 Nc6');
  game.stop();
  await done;
});

test('draw offer accepted ends the game', async () => {
  const { game, events, done } = makeGame(['sure {"accept": true, "dialogue": "Fine."}']);
  await tick();
  const res = await game.offerDraw();
  assert.deepEqual(res, { ok: true, accept: true, dialogue: 'Fine.' });
  await done;
  assert.equal(game.result, 'Draw by agreement');
  assert.equal(events.filter(e => e.type === 'gameOver').length, 1);
});

test('draw offer declined, or on parse/API error, keeps playing', async () => {
  const { game, done } = makeGame(['{"accept": false, "dialogue": "No."}', 'garbage', new Error('boom')]);
  await tick();
  assert.equal((await game.offerDraw()).accept, false);
  assert.equal((await game.offerDraw()).accept, false);
  assert.equal((await game.offerDraw()).accept, false);
  assert.equal(game.result, null);
  game.stop();
  await done;
});
