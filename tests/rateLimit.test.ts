import assert from 'node:assert/strict';
import test from 'node:test';
import { clientKey, createLimiter } from '../server/rateLimit';

test('requests over the limit wait until the window ends, then pass again', () => {
  const hit = createLimiter(2, 60_000);
  assert.equal(hit('a', 0), 0); assert.equal(hit('a', 1000), 0);
  assert.equal(hit('a', 2000), 58);
  assert.equal(hit('b', 2000), 0);
  assert.equal(hit('a', 60_000), 0);
});

test('expired windows are dropped so the table cannot grow without bound', () => {
  const hit = createLimiter(1, 1000);
  for (let i = 0; i < 5001; i++) hit(`k${i}`, 0);
  assert.equal(hit('fresh', 5000), 0);
  assert.equal(hit('k0', 5000), 0);
});

test('the tunnel visitor comes from the Cloudflare header only on public requests', () => {
  const request = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '127.0.0.1' } }) as never;
  assert.equal(clientKey(request({ 'cf-connecting-ip': '203.0.113.9' }), true), 'public:203.0.113.9');
  assert.equal(clientKey(request({ 'cf-connecting-ip': '203.0.113.9' }), false), 'lan:127.0.0.1');
  assert.equal(clientKey(request({}), true), 'public:unknown');
});

import { startLanServer, round } from './helpers/lanServer';

test('a script hammering join is slowed down with 429 and Retry-After', { timeout: 25000 }, async t => {
  const { request, mint } = await startLanServer(t);
  const initial = round();
  assert.equal((await request('/api/session/create', 'POST', { session: initial }, await mint())).status, 200);
  const statuses: number[] = [];
  let retry: string | null = null;
  for (let i = 0; i < 70; i++) {
    const response = await request(`/api/session/${initial.pin}/join`, 'POST', { player: { id: `p${i}`, nickname: `Pl${i}`, avatar: '🦊', score: 0, streak: 0 } });
    statuses.push(response.status);
    if (response.status === 429) retry = response.headers.get('retry-after');
  }
  assert.equal(statuses.slice(0, 60).includes(429), false);
  assert.equal(statuses[69], 429);
  assert.ok(Number(retry) > 0);
});
