import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board } from './Board.js';
import { PieceType, Color, oppositeColor, pieceSymbol } from './Piece.js';

const sq = (f, r) => String.fromCharCode(97 + f) + (r + 1);

/** All legal moves for `color` as notation strings applyMove accepts. */
function legalMoves(board, color) {
  const moves = [];
  for (let f = 0; f < 8; f++) {
    for (let r = 0; r < 8; r++) {
      const p = board.squares[f][r];
      if (!p || p.color !== color) continue;
      for (const to of board.getLegalMoves(f, r)) {
        if (p.type === PieceType.KING && Math.abs(to.file - f) === 2) {
          moves.push(to.file === 6 ? 'O-O' : 'O-O-O');
        } else if (p.type === PieceType.PAWN && (to.rank === 0 || to.rank === 7)) {
          for (const promo of 'QRBN') moves.push(`${sq(f, r)}${sq(to.file, to.rank)}=${promo}`);
        } else {
          moves.push(`${pieceSymbol(p.type)}${sq(f, r)}${sq(to.file, to.rank)}`);
        }
      }
    }
  }
  return moves;
}

function perft(board, color, depth) {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of legalMoves(board, color)) {
    const b = board.copy();
    assert.ok(b.applyMove(m, color), `applyMove rejected generated move ${m}`);
    n += perft(b, oppositeColor(color), depth - 1);
  }
  return n;
}

/** Empty board with no castling rights; place pieces like { e1: ['KING','WHITE'] }. */
function setup(pieces) {
  const b = new Board();
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) b.squares[f][r] = null;
  b.whiteCanCastleKingside = b.whiteCanCastleQueenside = false;
  b.blackCanCastleKingside = b.blackCanCastleQueenside = false;
  for (const [s, [type, color]] of Object.entries(pieces)) {
    b.squares[s.charCodeAt(0) - 97][Number(s[1]) - 1] = { type, color };
  }
  return b;
}

const { KING, QUEEN, ROOK, BISHOP, PAWN } = PieceType;
const { WHITE, BLACK } = Color;

test('perft from start position', () => {
  const b = new Board();
  assert.equal(perft(b, WHITE, 1), 20);
  assert.equal(perft(b, WHITE, 2), 400);
  assert.equal(perft(b, WHITE, 3), 8902);
});

test('long-form notation parses as disambiguation + destination', () => {
  const b = new Board();
  assert.ok(b.applyMove('Ng1f3', WHITE));
  assert.ok(b.applyMove('e7e5', BLACK));
  assert.equal(b.getPiece(5, 2).type, PieceType.KNIGHT);
  assert.equal(b.getPiece(4, 4).type, PAWN);
});

test('castling through check is rejected', () => {
  const b = setup({ e1: [KING, WHITE], h1: [ROOK, WHITE], a1: [ROOK, WHITE], e8: [KING, BLACK], f8: [ROOK, BLACK] });
  b.whiteCanCastleKingside = b.whiteCanCastleQueenside = true;
  assert.equal(b.applyMove('O-O', WHITE), null); // f1 attacked
  assert.ok(b.applyMove('O-O-O', WHITE));
  assert.equal(b.getPiece(2, 0).type, KING);
  assert.equal(b.getPiece(3, 0).type, ROOK);
});

test('en passant only immediately after the double push', () => {
  const start = setup({ e1: [KING, WHITE], e5: [PAWN, WHITE], e8: [KING, BLACK], d7: [PAWN, BLACK], h7: [PAWN, BLACK] });

  const now = start.copy();
  assert.ok(now.applyMove('d5', BLACK));
  assert.ok(now.applyMove('exd6', WHITE));
  assert.equal(now.getPiece(3, 4), null, 'captured pawn removed');
  assert.equal(now.getPiece(3, 5).type, PAWN);

  const late = start.copy();
  assert.ok(late.applyMove('d5', BLACK));
  assert.ok(late.applyMove('Kf1', WHITE));
  assert.ok(late.applyMove('h6', BLACK));
  assert.equal(late.applyMove('exd6', WHITE), null);
});

test('pinned piece cannot move', () => {
  const b = setup({ e1: [KING, WHITE], e2: [BISHOP, WHITE], e8: [ROOK, BLACK], a8: [KING, BLACK] });
  assert.deepEqual(b.getLegalMoves(4, 1), []);
  assert.equal(b.applyMove('Bd3', WHITE), null);
});

test("fool's mate is checkmate", () => {
  const b = new Board();
  for (const [m, c] of [['f3', WHITE], ['e5', BLACK], ['g4', WHITE], ['Qh4', BLACK]]) {
    assert.ok(b.applyMove(m, c), m);
  }
  assert.ok(b.isCheckmate(WHITE));
  assert.ok(!b.isStalemate(WHITE));
});

test('stalemate is detected', () => {
  const b = setup({ a8: [KING, BLACK], b6: [QUEEN, WHITE], c1: [KING, WHITE] });
  assert.ok(b.isStalemate(BLACK));
  assert.ok(!b.isCheckmate(BLACK));
  assert.ok(!b.isStalemate(WHITE));
});
