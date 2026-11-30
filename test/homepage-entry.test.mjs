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
