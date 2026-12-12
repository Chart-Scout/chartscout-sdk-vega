// The public calls (one SDK per process, so the order of these tests matters).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ChartScoutClient } from '../dist/client.js';
import ChartScout, * as api from '../dist/index.js';
import { APP_ID, captureWarnings, fakeAppState, fakeFetch, fakeStorage, ok } from './helpers.js';

test('SDK_VERSION is the package version', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(api.SDK_VERSION, pkg.version);
  assert.equal(pkg.name, 'chartscout-sdk-vega');
});

test('before init every call is safe and gives the fallback', async () => {
  api.track('early');
  api.reportError(new Error('early'));
  assert.equal(api.getBool('x', true), true);
  assert.equal(api.getNumber('x', 4), 4);
  assert.equal(api.getString('x', 'y'), 'y');
  assert.equal(api.getJson('x'), null);
  await api.flush();
});

test('init, remote settings, listeners, reportError and flush', async () => {
  const settings = { on: true, n: 2.5, s: 'hi', j: { k: [1, 2] }, nothing: null };
  const fetch = fakeFetch(() => ok({ settingsRev: 1, settings }));
  let changes = 0;
  const unsubscribe = api.onSettingsChanged(() => changes++);
  let broken = 0;
  api.onSettingsChanged(() => {
    broken++;
    throw new Error('a bug in the app’s listener');
  });

  await api.init({ appId: APP_ID, storage: fakeStorage(), appState: fakeAppState(), appVersion: '3.0.0', fetch });
  await api.flush();
  assert.equal(changes, 1);
  assert.equal(broken, 1, 'a listener that throws does not stop the others or the SDK');

  assert.equal(api.getBool('on', false), true);
  assert.equal(api.getBool('n', false), false, 'another type gives the fallback');
  assert.equal(api.getNumber('n', 0), 2.5);
  assert.equal(api.getString('s', ''), 'hi');
  assert.equal(api.getString('on', 'fallback'), 'fallback');
  assert.equal(api.getJson('j'), '{"k":[1,2]}');
  assert.equal(api.getJson('s'), '"hi"');
  assert.equal(api.getJson('nothing'), 'null');
  assert.equal(api.getJson('missing'), null);

  unsubscribe();
  fetch.answer = () => ok({ settingsRev: 2, settings: { on: false } });
  await api.flush();
  assert.equal(api.getBool('on', true), false);
  assert.equal(changes, 1, 'unsubscribed');
  assert.equal(broken, 2);

  // A message gets the app's call site as its stack (not the SDK's own frame).
  api.reportError('Purchase failed');
  await api.flush();
  const crash = fetch.calls.flatMap((c) => c.body.crashes || [])[0];
  assert.equal(crash.kind, 'error');
  assert.equal(crash.message, 'Purchase failed');
  assert.match(crash.stack.split('\n')[0], /index\.test\.js/);

  const warnings = await captureWarnings(async () => {
    await api.init({ appId: APP_ID, storage: fakeStorage(), appState: fakeAppState(), appVersion: '9.9.9', fetch });
  });
  assert.match(warnings.join('\n'), /init was called again/);

  assert.equal(ChartScout.track, api.track);
  assert.equal(ChartScout.getJson, api.getJson);
});

test('odd arguments never throw', async () => {
  assert.doesNotThrow(() => {
    api.track(undefined);
    api.track({});
    api.reportError(undefined);
    api.reportError(null, 'yes');
    api.reportError({ toString() { throw new Error('no'); } });
    assert.equal(api.getBool(null, true), true);
    assert.equal(api.getJson(123), null);
    assert.equal(typeof api.onSettingsChanged('not a function'), 'function');
  });
  await api.flush();
});

test('broken storage, AppState and fetch never throw out of the SDK', async () => {
  const storage = {
    getItem() {
      throw new Error('disk gone');
    },
    setItem() {
      return Promise.reject(new Error('disk full'));
    },
  };
  const appState = {
    currentState: 'active',
    addEventListener() {
      throw new Error('no AppState');
    },
  };
  const fetch = () => {
    throw new Error('fetch is broken');
  };
  await captureWarnings(async () => {
    const c = new ChartScoutClient({ appId: APP_ID, storage, appState, appVersion: '1.0.0', fetch });
    await c.ready;
    c.track('x');
    c.reportError(null);
    c.reportError(undefined, true);
    c.reportError({ weird: true });
    await c.flush();
    await c.idle();
    c.stop();

    const bare = new ChartScoutClient(null);
    await bare.ready;
    bare.track('y');
    await bare.flush();
    bare.stop();
  });
});
