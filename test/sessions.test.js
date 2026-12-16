import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HOUR, MINUTE, STATE_KEY, captureWarnings, device, ok } from './helpers.js';

const ID = /^[a-z0-9]{16}$/;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const adult = () => ok({ kidsSafe: false });

test('the first request has the session, with version, os, device type and no events yet', async () => {
  const d = device();
  await d.launch({ appVersion: '2.3.4' });
  assert.equal(d.fetch.calls.length, 1);
  assert.deepEqual(d.last.device, { platform: 'vega', type: 'tv', os: '1.1' });
  assert.equal(d.last.sessions.length, 1);
  const { id, ...rest } = d.last.sessions[0];
  assert.match(id, ID);
  assert.deepEqual(rest, {
    start: '2026-12-09T12:00:00Z',
    version: '2.3.4',
    os: '1.1',
    seconds: 0,
    total: 0,
    from: 0,
    events: [],
  });
  d.stop();
});

test('without an OS version the session has none', async () => {
  const d = device();
  await d.launch({ os: undefined });
  assert.equal('os' in d.last.device, false);
  assert.equal('os' in d.last.sessions[0], false);
  d.stop();
});

test('deviceType: by platform, the option overrides it, unknown values fall back', async () => {
  const cases = [
    [{}, 'tv'],
    [{ platform: 'quest' }, 'headset'],
    [{ platform: 'windows' }, 'computer'],
    [{ platform: 'android' }, 'other'],
    [{ platform: 'android', deviceType: 'tablet' }, 'tablet'],
    [{ deviceType: 'fridge' }, 'tv'],
  ];
  for (const [options, type] of cases) {
    const d = device();
    await d.launch(options);
    assert.equal(d.last.device.type, type, JSON.stringify(options));
    d.stop();
  }
});

test('later requests carry only the new events, with from, and the seconds and total so far', async () => {
  const d = device();
  await d.launch();
  const id = d.last.sessions[0].id;
  d.now += 12 * 1000;
  d.client.track('level_start');
  d.now += 1900;
  d.client.track('has space'); // not a name: not listed either
  d.client.track('store_opened');
  d.client.countPromo('Kids Puzzles', 'shown'); // not an event
  await d.stay(6 * MINUTE);
  await d.background();
  assert.deepEqual(d.last.sessions, [
    {
      id,
      start: '2026-12-09T12:00:00Z',
      version: '1.0.0',
      os: '1.1',
      seconds: 374,
      total: 2,
      from: 0,
      events: [
        ['level_start', 12],
        ['store_opened', 13],
      ],
    },
  ]);

  d.now += MINUTE;
  await d.foreground(); // the same session
  assert.equal(d.fetch.calls.length, 2, 'nothing is sent for coming back within 30 minutes');
  d.client.track('level_start');
  await d.stay(6 * MINUTE);
  await d.background();
  const piece = d.last.sessions[0];
  assert.equal(piece.id, id);
  assert.equal(piece.seconds, 734, 'the total, without the minute away');
  assert.equal(piece.total, 3);
  assert.equal(piece.from, 2);
  assert.deepEqual(piece.events, [['level_start', 433]], 'by the clock, the minute away included');

  // All sent: the next start forgets it.
  d.now += HOUR;
  await d.launch();
  assert.equal(d.last.sessions.length, 1);
  assert.notEqual(d.last.sessions[0].id, id);
  assert.deepEqual(
    d.stored().sessions.map((s) => s.id),
    [d.last.sessions[0].id],
  );
  d.stop();
});

test('a send that failed is sent again with the same from, across runs too', async () => {
  const d = device();
  await d.launch();
  d.client.track('one');
  d.now += 2000;
  await d.flush();
  assert.equal(d.last.sessions[0].from, 0);

  d.fetch.answer = () => 'network';
  d.client.track('two');
  d.now += 2000;
  await d.flush();
  assert.equal(d.last.sessions[0].from, 1);
  assert.deepEqual(d.last.sessions[0].events, [['two', 2]]);

  d.client.track('three');
  await d.background();
  const id = d.last.sessions[0].id;
  d.fetch.answer = () => ok();
  d.now += HOUR;
  await d.launch();
  assert.equal(d.last.sessions.length, 2, 'the old one and the new one');
  const [old, fresh] = d.last.sessions;
  assert.equal(old.id, id, 'oldest first');
  assert.equal(old.from, 1);
  assert.equal(old.total, 3);
  assert.deepEqual(old.events, [
    ['two', 2],
    ['three', 4],
  ]);
  assert.notEqual(fresh.id, id);
  assert.equal(d.stored().sessions.length, 1, 'the old one is forgotten once all of it has arrived');
  d.stop();
});

test('400: what the piece held is dropped, the session goes on after it', async () => {
  const d = device();
  await d.launch();
  d.client.track('refused');
  d.fetch.answer = () => ({ status: 400, body: { error: 'no' } });
  await captureWarnings(() => d.flush());
  d.fetch.answer = () => ok();
  d.client.track('next');
  await d.flush();
  assert.equal(d.last.sessions[0].from, 1);
  assert.deepEqual(d.last.sessions[0].events, [['next', 0]]);
  d.stop();
});

for (const [label, answer] of [
  ['answered', ok()],
  ['that fails', { status: 503, body: {} }],
]) {
  test(`events tracked during a send ${label} are neither lost nor skipped`, async () => {
    let release;
    const d = device();
    await d.launch();
    d.client.track('before');
    d.fetch.answer = () => new Promise((resolve) => (release = () => resolve(answer)));
    const flushing = d.client.flush();
    await wait(10);
    d.client.track('during');
    release();
    await flushing;
    await d.client.idle();
    d.fetch.answer = () => ok();
    d.now += MINUTE;
    await d.flush();
    const piece = d.last.sessions[0];
    assert.equal(piece.total, 2);
    const names = piece.events.map((e) => e[0]);
    if (answer.status === 200) {
      assert.equal(piece.from, 1);
      assert.deepEqual(names, ['during']);
    } else {
      assert.equal(piece.from, 0);
      assert.deepEqual(names, ['before', 'during']);
    }
    d.stop();
  });
}

test('a session that ends during a send keeps what is left until that has arrived', async () => {
  let release;
  const d = device();
  await d.launch();
  const id = d.last.sessions[0].id;
  d.fetch.answer = () => new Promise((resolve) => (release = () => resolve(ok())));
  const flushing = d.client.flush();
  await wait(10);
  d.client.track('last_one');
  d.appState.set('background');
  d.now += HOUR;
  d.appState.set('active'); // asks for a send while one is out
  d.fetch.answer = () => ok();
  release();
  await flushing;
  await d.client.idle();
  assert.deepEqual(
    d.last.sessions.map((s) => [s.id === id, s.from, s.events]),
    [
      [true, 0, [['last_one', 0]]],
      [false, 0, []],
    ],
  );
  assert.equal(d.stored().sessions.length, 1);
  d.stop();
});

test('the first 500 events are listed, later ones only add to the total', async () => {
  const d = device({ answer: () => 'network' });
  await d.launch();
  for (let i = 0; i < 300; i++) d.client.track('e' + i);
  d.fetch.answer = () => ok();
  d.now += MINUTE;
  await d.flush();
  assert.equal(d.last.sessions[0].events.length, 300);
  for (let i = 300; i < 520; i++) d.client.track('e' + i);
  await d.flush();
  const piece = d.last.sessions[0];
  assert.equal(piece.from, 300);
  assert.equal(piece.total, 520);
  assert.equal(piece.events.length, 200);
  assert.equal(piece.events[199][0], 'e499');

  d.client.track('one_more');
  await d.flush();
  const { from, total, events } = d.last.sessions[0];
  assert.deepEqual({ from, total, events }, { from: 500, total: 521, events: [] });
  d.stop();
});

test('at most 20 sessions wait (the oldest go), and go in one request, oldest first', async () => {
  const d = device({ answer: () => 'network' });
  const starts = [];
  for (let i = 0; i < 25; i++) {
    starts.push(new Date(d.now).toISOString().replace('.000Z', 'Z'));
    await d.launch();
    await d.background();
    d.now += HOUR;
  }
  assert.equal(d.stored().sessions.length, 20);
  d.fetch.answer = () => ok();
  await d.flush();
  assert.deepEqual(
    d.last.sessions.map((s) => s.start),
    starts.slice(5),
  );
  assert.equal(new Set(d.last.sessions.map((s) => s.id)).size, 20);
  d.stop();
});

test('kids-safe: the type of device and the session, but no model, trail or crash session', async () => {
  const d = device();
  await d.launch();
  d.client.track('level_start');
  d.client.reportError(new Error('x'));
  await d.client.idle();
  await d.stay(2 * MINUTE);
  d.now += HOUR;
  await d.launch(); // killed in the foreground: an exit too
  assert.deepEqual(
    d.sentCrashes().map((c) => c.kind),
    ['error', 'exit'],
  );
  for (const crash of d.sentCrashes()) {
    assert.equal('session' in crash, false);
    assert.equal('trail' in crash, false);
  }
  for (const body of d.bodies) {
    assert.deepEqual(body.device, { platform: 'vega', type: 'tv', os: '1.1' });
    assert.ok(body.sessions.length >= 1);
  }
  assert.deepEqual(d.sentSessions().find((s) => s.total === 1).events, [['level_start', 0]]);
  d.stop();
});

test('crashes carry the session they happened in, forgotten when the app turns out to be kids-safe', async () => {
  const d = device({ answer: adult });
  await d.launch();
  const id = d.last.sessions[0].id;
  d.client.reportError(new Error('one'));
  await d.client.idle();
  assert.equal(d.last.crashes[0].session, id);
  assert.equal(d.last.device.model, 'AFTKRT');

  // Eleven waiting: the answer to the first ten says kids-safe, the last one goes without.
  d.fetch.answer = () => 'network';
  for (let i = 0; i < 11; i++) {
    d.now += 11000;
    d.client.reportError(new Error('e' + i));
  }
  await d.client.idle();
  assert.ok(d.stored().crashes.every((c) => c.session === id));
  d.fetch.answer = () => ok({ kidsSafe: true });
  d.now += MINUTE;
  await d.flush();
  assert.equal(d.last.crashes.length, 1);
  assert.equal('session' in d.last.crashes[0], false);
  d.stop();
});

test('an exit carries the id of the session that was running', async () => {
  const d = device({ answer: adult });
  await d.launch();
  await d.stay(MINUTE);
  await d.flush(); // all of the session has arrived: the id is still there for the exit
  const id = d.last.sessions[0].id;
  d.now += HOUR;
  await d.launch();
  assert.equal(d.last.crashes[0].kind, 'exit');
  assert.equal(d.last.crashes[0].session, id);
  assert.notEqual(d.last.sessions[d.last.sessions.length - 1].id, id);
  d.stop();
});

test('back after 30 minutes: a new session, sent at once', async () => {
  const d = device();
  await d.launch();
  const id = d.last.sessions[0].id;
  await d.stay(MINUTE);
  await d.background();
  assert.equal(d.fetch.calls.length, 1);
  d.now += 30 * MINUTE;
  await d.foreground();
  assert.equal(d.fetch.calls.length, 2);
  assert.deepEqual(
    d.last.sessions.map((s) => [s.id === id, s.start, s.seconds]),
    [
      [true, '2026-12-09T12:00:00Z', 60],
      [false, '2026-12-09T12:31:00Z', 0],
    ],
  );
  assert.equal(d.last.device.type, 'tv');
  d.stop();
});

test('back after 30 minutes, within a minute of a send that failed: waits', async () => {
  const d = device();
  await d.launch();
  await d.stay(MINUTE);
  await d.background();
  d.now += 30 * MINUTE;
  d.fetch.answer = () => 'network';
  await d.flush();
  d.now += 30 * 1000;
  await d.foreground();
  assert.equal(d.fetch.calls.length, 2, 'no request within the minute');
  assert.equal(d.stored().sessions.length, 2, 'but it is in storage');
  d.fetch.answer = () => ok();
  d.now += 5 * MINUTE;
  await d.background();
  assert.equal(d.last.sessions.length, 2);
  d.stop();
});

test('waking from a long sleep with the app open: a new session, sent at once', async () => {
  const d = device();
  await d.launch();
  await d.stay(2 * MINUTE);
  d.now += 3 * HOUR;
  d.client.tick();
  await d.client.idle();
  assert.equal(d.fetch.calls.length, 2);
  assert.deepEqual(
    d.last.sessions.map((s) => [s.start, s.seconds]),
    [
      ['2026-12-09T12:00:00Z', 180],
      ['2026-12-09T15:02:00Z', 0],
    ],
  );
  d.stop();
});

/** 4 sessions of 500 long event names each, and 10 large crashes, all waiting. */
async function full(d) {
  d.fetch.answer = () => 'network';
  for (let i = 0; i < 4; i++) {
    await d.launch();
    for (let n = 0; n < 500; n++) d.client.track('x'.repeat(36) + String(n).padStart(4, '0'));
    await d.background();
    d.now += HOUR;
  }
  for (let i = 0; i < 10; i++) {
    d.now += 11000;
    d.client.reportError({ name: 'BigError', message: 'm', stack: `at f${i}\n` + 'x'.repeat(7900) });
  }
  await d.client.idle();
  d.now += MINUTE;
}

/** The events of each session put together from its pieces, as ChartScout does. */
function assembled(bodies) {
  const sessions = new Map();
  for (const piece of bodies.flatMap((b) => b.sessions || [])) {
    const events = sessions.get(piece.id) || [];
    assert.equal(piece.from, events.length, 'each piece starts where the last one ended');
    sessions.set(piece.id, events.concat(piece.events));
  }
  return [...sessions.values()];
}

test('a request stays within 64 KB with sessions too: a long one goes in parts', async () => {
  const d = device();
  await full(d);
  const before = d.fetch.calls.length;
  d.fetch.answer = () => ok();
  await d.flush();
  const calls = d.fetch.calls.slice(before);
  for (const call of calls) assert.ok(call.bytes <= 64 * 1024, `request of ${call.bytes} bytes`);
  assert.ok(calls.some((c) => c.bytes > 63 * 1024), 'the room is used');
  const sessions = assembled(calls.map((c) => c.body));
  assert.equal(sessions.length, 4);
  for (const events of sessions) {
    assert.equal(events.length, 500);
    assert.deepEqual(
      events.map((e) => Number(e[0].slice(36))),
      events.map((_, i) => i),
    );
  }
  assert.equal(calls.flatMap((c) => c.body.crashes || []).length, 10);
  assert.equal(d.stored().sessions.length, 1, 'the running one');
  d.stop();
});

test('413: a single session goes with half its events at a time', async () => {
  const d = device({ answer: () => 'network' });
  await d.launch();
  for (let i = 0; i < 100; i++) d.client.track('e' + i);
  const count = (b) => (b.sessions || []).reduce((n, s) => n + s.events.length, 0);
  d.fetch.answer = (b) => (count(b) > 30 ? { status: 413, body: {} } : ok());
  d.now += MINUTE;
  const before = d.fetch.calls.length;
  const warnings = await captureWarnings(() => d.flush());
  const bodies = d.bodies.slice(before);
  assert.deepEqual(warnings, [], 'nothing dropped');
  const accepted = bodies.filter((b) => count(b) <= 30);
  assert.deepEqual(assembled(accepted)[0].length, 100);
  assert.equal(d.stored().usage.length, 0);
  d.stop();
});

test('state saved by SDK 1.1.0 loads without loss', async () => {
  const d = device();
  d.storage.data.set(
    STATE_KEY,
    JSON.stringify({
      first: '2026-12-01',
      newSent: true,
      lastDay: '2026-12-08',
      lastWeek: '2026-12-07',
      lastMonth: '2026-12',
      kidsSafe: false,
      mark: { v: '0.9.0', t: Date.UTC(2026, 11, 8, 10) },
      trail: ['level_start'],
      usage: [
        { day: '2026-12-08', version: '0.9.0', active: 1, week: 1, month: 0, new: 0, age: 7, sessions: 2, seconds: 90, events: { a: 3 } },
      ],
      crashes: [
        { at: '2026-12-08T09:00:00Z', version: '0.9.0', kind: 'error', fatal: false, type: 'Error', message: 'm', stack: 's', trail: ['a'] },
      ],
      failAt: null,
    }),
  );
  await d.launch();
  assert.equal(d.last.usage.length, 2);
  assert.deepEqual(d.last.usage[0], {
    day: '2026-12-08',
    version: '0.9.0',
    active: 1,
    week: 1,
    month: 0,
    new: 0,
    age: 7,
    sessions: 2,
    seconds: 90,
    events: { a: 3 },
  });
  assert.equal(d.last.usage[1].new, 0);
  assert.equal(d.last.usage[1].age, 8);
  assert.equal(d.last.device.model, 'AFTKRT', 'what ChartScout said about kids-safe is kept');
  const [error, exit] = d.last.crashes;
  assert.deepEqual(error.trail, ['a']);
  assert.equal(exit.kind, 'exit');
  assert.deepEqual(exit.trail, ['level_start']);
  assert.equal('session' in exit, false, 'that run had no session id');
  assert.equal(d.last.sessions.length, 1);
  d.stop();
});

test('damaged stored sessions are left out; the rest is kept', async () => {
  const d = device();
  const good = { id: 'a'.repeat(16), start: Date.UTC(2026, 11, 8), version: '1.0.0', seconds: 5, total: 9, from: 1, events: [['a', 2], ['not ok', 1], 7], sent: null };
  d.storage.data.set(
    STATE_KEY,
    JSON.stringify({ sessions: [null, {}, { ...good, id: 'short' }, { ...good, start: 1e300 }, good] }),
  );
  await d.launch();
  assert.equal(d.last.sessions.length, 2);
  assert.deepEqual(d.last.sessions[0], {
    id: good.id,
    start: '2026-12-08T00:00:00Z',
    version: '1.0.0',
    seconds: 5,
    total: 9,
    from: 1,
    events: [['a', 2]],
  });
  d.stop();
});
