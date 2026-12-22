import { Color, PieceType, displayChar, pieceSymbol } from './Piece.js';

const sq = (f, r) => String.fromCharCode(97 + f) + (r + 1);

/** FEN of the position. Fullmove is supplied by the caller (derived from history). */
export function boardToFEN(board, turn, fullmove = 1) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '';
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = board.squares[f][r];
      if (!p) { empty++; continue; }
      if (empty) { row += empty; empty = 0; }
      row += displayChar(p.type, p.color);
    }
    rows.push(empty ? row + empty : row);
  }
  const castling = (board.whiteCanCastleKingside ? 'K' : '') + (board.whiteCanCastleQueenside ? 'Q' : '') +
    (board.blackCanCastleKingside ? 'k' : '') + (board.blackCanCastleQueenside ? 'q' : '') || '-';
  const ep = board.enPassantTarget ? sq(board.enPassantTarget.file, board.enPassantTarget.rank) : '-';
  return `${rows.join('/')} ${turn === Color.WHITE ? 'w' : 'b'} ${castling} ${ep} ${board.halfMoveClock} ${fullmove}`;
}

/** ASCII diagram, rank 8 at the top, uppercase = White, '.' = empty. */
export function boardToAscii(board) {
  const lines = [];
  for (let r = 7; r >= 0; r--) {
    const cells = [];
    for (let f = 0; f < 8; f++) {
      const p = board.squares[f][r];
      cells.push(p ? displayChar(p.type, p.color) : '.');
    }
    lines.push(`${r + 1} ${cells.join(' ')}`);
  }
  lines.push('  a b c d e f g h');
  return lines.join('\n');
}

/**
 * All legal moves for `color` in a long form Board.applyMove accepts:
 * "Ng1f3", "e2e4", "e4xd5", "e7e8=Q", "O-O", "O-O-O".
 */
export function legalMovesList(board, color) {
  const moves = [];
  for (let f = 0; f < 8; f++) {
    for (let r = 0; r < 8; r++) {
      const p = board.squares[f][r];
      if (!p || p.color !== color) continue;
      for (const to of board.getLegalMoves(f, r)) {
        if (p.type === PieceType.KING && Math.abs(to.file - f) === 2) {
          moves.push(to.file === 6 ? 'O-O' : 'O-O-O');
          continue;
        }
        const ep = board.enPassantTarget;
        const capture = !!board.squares[to.file][to.rank] ||
          (p.type === PieceType.PAWN && ep && ep.file === to.file && ep.rank === to.rank);
        const base = pieceSymbol(p.type) + sq(f, r) + (capture ? 'x' : '') + sq(to.file, to.rank);
        if (p.type === PieceType.PAWN && (to.rank === 7 || to.rank === 0)) {
          for (const promo of ['Q', 'R', 'B', 'N']) moves.push(`${base}=${promo}`);
        } else {
          moves.push(base);
        }
      }
    }
  }
  return moves;
}
