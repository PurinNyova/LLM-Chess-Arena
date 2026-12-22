import test from 'node:test';
import assert from 'node:assert/strict';
import { Board } from '../chess/Board.js';
import { toFEN } from './fen.js';

test('start position FEN', () => {
  assert.equal(toFEN(new Board(), 'WHITE', 0), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
});

test('FEN after 1.e4', () => {
  const b = new Board();
  assert.ok(b.applyMove('e4', 'WHITE'));
  assert.equal(toFEN(b, 'BLACK', 1), 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
});

test('castling rights dropped when rook is gone', () => {
  const b = new Board();
  b.squares[7][0] = null;
  assert.match(toFEN(b, 'WHITE', 0), / w Qkq /);
});
