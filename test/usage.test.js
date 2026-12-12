import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DAY, HOUR, MINUTE, T0, device } from './helpers.js';

test('the first start sends a new, active entry with one session', async () => {
  const d = device();
  await d.launch();
  assert.equal(d.fetch.calls.length, 1);
  assert.deepEqual(d.last.usage, [
    {
      day: '2026-12-09',
      version: '1.0.0',
      active: 1,
      week: 1,
      month: 1,
      new: 1,
      age: 0,
      sessions: 1,
      seconds: 0,
    },
  ]);
  d.stop();
});

test('day, week, month, new and age flags across days', async () => {
  const d = device();
  await d.launch();
  await d.stay(10 * MINUTE);
  await d.background(); // 10 minutes after the start send: sends again

  const later = d.last.usage;
  assert.equal(later.length, 1);
  assert.deepEqual(later[0], {
    day: '2026-12-09',
    version: '1.0.0',
    active: 0,
    week: 0,
    month: 0,
    new: 0,
    sessions: 0,
    seconds: 600,
  });
  assert.equal('age' in later[0], false, 'age only goes with active: 1');

  // Same day, a new run.
  d.now += 2 * HOUR;
  await d.launch();
  assert.deepEqual(
    pick(d.last.usage[0], ['day', 'active', 'week', 'month', 'new', 'sessions']),
    { day: '2026-12-09', active: 0, week: 0, month: 0, new: 0, sessions: 1 },
  );

  // Thursday: a new day in the same week and month.
  await d.background();
  d.now = T0 + DAY;
  await d.launch();
  assert.deepEqual(pick(d.last.usage[0], ['day', 'active', 'week', 'month', 'new', 'age']), {
    day: '2026-12-10',
    active: 1,
    week: 0,
    month: 0,
    new: 0,
    age: 1,
  });

  // Monday 2026-12-14: a new ISO week.
  await d.background();
  d.now = Date.UTC(2026, 11, 14, 9);
  await d.launch();
  assert.deepEqual(pick(d.last.usage[0], ['day', 'active', 'week', 'month', 'age']), {
    day: '2026-12-14',
    active: 1,
    week: 1,
    month: 0,
    age: 5,
  });

  // Tuesday 2026-12-29, then Friday 2027-01-01: the same ISO week, a new month.
  await d.background();
  d.now = Date.UTC(2026, 11, 29, 9);
  await d.launch();
  assert.equal(d.last.usage[0].week, 1);
  await d.background();
  d.now = Date.UTC(2027, 0, 1, 9);
  await d.launch();
  assert.deepEqual(pick(d.last.usage[0], ['day', 'active', 'week', 'month', 'new', 'age']), {
    day: '2027-01-01',
    active: 1,
    week: 0,
    month: 1,
    new: 0,
    age: 23,
  });
  d.stop();
});

test('a new app version the same day gets its own entry, not another active', async () => {
  const d = device();
  await d.launch({ appVersion: '1.0.0' });
  await d.background();
  d.now += HOUR;
  await d.launch({ appVersion: '1.1.0' });
  const entry = d.last.usage[0];
  assert.equal(entry.version, '1.1.0');
  assert.equal(entry.active, 0);
  assert.equal(d.last.app.version, '1.1.0');
  d.stop();
});

test('sessions: back within 30 minutes is the same session, after 30 minutes a new one', async () => {
  const d = device();
  await d.launch();
  await d.stay(MINUTE);
  await d.background();
  d.now += 29 * MINUTE;
  await d.foreground();
  await d.stay(MINUTE);
  await d.background();
  d.now += 30 * MINUTE;
  await d.foreground();
  await d.stay(MINUTE);
  await d.flush();

  const day = d.totals('2026-12-09');
  assert.equal(day.sessions, 2);
  assert.equal(day.seconds, 180);
  assert.equal(day.active, 1);
  d.stop();
});

test('coming back on a new UTC day sets the day flags for it', async () => {
  const d = device({ t: Date.UTC(2026, 11, 9, 23, 50) });
  await d.launch();
  await d.background();
  d.now = Date.UTC(2026, 11, 10, 0, 40);
  await d.foreground();
  await d.flush();
  const thursday = d.sentUsage().find((u) => u.day === '2026-12-10');
  assert.equal(thursday.active, 1);
  assert.equal(thursday.sessions, 1);
  assert.equal(thursday.age, 1);
  d.stop();
});

test('foreground time is split at UTC midnight', async () => {
  const d = device({ t: Date.UTC(2026, 11, 9, 23, 59) });
  await d.launch();
  await d.stay(2 * MINUTE);
  await d.background();
  await d.flush();
  assert.equal(d.totals('2026-12-09').seconds, 60);
  const thursday = d.totals('2026-12-10');
  assert.equal(thursday.seconds, 60);
  assert.equal(thursday.active, 1);
  assert.equal(thursday.sessions, 0);
  d.stop();
});

test('a device asleep with the app open: the sleep is not foreground time', async () => {
  const d = device();
  await d.launch();
  await d.stay(5 * MINUTE);
  d.now += 3 * HOUR; // the TV was off; no timer ran
  d.client.tick();
  await d.client.idle();
  await d.background();
  await d.flush();
  const day = d.totals('2026-12-09');
  assert.equal(day.seconds, 6 * 60, 'five minutes, plus at most one tick');
  assert.equal(day.sessions, 2, 'waking after 30 minutes or more is a new session');
  d.stop();
});

test('an app started in the background counts its session when it comes to the foreground', async () => {
  const d = device();
  await d.launch({ state: 'background' });
  assert.equal(d.last.usage, undefined, 'nothing to send yet');
  assert.equal(d.stored().mark, null);
  d.now += MINUTE;
  await d.foreground();
  assert.ok(d.stored().mark, 'the foreground mark is set');
  await d.flush();
  assert.equal(d.totals('2026-12-09').sessions, 1);
  d.stop();
});

test('events: counted per name, bad names ignored, past 50 names under "other"', async () => {
  const d = device({ answer: () => ({ status: 503, body: {} }) });
  await d.launch();
  const c = d.client;
  c.track('level_complete');
  c.track('level_complete');
  c.track('store:opened-1.0');
  c.track('');
  c.track('has space');
  c.track('x'.repeat(41));
  c.track('__proto__');
  c.track(42);
  for (let i = 0; i < 60; i++) c.track('e' + i);
  await d.background();
  const events = d.stored().usage[0].events;
  assert.equal(events.level_complete, 2);
  assert.equal(events['store:opened-1.0'], 1);
  assert.equal(Object.keys(events).length, 51, '50 names, plus other');
  assert.equal(events.e47, 1);
  assert.equal(events.e48, undefined);
  assert.equal(events.other, 12, '62 names tracked, 50 kept by name');
  assert.equal(Object.prototype.hasOwnProperty.call(events, '__proto__'), false);
  d.stop();
});

function pick(o, keys) {
  return Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
}
