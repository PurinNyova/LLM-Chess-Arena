import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Board } from './Board.js';
import { MoveHistory } from './MoveHistory.js';
import { Game } from './Game.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const san = (fen, move, color = 'WHITE') => Board.fromFEN(fen).applyMove(move, color)?.san;

test('SAN normalizes long notation and disambiguates knights', () => {
  assert.equal(new Board().applyMove('Nb1c3', 'WHITE').san, 'Nc3');
  // Knights on b1 and f3 can both reach d2
  assert.equal(san('4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1', 'Nbd2'), 'Nbd2');
  assert.equal(san('4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1', 'Nf3d2'), 'Nfd2');
});

test('SAN disambiguates two rooks on the same file by rank', () => {
  assert.equal(san('4k3/R7/8/8/8/8/R7/4K3 w - - 0 1', 'Ra2a5'), 'R2a5');
  assert.equal(san('4k3/R7/8/8/8/8/R7/4K3 w - - 0 1', 'R7a5'), 'R7a5');
});

test('SAN for en passant shows capture even without x in input', () => {
  assert.equal(san('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1', 'd6'), 'exd6');
});

test('SAN for promotion with check', () => {
  assert.equal(san('8/P7/8/8/8/8/8/k3K3 w - - 0 1', 'a8=Q'), 'a8=Q+');
});

test('SAN castling and mate', () => {
  assert.equal(san('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'O-O'), 'O-O');
  assert.equal(san('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1', 'O-O-O', 'BLACK'), 'O-O-O');
  assert.equal(san('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1', 'Ra8'), 'Ra8#');
});

test('FEN round-trips', () => {
  assert.equal(new Board().toFEN('WHITE', 1), START);
  assert.equal(Board.fromFEN(START).toFEN('WHITE', 1), START);
  const mid = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
  assert.equal(Board.fromFEN(mid).toFEN('WHITE', 4), mid);
  const b = new Board();
  b.applyMove('e4', 'WHITE');
  assert.equal(b.toFEN('BLACK', 1), 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
});

test('invalid FEN is rejected', () => {
  for (const bad of [
    '', 'nonsense',
    'rnbqkbnr/pppppppp/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', // 7 ranks
    'rnbqkbnr/ppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', // 7 files
    'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', // no black king
    START.replace(' w ', ' x '),
    START.replace('KQkq', 'KXkq'),
    START.replace(' - ', ' e5 '),
  ]) assert.throws(() => Board.fromFEN(bad), bad);
});

test('full PGN has headers and result token', () => {
  const g = new Game({ whiteModel: 'A', blackModel: 'B', humanSide: 'WHITE', baseTime: 5, increment: 2 }, () => {});
  g.board.applyMove('e4', 'WHITE');
  g.history.addMove('e4');
  g.result = 'Black wins on time';
  const pgn = g.toFullPGN();
  assert.match(pgn, /^\[Event "LLM Chess Arena"\]\n\[Site "LLM Chess Arena"\]\n\[Date "\d{4}\.\d\d\.\d\d"\]\n\[Round "-"\]\n\[White "Human"\]\n\[Black "B"\]\n\[Result "0-1"\]\n\[TimeControl "300\+2"\]\n\n1\. e4 0-1\n$/);
  for (const [r, t] of [['White wins by checkmate!', '1-0'], ['Draw by stalemate', '1/2-1/2'], ['Game stopped by user', '*'], [null, '*'],
    ['Black wins by forfeit (White failed to make a legal move)', '0-1']]) {
    g.result = r;
    assert.equal(g.resultToken(), t);
  }
});

test('Black-to-move start: numbering, SetUp/FEN headers, fen state', () => {
  const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
  const g = new Game({ whiteModel: 'A', blackModel: 'B', humanSide: 'BLACK', fen }, () => {});
  assert.equal(g.currentTurn, 'BLACK');
  assert.equal(g.getState().fen, fen);
  g.history.addMove('e5');
  g.history.addMove('Nf3');
  g.history.addMove('Nc6');
  assert.equal(g.history.toPGN(), '1... e5 2. Nf3 Nc6');
  const pgn = g.toFullPGN();
  assert.match(pgn, /\[TimeControl "-"\]\n\[SetUp "1"\]\n\[FEN "rnbqkbnr\/pppppppp\/8\/8\/4P3\/8\/PPPP1PPP\/RNBQKBNR b KQkq e3 0 1"\]\n\n1\.\.\. e5 2\. Nf3 Nc6 \*\n$/);
  assert.equal(new MoveHistory().toPGN(), '');
});
