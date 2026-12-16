import assert from 'node:assert/strict';
import { test } from 'node:test';

import { APP_ID, HOUR, MINUTE, captureWarnings, device, ok } from './helpers.js';
import { DEV_SETTINGS_KEY, DEV_STATE_KEY, SETTINGS_KEY, STATE_KEY } from '../dist/client.js';

test('the request: address, method, headers and body shape', async () => {
  const d = device();
  await d.launch({ appVersion: '2.3.4' });
  const call = d.fetch.calls[0];
  assert.equal(call.url, 'https://chartscout.com/sdk/v1/send');
  assert.equal(call.init.method, 'POST');
  assert.deepEqual(call.init.headers, { 'Content-Type': 'application/json' });
  const body = call.body;
  assert.deepEqual(Object.keys(body), ['appId', 'sdk', 'app', 'device', 'store', 'usage', 'sessions']);
  assert.equal(body.appId, APP_ID);
  assert.equal(body.sdk, 'vega/1.2.0');
  assert.deepEqual(body.app, { version: '2.3.4' });
  assert.deepEqual(body.device, { platform: 'vega', type: 'tv', os: '1.1' }, 'no model until ChartScout says the app is not kids-safe');
  d.stop();
});

test('another base address, and the limits on version, os and model', async () => {
  const d = device({ answer: () => ok({ kidsSafe: false }) });
  await d.launch({
    baseUrl: 'http://localhost:8787/',
    appVersion: 'v'.repeat(40),
    os: 'o'.repeat(40),
    model: 'm'.repeat(80),
  });
  await d.background();
  d.now += HOUR;
  await d.launch({ baseUrl: 'http://localhost:8787/', model: 'm'.repeat(80) });
  assert.equal(d.fetch.calls[0].url, 'http://localhost:8787/sdk/v1/send');
  assert.equal(d.fetch.calls[0].body.app.version.length, 32);
  assert.equal(d.fetch.calls[0].body.device.os.length, 32);
  assert.equal(d.last.device.model.length, 64);
  d.stop();
});

test('kids-safe: no model and no trail until ChartScout answers false, and again after true', async () => {
  const d = device();
  await d.launch();
  assert.equal(d.last.device.model, undefined);
  d.client.track('ignored_for_trail'); // still kids-safe: no trail kept
  d.client.reportError(new Error('one'));
  await d.client.idle();
  assert.equal(d.last.crashes[0].trail, undefined);

  // ChartScout says the app is not kids-safe.
  d.fetch.answer = () => ok({ kidsSafe: false });
  d.now += 11000;
  await d.flush();
  assert.equal(d.last.device.model, undefined, 'followed from the next request on');
  d.client.track('level_start');
  d.now += 11000;
  d.client.reportError(new Error('two'));
  await d.client.idle();
  assert.equal(d.last.device.model, 'AFTKRT');
  assert.deepEqual(d.last.crashes[0].trail, ['level_start']);

  // Marked kids-safe again: the trail is dropped and the model stops.
  d.client.track('level_end');
  d.fetch.answer = () => ok({ kidsSafe: true });
  d.now += 6 * MINUTE;
  await d.flush();
  d.fetch.answer = () => 'network';
  d.now += 11000;
  d.client.reportError(new Error('three'));
  await d.client.idle();
  assert.equal(d.last.device.model, undefined);
  assert.equal(d.last.crashes[0].trail, undefined);
  assert.deepEqual(d.stored().trail, []);
  d.stop();
});

test('400: logged once, what was sent is dropped', async () => {
  const d = device({ answer: () => ({ status: 400, body: { error: 'usage[0].day is not a date' } }) });
  const warnings = await captureWarnings(async () => {
    await d.launch();
    d.client.reportError(new Error('x'));
    await d.client.idle();
  });
  assert.equal(d.fetch.calls.length, 2);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /400: usage\[0\]\.day is not a date/);
  assert.equal(d.stored().usage.length, 0);
  assert.equal(d.stored().crashes.length, 0);
  d.stop();
});

test('404: logged once, data kept, no more sends until the next start', async () => {
  const d = device({ answer: () => ({ status: 404, body: { error: 'unknown app' } }) });
  const warnings = await captureWarnings(async () => {
    await d.launch();
    d.client.reportError(new Error('x'));
    await d.flush();
    await d.background();
  });
  assert.equal(d.fetch.calls.length, 1);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /No app in ChartScout has the ChartScout ID/);
  assert.equal(d.stored().usage.length, 1);
  assert.equal(d.stored().crashes.length, 1);

  d.fetch.answer = () => ok();
  d.now += MINUTE;
  await d.launch();
  assert.equal(d.fetch.calls.length, 2);
  assert.equal(d.last.crashes.length, 1);
  assert.equal(d.stored().crashes.length, 0);
  d.stop();
});

test('413: the next request carries half as many items', async () => {
  const d = device({ answer: () => 'network' });
  await d.launch();
  for (let i = 0; i < 5; i++) {
    d.now += 11000;
    d.client.reportError(new Error('e' + i));
  }
  await d.client.idle();
  // 5 crashes, 1 usage entry and 1 session are waiting.
  const items = (body) => (body.crashes || []).length + (body.usage || []).length + (body.sessions || []).length;
  d.fetch.answer = (body) => (items(body) === 7 ? { status: 413, body: {} } : ok());
  d.now += MINUTE;
  const before = d.fetch.calls.length;
  await d.flush();
  const sizes = d.fetch.calls.slice(before).map((c) => items(c.body));
  assert.deepEqual(sizes, [7, 3, 3, 1]);
  assert.equal(d.stored().crashes.length, 0);
  d.stop();
});

for (const [label, answer] of [
  ['429', () => ({ status: 429, body: {} })],
  ['503', () => ({ status: 503, body: {} })],
  ['no network', () => 'network'],
  ['a 200 that is not ChartScout (captive portal)', () => ({ status: 200, body: '<html>Sign in to Wi-Fi</html>' })],
]) {
  test(`${label}: everything kept, tried again at most once a minute`, async () => {
    const d = device({ answer });
    await d.launch();
    assert.equal(d.fetch.calls.length, 1);
    d.client.reportError(new Error('x')); // a crash sends at once, but not within the minute
    await d.client.idle();
    await d.flush();
    assert.equal(d.fetch.calls.length, 1);
    assert.equal(d.stored().usage.length, 1);
    assert.equal(d.stored().crashes.length, 1);

    // A start within the minute waits too.
    await d.background();
    d.now += 30 * 1000;
    await d.launch();
    assert.equal(d.fetch.calls.length, 1);

    d.fetch.answer = () => ok();
    d.now += 31 * 1000;
    await d.flush();
    assert.equal(d.fetch.calls.length, 2);
    assert.equal(d.last.crashes.length, 1);
    assert.equal(d.stored().crashes.length, 0);
    assert.equal(d.stored().usage.length, 0);
    d.stop();
  });
}

test('going to the background sends only after 5 minutes, or when a crash waits', async () => {
  const d = device();
  await d.launch();
  await d.stay(2 * MINUTE);
  await d.background();
  assert.equal(d.fetch.calls.length, 1, 'start send was 2 minutes ago');
  d.now += MINUTE;
  await d.foreground();
  await d.stay(3 * MINUTE);
  await d.background();
  assert.equal(d.fetch.calls.length, 2, '6 minutes since the last send');
  d.now += MINUTE;
  await d.foreground();
  d.client.reportError(new Error('x'));
  await d.client.idle();
  assert.equal(d.fetch.calls.length, 3, 'a crash sends at once');
  d.stop();
});

test('a send that never answers gives up after 15 seconds', { timeout: 30000 }, async () => {
  const d = device({ answer: () => 'hang' });
  const keepAlive = setInterval(() => {}, 1000); // the SDK's own timers don't hold Node open
  const started = Date.now();
  await d.launch();
  clearInterval(keepAlive);
  assert.ok(Date.now() - started >= 14000);
  assert.equal(d.stored().usage.length, 1, 'kept');
  assert.ok(d.stored().failAt !== null, 'counts as a failure');
  d.stop();
});

test('dev: true on every request of a development build', async () => {
  const d = device({ answer: () => ok({ settings: { max_hints: 2 } }) });
  await d.launch({ dev: true });
  await d.stay(6 * MINUTE);
  await d.background();
  d.now += MINUTE;
  await d.foreground();
  d.client.reportError(new Error('x'));
  await d.client.idle();
  await d.flush();
  assert.ok(d.fetch.calls.length >= 3);
  for (const body of d.bodies) assert.equal(body.dev, true);
  assert.equal(d.client.value('max_hints'), 2, 'answered as usual');
  d.stop();
});

test("a development build keeps its own storage keys, apart from the real app's", async () => {
  const d = device({ answer: () => ok({ settings: { max_hints: 2 } }) });
  await d.launch({ dev: true });
  await d.client.idle();
  await d.flush();
  assert.ok(d.storage.data.get(DEV_STATE_KEY), 'dev state under its own key');
  assert.ok(d.storage.data.get(DEV_SETTINGS_KEY), 'dev settings under their own key');
  assert.equal(d.storage.data.get(STATE_KEY), undefined, 'the real state is untouched');
  assert.equal(d.storage.data.get(SETTINGS_KEY), undefined, 'the real settings are untouched');
  d.stop();
});

test("dev defaults to React Native's __DEV__, and the option wins over it", async () => {
  const cases = [
    { devGlobal: undefined, option: undefined, expected: undefined },
    { devGlobal: true, option: undefined, expected: true },
    { devGlobal: false, option: undefined, expected: undefined },
    { devGlobal: true, option: false, expected: undefined },
    { devGlobal: undefined, option: true, expected: true },
  ];
  try {
    for (const { devGlobal, option, expected } of cases) {
      if (devGlobal === undefined) delete globalThis.__DEV__;
      else globalThis.__DEV__ = devGlobal;
      const d = device();
      await d.launch(option === undefined ? {} : { dev: option });
      assert.equal(d.last.dev, expected, JSON.stringify({ devGlobal, option }));
      d.stop();
    }
  } finally {
    delete globalThis.__DEV__;
  }
});

test('an invalid ChartScout ID: nothing is sent, the app goes on', async () => {
  const d = device();
  const warnings = await captureWarnings(async () => {
    await d.launch({ appId: 'csa_TOO_SHORT' });
    d.client.track('still_counted');
    await d.flush();
  });
  assert.equal(d.fetch.calls.length, 0);
  assert.match(warnings.join('\n'), /is not a ChartScout ID/);
  d.stop();
});
