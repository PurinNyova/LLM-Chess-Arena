import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Board } from './Board.js';
import { Game } from './Game.js';
import { PieceType, Color } from './Piece.js';

const W = Color.WHITE, B = Color.BLACK;

function emptyBoard() {
  const b = new Board();
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) b.squares[f][r] = null;
  b.whiteCanCastleKingside = b.whiteCanCastleQueenside = false;
  b.blackCanCastleKingside = b.blackCanCastleQueenside = false;
  return b;
}

function place(b, sq, type, color) {
  b.squares[sq.charCodeAt(0) - 97][+sq[1] - 1] = { type, color };
}

function promoBoard() {
  const b = emptyBoard();
  place(b, 'a1', PieceType.KING, W);
  place(b, 'h8', PieceType.KING, B);
  place(b, 'e7', PieceType.PAWN, W);
  return b;
}

test('promotion requires a piece and accepts both formats', () => {
  assert.equal(promoBoard().applyMove('e8', W), null);
  for (const n of ['e8=Q', 'e8Q', 'e8=q', 'e8=N']) {
    const b = promoBoard();
    const m = b.applyMove(n, W);
    assert.ok(m, n);
    assert.equal(b.getPiece(4, 7).type, n.endsWith('N') ? PieceType.KNIGHT : PieceType.QUEEN);
  }
  assert.equal(promoBoard().applyMove('e8=K', W), null);
  assert.equal(promoBoard().applyMove('e8=P', W), null);
  assert.equal(new Board().applyMove('e4=Q', W), null);
  assert.ok(new Board().applyMove('e4', W));
});

test('legal move generation still works with promotion squares', () => {
  const b = promoBoard();
  assert.deepEqual(b.getLegalMoves(4, 6), [{ file: 4, rank: 7 }]);
  assert.equal(b.isStalemate(W), false);
});

test('halfMoveClock resets on capture written without "x"', () => {
  const b = new Board();
  for (const [n, c] of [['Nf3', W], ['e5', B], ['Nc3', W], ['Nc6', B]]) assert.ok(b.applyMove(n, c));
  assert.equal(b.halfMoveClock, 2);
  const m = b.applyMove('Ne5', W);
  assert.ok(m);
  assert.equal(m.capture, true);
  assert.equal(b.halfMoveClock, 0);
  assert.equal(b.applyMove('Nf6', B).capture, false);
  assert.equal(b.halfMoveClock, 1);
});

test('insufficient material', () => {
  const kk = () => { const b = emptyBoard(); place(b, 'e1', PieceType.KING, W); place(b, 'e8', PieceType.KING, B); return b; };
  assert.equal(kk().isInsufficientMaterial(), true);
  let b = kk(); place(b, 'c1', PieceType.BISHOP, W); assert.equal(b.isInsufficientMaterial(), true);
  b = kk(); place(b, 'g1', PieceType.KNIGHT, W); assert.equal(b.isInsufficientMaterial(), true);
  b = kk(); place(b, 'c1', PieceType.BISHOP, W); place(b, 'f8', PieceType.BISHOP, B); // both dark
  assert.equal(b.isInsufficientMaterial(), true);
  b = kk(); place(b, 'c1', PieceType.BISHOP, W); place(b, 'c8', PieceType.BISHOP, B); // opposite colors
  assert.equal(b.isInsufficientMaterial(), false);
  b = kk(); place(b, 'a2', PieceType.PAWN, W); assert.equal(b.isInsufficientMaterial(), false);
  b = kk(); place(b, 'g1', PieceType.KNIGHT, W); place(b, 'b1', PieceType.KNIGHT, W);
  assert.equal(b.isInsufficientMaterial(), false);
  assert.equal(new Board().isInsufficientMaterial(), false);
});

function scriptedGame(moves) {
  const game = new Game({ whiteModel: 'w', blackModel: 'b' }, () => {});
  let i = 0;
  const client = { chat: async () => JSON.stringify({ move: moves[i++] ?? 'nonsense' }) };
  game.whiteClient = game.blackClient = client;
  game.maxRetries = 1;
  return game;
}

test('threefold repetition ends the game', async () => {
  const cycle = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
  const game = scriptedGame([...cycle, ...cycle]);
  await game.play();
  assert.equal(game.result, 'Draw by threefold repetition');
  assert.equal(game.history.getMoveCount(), 8);
});

test('flag falls mid-turn while waiting for a human', async () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  try {
    const events = [];
    const game = new Game({ humanSide: 'WHITE', blackModel: 'b', baseTime: 2 / 60 }, (t, d) => events.push([t, d]));
    const done = game.play();
    await Promise.resolve();
    mock.timers.tick(1000);
    assert.equal(game.result, null);
    mock.timers.tick(1000);
    await done;
    assert.equal(game.result, 'Black wins on time');
    assert.equal(game.timeWhite, 0);
    assert.ok(events.some(([t]) => t === 'gameOver'));
  } finally {
    mock.timers.reset();
  }
});

test('in-flight LLM move is not applied after flag fall', async () => {
  let release;
  const game = new Game({ whiteModel: 'w', blackModel: 'b', baseTime: 1 }, () => {});
  game.whiteClient = { chat: () => new Promise(r => { release = r; }) };
  const done = game.play();
  await Promise.resolve();
  game.turnStartedAt -= 61_000;
  game._checkFlag();
  release(JSON.stringify({ move: 'e4' }));
  await done;
  assert.equal(game.result, 'Black wins on time');
  assert.equal(game.history.getMoveCount(), 0);
  assert.equal(game.board.getPiece(4, 1).type, PieceType.PAWN);
});
