import { Color } from '../chess/Piece.js';

const LETTERS = { KING: 'k', QUEEN: 'q', ROOK: 'r', BISHOP: 'b', KNIGHT: 'n', PAWN: 'p' };

/** FEN for a Board. sideToMove: 'WHITE' | 'BLACK', plies: half-moves played so far. */
export function toFEN(board, sideToMove, plies = 0) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = board.squares[f][r];
      if (!p) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      const ch = LETTERS[p.type];
      row += p.color === Color.WHITE ? ch.toUpperCase() : ch;
    }
    if (empty) row += empty;
    rows.push(row);
  }

  // Only emit rights backed by king+rook on home squares (engines can misbehave otherwise)
  const is = (f, r, type, color) => board.squares[f][r]?.type === type && board.squares[f][r]?.color === color;
  const W = Color.WHITE, B = Color.BLACK;
  let castling = '';
  if (is(4, 0, 'KING', W)) {
    if (board.whiteCanCastleKingside && is(7, 0, 'ROOK', W)) castling += 'K';
    if (board.whiteCanCastleQueenside && is(0, 0, 'ROOK', W)) castling += 'Q';
  }
  if (is(4, 7, 'KING', B)) {
    if (board.blackCanCastleKingside && is(7, 7, 'ROOK', B)) castling += 'k';
    if (board.blackCanCastleQueenside && is(0, 7, 'ROOK', B)) castling += 'q';
  }

  const ep = board.enPassantTarget
    ? String.fromCharCode(97 + board.enPassantTarget.file) + (board.enPassantTarget.rank + 1)
    : '-';

  return [
    rows.join('/'),
    sideToMove === Color.WHITE ? 'w' : 'b',
    castling || '-',
    ep,
    board.halfMoveClock || 0,
    Math.floor(plies / 2) + 1,
  ].join(' ');
}
