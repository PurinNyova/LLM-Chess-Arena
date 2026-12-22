import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Board } from './Board.js';
import { Color } from './Piece.js';
import { LLMClient, RateLimiter } from './LLMClient.js';
import { Game, parseLLMOptions, buildSystemPrompt } from './Game.js';
import { boardToAscii, legalMovesList } from './context.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// Server that streams one chunk then hangs forever.
async function hangingServer() {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: {"choices":[{"delta":{"content":"{"}}]}\n\n');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.closeAllConnections(); server.close(); } };
}

const fastLimiter = () => new RateLimiter(0);

test('timeout rejects with a message containing "timeout"', async () => {
  const s = await hangingServer();
  try {
    const client = new LLMClient(s.url, 'k', 'm', { rateLimiter: fastLimiter(), timeoutMs: 200 });
    await assert.rejects(client.chat('sys', 'user'), /timeout/);
  } finally { s.close(); }
});

test('caller abort cancels the stream and is not reported as timeout', async () => {
  const s = await hangingServer();
  try {
    const client = new LLMClient(s.url, 'k', 'm', { rateLimiter: fastLimiter(), timeoutMs: 10000 });
    const ac = new AbortController();
    const p = client.chat('sys', 'user', null, ac.signal);
    setTimeout(() => ac.abort(), 100);
    await assert.rejects(p, (err) => !/timeout/.test(err.message));
  } finally { s.close(); }
});

test('Game.stop() during an LLM request emits no error and does not retry', async () => {
  const s = await hangingServer();
  try {
    const events = [];
    const game = new Game({ whiteApiUrl: s.url, whiteApiKey: 'k', whiteModel: 'm', blackApiUrl: s.url, blackApiKey: 'k', blackModel: 'm' },
      (type, data) => events.push([type, data]));
    let calls = 0;
    const orig = game.whiteClient.chat.bind(game.whiteClient);
    game.whiteClient.rateLimiter = fastLimiter();
    game.whiteClient.chat = (...a) => { calls++; return orig(...a); };
    const done = game.play();
    setTimeout(() => game.stop(), 150);
    await done;
    assert.equal(calls, 1);
    assert.equal(events.filter(([t]) => t === 'error').length, 0);
    assert.equal(game.result, 'Game stopped by user');
  } finally { s.close(); }
});

test('RateLimiter spaces consecutive requests', async () => {
  const rl = new RateLimiter(50);
  const t0 = Date.now();
  await rl.wait(); await rl.wait(); await rl.wait();
  assert.ok(Date.now() - t0 >= 95, `elapsed ${Date.now() - t0}`);
  assert.equal(new RateLimiter().intervalMs, 3000);
});

test('start position FEN, ASCII and legal move count', () => {
  const b = new Board();
  assert.equal(b.toFEN(Color.WHITE, 1), START_FEN);
  assert.equal(boardToAscii(b).split('\n')[0], '8 r n b q k b n r');
  assert.equal(legalMovesList(b, Color.WHITE).length, 20);
  assert.equal(legalMovesList(b, Color.BLACK).length, 20);
});

function assertAllApply(board, color) {
  const moves = legalMovesList(board, color);
  for (const m of moves) assert.ok(board.copy().applyMove(m, color), `move ${m} rejected`);
  return moves;
}

function emptyBoard() {
  const b = new Board();
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) b.squares[f][r] = null;
  b.whiteCanCastleKingside = b.whiteCanCastleQueenside = b.blackCanCastleKingside = b.blackCanCastleQueenside = false;
  return b;
}

test('every listed move is accepted by applyMove', () => {
  // Start position and after 1.e4 d5 (capture + en-passant-free)
  const b = new Board();
  assertAllApply(b, Color.WHITE);
  b.applyMove('e4', Color.WHITE); b.applyMove('d5', Color.BLACK);
  assert.ok(assertAllApply(b, Color.WHITE).includes('e4xd5'));

  // Promotion position (with capture-promotion)
  const p = emptyBoard();
  p.squares[4][0] = { type: 'KING', color: Color.WHITE };
  p.squares[0][7] = { type: 'KING', color: Color.BLACK };
  p.squares[6][6] = { type: 'PAWN', color: Color.WHITE };
  p.squares[7][7] = { type: 'ROOK', color: Color.BLACK };
  const pm = assertAllApply(p, Color.WHITE);
  for (const promo of ['Q', 'R', 'B', 'N']) {
    assert.ok(pm.includes(`g7g8=${promo}`));
    assert.ok(pm.includes(`g7xh8=${promo}`));
  }
  const promoted = p.copy();
  promoted.applyMove('g7g8=N', Color.WHITE);
  assert.equal(promoted.squares[6][7].type, 'KNIGHT');

  // Castling position, two knights able to reach the same square
  const c = emptyBoard();
  c.whiteCanCastleKingside = c.whiteCanCastleQueenside = true;
  c.squares[4][0] = { type: 'KING', color: Color.WHITE };
  c.squares[0][0] = { type: 'ROOK', color: Color.WHITE };
  c.squares[7][0] = { type: 'ROOK', color: Color.WHITE };
  c.squares[1][2] = { type: 'KNIGHT', color: Color.WHITE };
  c.squares[5][2] = { type: 'KNIGHT', color: Color.WHITE };
  c.squares[4][7] = { type: 'KING', color: Color.BLACK };
  const cm = assertAllApply(c, Color.WHITE);
  assert.ok(cm.includes('O-O') && cm.includes('O-O-O'));
  assert.ok(cm.includes('Nb3d4') && cm.includes('Nf3d4'));
  assert.equal(c.toFEN(Color.WHITE, 12), '4k3/8/8/8/8/1N3N2/8/R3K2R w KQ - 0 12');
});

test('parseLLMOptions defaults and clamping', () => {
  const d = parseLLMOptions({});
  assert.deepEqual(
    [d.includeFen, d.includeAscii, d.includeLegalMoves, d.whiteTemperature, d.whiteMaxTokens, d.blackSystemPrompt, d.timeoutMs],
    [true, false, false, 0.3, 4096, null, undefined]);
  const c = parseLLMOptions({
    includeFen: false, includeAscii: true, whiteTemperature: 9, blackTemperature: -1,
    whiteMaxTokens: 1, blackMaxTokens: '99999', whiteSystemPrompt: 'x'.repeat(9000),
  });
  assert.equal(c.includeFen, false);
  assert.equal(c.includeAscii, true);
  assert.equal(c.whiteTemperature, 2);
  assert.equal(c.blackTemperature, 0);
  assert.equal(c.whiteMaxTokens, 16);
  assert.equal(c.blackMaxTokens, 32768);
  assert.equal(c.whiteSystemPrompt.length, 8000);
  assert.equal(parseLLMOptions({ whiteTemperature: 'abc' }).whiteTemperature, 0.3);
  assert.equal(d.whiteReasoningEffort, null);
  assert.equal(parseLLMOptions({ blackReasoningEffort: 'high' }).blackReasoningEffort, 'high');
  assert.equal(parseLLMOptions({ whiteReasoningEffort: 'extreme' }).whiteReasoningEffort, null);
  assert.deepEqual(parseLLMOptions(parseLLMOptions({ whiteTemperature: 1 })), parseLLMOptions({ whiteTemperature: 1 }));
});

test('buildSystemPrompt handles {{color}} and JSON reminder', () => {
  assert.match(buildSystemPrompt(null, Color.WHITE), /playing chess as White/);
  assert.equal(buildSystemPrompt('Play {{color}}. Give your move as JSON.', Color.BLACK), 'Play Black. Give your move as JSON.');
  const p = buildSystemPrompt('Be aggressive.', Color.WHITE);
  assert.match(p, /You are playing as White\./);
  assert.match(p, /"move"/);
});
