// The public calls (one SDK per process, so the order of these tests matters).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { ChartScoutClient } from '../dist/client.js';
import ChartScout, * as api from '../dist/index.js';
import { APP_ID, captureWarnings, fakeAppState, fakeFetch, fakeStorage, ok } from './helpers.js';

/** The fetch the SDK was started with (in the init test), for the tests after it. */
let sdkFetch = null;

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
  assert.deepEqual(api.getPromos(), []);
  assert.equal(api.pickPromo(), null);
  assert.equal(api.getLink('moreURL'), null);
  api.promoShown('early');
  api.promoTapped('early');
  const images = { 1: 'https://example.com/a.png', 4: 'https://example.com/a@4x.png' };
  assert.equal(api.promoImageUrl({ images }), images[4], 'scale 2 by default: the next larger');
  assert.equal(api.promoImageUrl({ images }, 1), images[1]);
  assert.equal(api.promoImageUrl(null), null);
  await api.flush();
});

test('init, remote settings, listeners, reportError and flush', async () => {
  const settings = { on: true, n: 2.5, s: 'hi', j: { k: [1, 2] }, nothing: null };
  const fetch = (sdkFetch = fakeFetch(() => ok({ settingsRev: 1, settings })));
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

test('cross-promotion: store, promos, links, listeners and counts through the public calls', async () => {
  // The SDK started in the init test above, with sdkFetch.
  const promo = {
    id: 'Kids Puzzles',
    url: 'https://www.amazon.com/dp/B0PUZZLES',
    weight: 2,
    width: 100,
    height: 173,
    images: { 1: 'https://example.com/p.png', 2: 'https://example.com/p@2x.png', 4: 'https://example.com/p@4x.png' },
  };
  const links = { moreURL: 'https://www.amazon.com/s?k=Eggroll+Games' };
  let changes = 0;
  const stop = api.onPromosChanged(() => changes++);
  api.onPromosChanged(() => {
    throw new Error('a bug in the app’s promos listener');
  });

  sdkFetch.answer = () => ok({ promoRev: 'r1', promos: [promo], links });
  await api.flush();
  const last = () => sdkFetch.calls[sdkFetch.calls.length - 1].body;
  assert.equal(last().store, 'amazon');
  assert.equal(last().sdk, 'vega/1.1.0');
  assert.equal(changes, 1);
  assert.deepEqual(api.getPromos(), [promo]);
  assert.deepEqual(api.pickPromo(), promo);
  assert.equal(api.promoImageUrl(api.pickPromo()), promo.images[2]);
  assert.equal(api.getLink('moreURL'), links.moreURL);
  assert.equal(api.getLink('rateThisAppURL'), null);

  await api.flush();
  assert.equal(changes, 1, 'the same promoRev: not told again');

  api.promoShown(promo.id);
  api.promoShown(promo.id);
  api.promoTapped(promo.id);
  stop();
  sdkFetch.answer = () => ok({ promoRev: 'r2', promos: [], links: {} });
  await api.flush();
  assert.deepEqual(last().usage.find((u) => u.promos).promos, { 'Kids Puzzles': { shown: 2, taps: 1 } });
  assert.equal(changes, 1, 'unsubscribed');
  assert.deepEqual(api.getPromos(), []);
  assert.equal(api.pickPromo(), null);

  assert.equal(ChartScout.pickPromo, api.pickPromo);
  assert.equal(ChartScout.onPromosChanged, api.onPromosChanged);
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
    assert.equal(typeof api.onPromosChanged(null), 'function');
    api.promoShown(undefined);
    api.promoTapped({ id: 'x' });
    assert.equal(api.promoImageUrl('Kids Puzzles'), null);
    assert.equal(api.promoImageUrl({ images: { get 2() { throw new Error('no'); } } }), null);
    assert.equal(api.getLink(null), null);
    assert.equal(api.getLink('__proto__'), null);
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
