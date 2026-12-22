import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTrustProxy, safeEqual, rateLimitRemaining, pruneOlderThan } from './rateLimit.js';

test('parseTrustProxy', () => {
  assert.equal(parseTrustProxy(undefined), false);
  assert.equal(parseTrustProxy(''), false);
  assert.equal(parseTrustProxy('false'), false);
  assert.equal(parseTrustProxy('true'), true);
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy('loopback'), 'loopback');
});

test('safeEqual handles equal, different and mismatched lengths', () => {
  assert.ok(safeEqual('secret', 'secret'));
  assert.ok(!safeEqual('secret', 'secreT'));
  assert.ok(!safeEqual('', 'secret'));
  assert.ok(!safeEqual('a-much-longer-password', 'short'));
});

test('rateLimitRemaining', () => {
  const m = new Map([['1.2.3.4', 1000]]);
  assert.equal(rateLimitRemaining(m, '5.6.7.8', 2000, 500), 0);
  assert.equal(rateLimitRemaining(m, '1.2.3.4', 1200, 500), 300);
  assert.equal(rateLimitRemaining(m, '1.2.3.4', 1600, 500), 0);
});

test('pruneOlderThan', () => {
  const m = new Map([['old', 0], ['new', 900]]);
  pruneOlderThan(m, 1000, 500);
  assert.deepEqual([...m.keys()], ['new']);

  const c = new Map([['a', { fetchedAt: 0 }], ['b', { fetchedAt: 990 }]]);
  pruneOlderThan(c, 1000, 100, v => v.fetchedAt);
  assert.deepEqual([...c.keys()], ['b']);
});
