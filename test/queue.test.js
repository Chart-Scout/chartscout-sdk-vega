import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DAY, T0, device, ok } from './helpers.js';

const down = () => 'network';

test('at most 31 usage days wait (the oldest go); a request carries them oldest first', async () => {
  const d = device({ answer: down });
  for (let i = 0; i < 40; i++) {
    d.now = T0 + i * DAY;
    await d.launch();
    await d.background();
  }
  const stored = d.stored().usage;
  assert.equal(stored.length, 31);
  assert.equal(stored[0].day, '2026-12-18', 'the 9 oldest days went');
  assert.equal(stored[30].day, '2027-01-17');

  d.fetch.answer = () => ok();
  d.now += 61 * 1000; // past the once-a-minute wait after a failure
  await d.flush();
  const body = d.last;
  assert.equal(body.usage.length, 31);
  const days = body.usage.map((u) => u.day);
  assert.deepEqual(days, [...days].sort(), 'oldest first');
  assert.equal(d.stored().usage.length, 0, 'removed after the 200');
  d.stop();
});

test('at most 20 crashes wait (the oldest go), at most 10 go in one request', async () => {
  const d = device({ answer: down });
  await d.launch();
  for (let i = 0; i < 25; i++) {
    d.now += 11 * 1000; // past the 10-second dedupe
    d.client.reportError(new Error('failure ' + i));
  }
  await d.client.idle();
  const stored = d.stored().crashes;
  assert.equal(stored.length, 20);
  assert.equal(stored[0].message, 'failure 5');
  assert.equal(stored[19].message, 'failure 24');

  d.fetch.answer = () => ok();
  d.now += 61 * 1000;
  const before = d.fetch.calls.length;
  await d.flush();
  const requests = d.fetch.calls.slice(before).map((c) => c.body);
  assert.equal(requests.length, 2, 'the rest goes in the next request');
  assert.equal(requests[0].crashes.length, 10);
  assert.equal(requests[1].crashes.length, 10);
  assert.equal(requests[0].crashes[0].message, 'failure 5', 'oldest first');
  assert.equal(d.stored().crashes.length, 0);
  d.stop();
});

test('a request stays within 64 KB; what does not fit goes next', async () => {
  const d = device({ answer: down });
  await d.launch();
  for (let i = 0; i < 10; i++) {
    d.now += 11 * 1000;
    d.client.reportError({ name: 'BigError', message: 'm'.repeat(600), stack: `at f${i} (big.js:1:1)\n` + 'x'.repeat(8100) });
  }
  await d.client.idle();
  const crash = d.stored().crashes[0];
  assert.equal(crash.message.length, 500, 'message cut to 500');
  assert.equal(crash.stack.length, 8000, 'stack cut to 8000');

  d.fetch.answer = () => ok();
  d.now += 61 * 1000;
  const before = d.fetch.calls.length;
  await d.flush();
  const calls = d.fetch.calls.slice(before);
  assert.ok(calls.length >= 2);
  for (const call of calls) assert.ok(call.bytes <= 64 * 1024, `request of ${call.bytes} bytes`);
  const sent = calls.flatMap((c) => c.body.crashes || []);
  assert.equal(sent.length, 10, 'all sent in the end');
  d.stop();
});

test('nothing is lost when counts arrive while a send is under way', async () => {
  let release;
  const d = device();
  await d.launch();
  d.fetch.answer = () => new Promise((resolve) => (release = () => resolve(ok())));
  await d.stay(10 * 60 * 1000);
  const flushing = d.client.flush();
  await new Promise((r) => setTimeout(r, 10));
  d.client.track('during_send'); // goes to a new entry, not the one in flight
  release();
  await flushing;
  await d.client.idle();
  const waiting = d.stored().usage;
  assert.equal(waiting.length, 1);
  assert.deepEqual(waiting[0].events, { during_send: 1 });
  assert.equal(waiting[0].active, 0);

  // And when the send fails, the two entries for the day become one again.
  d.fetch.answer = () => new Promise((resolve) => (release = () => resolve({ status: 503, body: {} })));
  const failing = d.client.flush();
  await new Promise((r) => setTimeout(r, 10));
  d.client.track('during_failed_send');
  release();
  await failing;
  await d.client.idle();
  const merged = d.stored().usage;
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].events, { during_send: 1, during_failed_send: 1 });
  d.stop();
});
