import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGameServer } from '../server.mjs';

test('homepage guests resume isolated saves and event attendees claim distinct multiplayer invites', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'trail-entry-'));
  let app, base;
  const start = async () => {
    app = createGameServer({ dbPath: join(dir, 'event.sqlite'), demo: true,
      eventJoinHash: createHash('sha256').update('calendar-key').digest('hex') });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + app.server.address().port;
  };
  const post = (path, body, cookie = '') => fetch(base + path, { method: 'POST',
    headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const get = (path, cookie) => fetch(base + path, { headers: { cookie } });
  const cookieOf = res => res.headers.get('set-cookie').split(';')[0];
  try {
    await start();
    assert.equal((await post('/api/event/enroll', { name:'Pat', device:randomUUID() })).status, 403);
    const pat = { eventKey:'calendar-key', name:'Pat', device:randomUUID() };
    const first = await (await post('/api/event/enroll', pat)).json();
    assert(first.token);
    assert.deepEqual(await (await post('/api/event/enroll', pat)).json(), first);
    const second = await (await post('/api/event/enroll', {...pat, name:'Lee', device:randomUUID()})).json();
    assert(second.token && second.token !== first.token);
    assert.equal((await post('/api/join', first)).status, 200);
    const a = cookieOf(await post('/api/solo/start', {})), b = cookieOf(await post('/api/solo/start', {}));
    assert.notEqual(a,b);
    assert.equal(cookieOf(await post('/api/solo/start', {}, a)), a);
    for (const cookie of [a,b]) {
      const state = await (await get('/play/api/state', cookie)).json();
      assert.equal(state.event.solo, true);
      assert.equal(state.me.setup, false);
      assert.equal((await get('/api/host/state', cookie)).status, 401);
    }
    assert.equal((await get('/play/api/state','')).status, 401);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM guest_trails WHERE state IS NOT NULL').get().n, 2);
    await app.close();
    await start();
    assert.equal((await (await get('/play/api/state', a)).json()).event.solo, true);
  } finally {
    await app?.close();
    await rm(dir, {recursive:true, force:true});
  }
});

test('calendar entrants can join ongoing play without changing past awards or frozen results', async () => {
  const app = createGameServer({ dbPath: ':memory:', demo: true,
    eventJoinHash: createHash('sha256').update('calendar-key').digest('hex') });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const enroll = (device = randomUUID()) => fetch('http://127.0.0.1:' + app.server.address().port + '/api/event/enroll', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventKey: 'calendar-key', name: 'Late arrival', device })
  });
  const e = app.engine;
  const host = type => e.host('operator-1', { type, reason: 'test', requestId: randomUUID() });
  try {
    for (const step of ['lobby', 'start', 'advance', 'advance', 'advance']) host(step);
    assert.equal(e.state.chapter, 1);
    const awards = structuredClone(e.state.awards);
    const goals = e.event().restoration;
    const device = randomUUID();
    const first = await (await enroll(device)).json();
    assert.ok(first.token);
    assert.deepEqual(await (await enroll(device)).json(), first);
    const late = Object.values(e.state.players).find(p => p.name === 'Late arrival');
    assert.equal(late.progress[0].complete, false);
    assert.deepEqual(e.event().restoration, goals);
    assert.deepEqual(e.state.awards, awards);
    host('pause');
    assert.equal((await enroll()).status, 200);
    host('endScoring');
    const frozen = structuredClone(e.state);
    assert.equal((await enroll()).status, 400);
    assert.deepEqual(await (await enroll(device)).json(), first);
    assert.deepEqual(e.state, frozen);
  } finally { await app.close(); }
});

test('calendar admission settles the final break before adding a player', async () => {
  const app = createGameServer({ dbPath: ':memory:', demo: true,
    eventJoinHash: createHash('sha256').update('calendar-key').digest('hex') });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  try {
    const e = app.engine;
    const now = Date.now();
    e.now = () => now;
    Object.assign(e.state, { phase: 'brag', chapter: 7, deadline: now });
    const res = await fetch('http://127.0.0.1:' + app.server.address().port + '/api/event/enroll', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventKey: 'calendar-key', name: 'Too late', device: randomUUID() })
    });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /Scoring has ended/);
    assert.equal(e.state.phase, 'finale');
    assert.equal(Object.keys(e.state.players).length, 20);
  } finally { await app.close(); }
});
