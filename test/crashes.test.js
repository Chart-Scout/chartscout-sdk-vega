import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { HOUR, MINUTE, STATE_KEY, captureWarnings, device, ok } from './helpers.js';

/** A stand-in for React Native's ErrorUtils, with the app's own handler already set. */
function installErrorUtils(appHandler = () => {}) {
  globalThis.ErrorUtils = {
    handler: appHandler,
    setGlobalHandler(fn) {
      this.handler = fn;
    },
    getGlobalHandler() {
      return this.handler;
    },
  };
  return globalThis.ErrorUtils;
}

afterEach(() => {
  delete globalThis.ErrorUtils;
  delete globalThis.HermesInternal;
  delete globalThis.__DEV__;
});

test('a run killed in the foreground is an exit crash on the next start', async () => {
  const d = device({ answer: () => ok({ kidsSafe: false }) });
  await d.launch({ appVersion: '1.0.0' });
  d.client.track('level_start');
  d.client.track('store_opened');
  await d.stay(3 * MINUTE); // the timer saves the trail and the last-seen time
  const lastSeen = d.now;
  const session = d.sentSessions()[0].id;

  d.now += HOUR;
  await d.launch({ appVersion: '1.0.1' }); // no background before: killed
  const crashes = d.last.crashes;
  assert.equal(crashes.length, 1);
  assert.deepEqual(crashes[0], {
    at: new Date(lastSeen).toISOString().replace('.000Z', 'Z'),
    version: '1.0.0',
    kind: 'exit',
    fatal: true,
    type: 'AppExit',
    message: 'The app ended while in the foreground.',
    stack: '',
    session,
    trail: ['level_start', 'store_opened'],
  });
  assert.equal(d.last.app.version, '1.0.1');
  d.stop();
});

test('no exit crash after the app went to the background', async () => {
  const d = device();
  await d.launch();
  await d.background();
  d.now += HOUR;
  await d.launch();
  assert.equal(d.last.crashes, undefined);
  d.stop();
});

test('without AppState no exit is reported (every run would look like one)', async () => {
  const d = device();
  const warnings = await captureWarnings(async () => {
    await d.launch({ appState: undefined });
    d.now += HOUR;
    await d.launch({ appState: undefined });
  });
  assert.match(warnings[0], /exits are not reported/);
  assert.equal(d.stored().mark, null);
  assert.equal(d.last.crashes, undefined);
  assert.equal(d.last.usage[0].sessions, 1);
  d.stop();
});

test('no exit crash when the run recorded a fatal crash', async () => {
  const d = device();
  await d.launch();
  d.client.reportError(new Error('cannot go on'), true);
  await d.client.idle();
  d.now += HOUR;
  await d.launch();
  assert.deepEqual(
    d.sentCrashes().map((c) => c.kind),
    ['error'],
  );
  d.stop();
});

test('unhandled errors: written to storage before the previous handler runs, which is still called', async () => {
  const d = device({ answer: () => 'network' });
  const calls = [];
  let storedWhenAppHandlerRan = null;
  const appHandler = (error, isFatal) => {
    storedWhenAppHandlerRan = d.storage.data.get(STATE_KEY);
    calls.push({ error, isFatal });
  };
  installErrorUtils(appHandler);
  await d.launch();
  const ours = globalThis.ErrorUtils.getGlobalHandler();
  assert.notEqual(ours, appHandler);

  const err = new TypeError('undefined is not a function');
  ours(err, true);
  assert.equal(calls.length, 0, 'a fatal error waits for storage first');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls.length, 1, 'the previous handler was called');
  assert.equal(calls[0].error, err);
  assert.equal(calls[0].isFatal, true);

  const stored = JSON.parse(storedWhenAppHandlerRan);
  assert.equal(stored.crashes.length, 1);
  const crash = stored.crashes[0];
  assert.equal(crash.kind, 'exception');
  assert.equal(crash.fatal, true);
  assert.equal(crash.type, 'TypeError');
  assert.equal(crash.message, 'undefined is not a function');
  assert.ok(crash.stack.startsWith('at '), 'the stack starts at the first frame');
  assert.ok(!crash.stack.includes('undefined is not a function'), 'no message in the stack');
  assert.equal(stored.mark.fatal, true, 'so the next start adds no exit crash');

  // A non-fatal one goes to the previous handler at once.
  ours(new Error('not fatal'), false);
  assert.equal(calls.length, 2);
  await d.client.idle();
  d.stop();
});

test('the same type and stack within 10 seconds is counted once', async () => {
  installErrorUtils();
  const d = device({ answer: () => 'network' });
  await d.launch();
  const handler = globalThis.ErrorUtils.getGlobalHandler();
  const errors = [];
  for (let i = 0; i < 3; i++) errors.push(new RangeError('index ' + i)); // one stack, other messages
  handler(errors[0], false);
  d.now += 5000;
  handler(errors[1], false);
  d.now += 6000;
  handler(errors[2], false);
  await d.client.idle();
  assert.deepEqual(
    d.stored().crashes.map((c) => c.message),
    ['index 0', 'index 2'],
  );
  d.stop();
});

test('reportError: kind error, not fatal unless asked', async () => {
  const d = device({ answer: () => 'network' });
  await d.launch();
  d.client.reportError(new SyntaxError('bad data'));
  d.now += 11000;
  d.client.reportError('Purchase failed', false, 'at buy (app.js:10:2)');
  d.now += 11000;
  d.client.reportError(new Error('closing'), true);
  await d.client.idle();
  const crashes = d.stored().crashes;
  assert.deepEqual(
    crashes.map((c) => [c.kind, c.fatal, c.type, c.message]),
    [
      ['error', false, 'SyntaxError', 'bad data'],
      ['error', false, 'Error', 'Purchase failed'],
      ['error', true, 'Error', 'closing'],
    ],
  );
  assert.equal(crashes[1].stack, 'at buy (app.js:10:2)', 'a message gets the call site as its stack');
  d.stop();
});

test('unhandled promise rejections through Hermes, but not in development builds', async () => {
  let tracker = null;
  globalThis.HermesInternal = { enablePromiseRejectionTracker: (options) => (tracker = options) };
  const d = device({ answer: () => 'network' });
  await d.launch();
  assert.ok(tracker && typeof tracker.onUnhandled === 'function');
  tracker.onUnhandled(1, new TypeError('fetch failed'));
  d.now += 11000;
  tracker.onUnhandled(2, 'just a string');
  await d.client.idle();
  assert.deepEqual(
    d.stored().crashes.map((c) => [c.kind, c.fatal, c.type, c.message]),
    [
      ['exception', false, 'TypeError', 'fetch failed'],
      ['exception', false, 'UnhandledRejection', 'just a string'],
    ],
  );
  d.stop();

  tracker = null;
  globalThis.__DEV__ = true;
  const dev = device();
  await dev.launch();
  assert.equal(tracker, null, "React Native's own development tracker is left alone");
  dev.stop();
});

test('stop() gives the global handler back', async () => {
  const errorUtils = installErrorUtils();
  const original = errorUtils.getGlobalHandler();
  const d = device();
  await d.launch();
  assert.notEqual(errorUtils.getGlobalHandler(), original);
  d.stop();
  assert.equal(errorUtils.getGlobalHandler(), original);
});
