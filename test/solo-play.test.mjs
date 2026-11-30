import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGameServer } from '../server.mjs';
import { Engine } from '../engine.mjs';
import { createCommandCheckpoint } from '../command-checkpoint.mjs';

test('solo invitation resumes a separate saved game after a server restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'solo-trail-'));
  let app;
  const start = async () => {
    app = createGameServer({ dbPath: join(dir, 'event.sqlite'), demo: true });
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    return 'http://127.0.0.1:' + app.server.address().port;
  };
  try {
    let base = await start();
    const token = app.addInvitation('solo-player-1', 'Solo Neighbor');
    const signin = async path => fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
    });
    assert.equal((await (await signin('/api/join')).json()).soloPath, '/solo');
    const entered = await signin('/solo/api/join');
    const headers = { cookie: entered.headers.get('set-cookie').split(';')[0] };
    await app.close();
    base = await start();
    const state = await (await fetch(base + '/solo/api/state', { headers })).json();
    assert.equal(state.event.solo, true);
    assert.equal(state.me.id, 'solo-player-1');
    assert.equal((await fetch(base + '/api/state', { headers })).status, 401);
    assert.equal((await fetch(base + '/solo/api/host/state', { headers })).status, 404);
  } finally {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('solo chapters, rounds, breaks and finale wait for the player and the trail can be replayed', () => {
  let now = 1000, seq = 0;
  const engine = new Engine({ now: () => now });
  engine.solo = true;
  engine.addPlayer('p', 'Neighbor');
  engine.get('p').setup = true;
  function advance() {
    const request = { type: 'soloAdvance', requestId: 'advance-' + ++seq, expectedPhase: engine.state.phase, expectedChapter: engine.state.chapter };
    createCommandCheckpoint(engine.state, 'p:' + request.requestId).run(() => engine.dispatch('p', request), () => engine.state);
    assert.equal(engine.state.deadline, null);
    const phase = engine.state.phase;
    now += 86400000;
    engine.tick();
    assert.equal(engine.state.phase, phase);
  }
  advance();
  for (let chapter = 0; chapter < 8; chapter++) {
    assert.equal(engine.state.chapter, chapter);
    assert.equal(engine.state.phase, 'chapter');
    if (chapter === 4) {
      const task = engine.chapterView(engine.get('p')).task;
      assert.equal(task.nextRoundAt, null);
      now += 86400000;
      assert.equal(engine.chapterView(engine.get('p')).task.round, task.round);
    }
    if (chapter === 5) assert.equal(engine.chapterView(engine.get('p')).task.dueAt, null);
    advance();
    assert.equal(engine.state.phase, 'brag');
    advance();
  }
  assert.equal(engine.state.phase, 'finale');
  advance();
  assert.equal(engine.state.phase, 'awards');
  advance();
  assert.equal(engine.state.phase, 'draft');
  assert.equal(engine.get('p').setup, true);
  engine.solo = false;
  assert.throws(advance, /Solo play requires/);
});
