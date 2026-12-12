// Cross-promotion: the store sent, promos and links from the answer, picking, images and counts.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DAY, HOUR, MINUTE, SETTINGS_KEY, T0, captureWarnings, device, ok } from './helpers.js';

const IMAGES = 'https://chartscout.com/sdk/v1/promo/csa_k3v9q2m8x4w7r1t6p5z0/';

function promo(id, extra = {}) {
  const file = id.replace(/\W/g, '');
  return {
    id,
    url: `https://www.amazon.com/dp/${file}`,
    weight: 1,
    width: 100,
    height: 173,
    images: { 1: `${IMAGES}${file}.png?v=1`, 2: `${IMAGES}${file}@2x.png?v=2`, 4: `${IMAGES}${file}@4x.png?v=4` },
    ...extra,
  };
}

const PROMOS = [promo('Animal First Grade Math Games'), promo('Kids Puzzles', { weight: 3 })];
const LINKS = { rateThisAppURL: 'https://www.amazon.com/dp/B0RATE', moreURL: 'https://www.amazon.com/s?k=Eggroll+Games' };

function withPromos(extra = {}) {
  return ok({ promoRev: '3f9a1c2e', promos: PROMOS, links: LINKS, ...extra });
}

/** Runs `fn` with console.log captured; returns the lines. */
async function captureLogs(fn) {
  const original = console.log;
  const lines = [];
  console.log = (...args) => lines.push(args.map(String).join(' '));
  try {
    await fn();
  } finally {
    console.log = original;
  }
  return lines;
}

test('store: "amazon" on every request by default, the option overrides it, unknown values fall back', async () => {
  const d = device();
  await d.launch();
  d.client.reportError(new Error('x'));
  await d.client.idle();
  assert.equal(d.bodies.length, 2);
  for (const body of d.bodies) assert.equal(body.store, 'amazon');
  d.stop();

  const play = device();
  await play.launch({ store: 'googleplay' });
  assert.equal(play.last.store, 'googleplay');
  play.stop();

  // Unknown: the default, logged once with debug on, and nothing said without it.
  const logs = await captureLogs(async () => {
    const odd = device();
    await odd.launch({ store: 'amazon-appstore', debug: true });
    assert.equal(odd.last.store, 'amazon');
    odd.stop();
  });
  assert.equal(logs.filter((line) => line.includes('amazon-appstore')).length, 1);
  const warnings = await captureWarnings(async () => {
    const quiet = device();
    await quiet.launch({ store: 42 });
    assert.equal(quiet.last.store, 'amazon');
    quiet.stop();
  });
  assert.deepEqual(warnings, []);

  // On another platform the default follows the protocol.
  const quest = device();
  await quest.launch({ platform: 'quest' });
  assert.equal(quest.last.store, 'meta');
  quest.stop();
});

test('promos, links and promoRev: read from the answer, kept with the settings, there at once on the next start', async () => {
  const d = device({ answer: () => withPromos({ settingsRev: 4, settings: { max_hints: 3 } }) });
  await d.launch();
  const c = d.client;
  assert.deepEqual(c.promos(), PROMOS);
  assert.equal(c.link('rateThisAppURL'), LINKS.rateThisAppURL);
  assert.equal(c.link('missing'), null);
  assert.equal(c.link('toString'), null);
  assert.deepEqual(JSON.parse(d.storage.data.get(SETTINGS_KEY)), {
    rev: 4,
    values: { max_hints: 3 },
    promoRev: '3f9a1c2e',
    promos: PROMOS,
    links: LINKS,
  });

  // Copies: changing them changes nothing in the SDK.
  const copy = c.promos();
  copy[0].images['1'] = 'changed';
  copy.pop();
  assert.deepEqual(c.promos(), PROMOS);

  // The next start, offline: the stored promos are there, and loading them is not a change.
  await d.background();
  d.fetch.answer = () => 'network';
  d.now += HOUR;
  await d.launch();
  assert.deepEqual(d.client.promos(), PROMOS);
  assert.equal(d.client.link('moreURL'), LINKS.moreURL);
  assert.equal(d.client.value('max_hints'), 3);
  assert.equal(d.promosChanges, 1);
  d.stop();
});

test('malformed promos, links and stored data are left out; the rest is kept', async () => {
  const good = promo('Good');
  const bare = { id: 'Bare', url: 'https://example.com/bare', images: { 2: 'https://example.com/bare@2x.png' } };
  const d = device({
    answer: () =>
      ok({
        promoRev: 7,
        promos: [
          good,
          null,
          'text',
          promo('', { id: '' }),
          promo('x'.repeat(101)),
          promo('No address', { url: ' ' }),
          promo('No images', { images: {} }),
          promo('Other scales only', { images: { 3: 'https://example.com/3x.png', 2: 42 } }),
          promo('Good', { url: 'https://example.com/the-same-id-again' }),
          bare,
          promo('Odd numbers', { weight: '5', width: -3, height: 'tall' }),
        ],
        links: { rateThisAppURL: 'https://example.com/rate', empty: '', number: 5, nested: { a: 1 } },
      }),
  });
  await d.launch();
  assert.deepEqual(d.client.promos(), [
    good,
    { ...bare, weight: 1, width: 0, height: 0 },
    { ...promo('Odd numbers'), weight: 1, width: 0, height: 0 },
  ]);
  const stored = JSON.parse(d.storage.data.get(SETTINGS_KEY));
  assert.equal(stored.promoRev, '7', 'a number is kept as text');
  assert.deepEqual(stored.links, { rateThisAppURL: 'https://example.com/rate' });

  // Promos that are not a list and links that are not an object: none.
  d.fetch.answer = () => ok({ promoRev: '8', promos: 'none', links: ['x'] });
  await d.flush();
  assert.deepEqual(d.client.promos(), []);
  assert.equal(d.client.link('rateThisAppURL'), null);
  assert.equal(d.client.pickPromo(), null);
  d.stop();

  // Broken stored data.
  for (const raw of ['{oops', '[]', JSON.stringify({ values: {}, promos: [good, { id: 5 }], links: { moreURL: 'https://example.com/more', bad: 1 } })]) {
    const s = device({ answer: () => 'network' });
    s.storage.data.set(SETTINGS_KEY, raw);
    await s.launch();
    if (raw.startsWith('{"')) {
      assert.deepEqual(s.client.promos(), [good]);
      assert.equal(s.client.link('moreURL'), 'https://example.com/more');
      assert.equal(s.client.link('bad'), null);
    } else {
      assert.deepEqual(s.client.promos(), []);
    }
    s.stop();
  }
});

test('the promos listener hears only a changed promoRev; an answer without promos leaves them', async () => {
  const d = device({ answer: () => withPromos() });
  await d.launch();
  const ids = () => d.client.promos().map((p) => p.id);
  assert.equal(d.promosChanges, 1, 'the first promos');

  await d.flush();
  assert.equal(d.promosChanges, 1, 'the same rev');

  d.fetch.answer = () => ok({ promoRev: 'b7', promos: [promo('New')], links: {} });
  await d.flush();
  assert.equal(d.promosChanges, 2, 'a new rev');
  assert.deepEqual(ids(), ['New']);
  assert.equal(d.client.link('moreURL'), null, 'links replaced too');

  // The same rev with other promos (ChartScout doesn't do this): replaced, but not told.
  d.fetch.answer = () => ok({ promoRev: 'b7', promos: [promo('Other')], links: {} });
  await d.flush();
  assert.equal(d.promosChanges, 2);
  assert.deepEqual(ids(), ['Other']);
  assert.equal(JSON.parse(d.storage.data.get(SETTINGS_KEY)).promos[0].id, 'Other');

  // An answer without promos (as to a request without store): kept, not told.
  d.fetch.answer = () => ok();
  await d.flush();
  assert.equal(d.promosChanges, 2);
  assert.deepEqual(ids(), ['Other']);
  assert.equal(d.settingsChanges, 0, 'promo changes are not settings changes');
  d.stop();
});

test('pickPromo: at random by weight, never a weight of 0 or less, null when there is none', async () => {
  let r = 0;
  const promos = [
    promo('A', { weight: 1 }),
    promo('Zero', { weight: 0 }),
    promo('B', { weight: 3 }),
    promo('Negative', { weight: -2 }),
  ];
  const d = device({ answer: () => ok({ promoRev: '1', promos }), options: { random: () => r } });
  await d.launch();
  const pick = (value) => {
    r = value;
    return d.client.pickPromo().id;
  };
  assert.equal(pick(0), 'A');
  assert.equal(pick(0.2499), 'A');
  assert.equal(pick(0.25), 'B');
  assert.equal(pick(0.9999), 'B');
  assert.equal(pick(7), 'A', 'a random number out of range counts as 0');

  // A copy.
  r = 0;
  const picked = d.client.pickPromo();
  picked.images['1'] = 'changed';
  assert.deepEqual(d.client.pickPromo(), promos[0]);

  d.fetch.answer = () => ok({ promoRev: '2', promos: [promo('Zero', { weight: 0 })] });
  await d.flush();
  assert.equal(d.client.pickPromo(), null);
  d.stop();

  // With Math.random: about one in four.
  const real = device({ answer: () => ok({ promoRev: '1', promos }) });
  await real.launch();
  const counts = {};
  for (let i = 0; i < 4000; i++) {
    const id = real.client.pickPromo().id;
    counts[id] = (counts[id] || 0) + 1;
  }
  assert.deepEqual(Object.keys(counts).sort(), ['A', 'B']);
  assert.ok(Math.abs(counts.A / 4000 - 0.25) < 0.05, JSON.stringify(counts));
  real.stop();
});

test('promoImageUrl: the exact scale, else the next larger, else the largest; default from PixelRatio, else 2', async () => {
  const all = promo('All');
  const d = device();
  await d.launch();
  const url = (p, scale) => d.client.promoImageUrl(p, scale);
  assert.equal(url(all, 1), all.images[1]);
  assert.equal(url(all, 2), all.images[2]);
  assert.equal(url(all, 4), all.images[4]);
  assert.equal(url(all, 0.75), all.images[1]);
  assert.equal(url(all, 1.5), all.images[2]);
  assert.equal(url(all, 3), all.images[4]);
  assert.equal(url(all, 8), all.images[4]);
  assert.equal(url({ ...all, images: { 1: all.images[1], 4: all.images[4] } }, 2), all.images[4]);
  assert.equal(url({ ...all, images: { 1: all.images[1], 2: all.images[2] } }, 3), all.images[2]);
  assert.equal(url({ ...all, images: { 1: all.images[1] } }, 2), all.images[1]);

  // No scale, or no usable one: PixelRatio's, and without PixelRatio 2.
  for (const scale of [undefined, 0, -1, NaN, Infinity, '4']) assert.equal(url(all, scale), all.images[2]);

  for (const p of [null, undefined, 'All', {}, { images: null }, { images: {} }, { images: { 2: 5, 3: 'x' } }]) {
    assert.equal(url(p, 2), null);
  }
  d.stop();

  const tv = device({ options: { pixelRatio: { get: () => 3 } } });
  await tv.launch();
  assert.equal(tv.client.promoImageUrl(all), all.images[4]);
  assert.equal(tv.client.promoImageUrl(all, 1), all.images[1], 'a scale given wins');
  tv.stop();

  const broken = device({ options: { pixelRatio: { get: () => { throw new Error('no screen'); } } } });
  await broken.launch();
  assert.equal(broken.client.promoImageUrl(all), all.images[2]);
  broken.stop();
});

test("promoShown and promoTapped count in today's entry: at most 20 ids, bad ids ignored", async () => {
  const d = device({ answer: () => ({ status: 503, body: {} }) });
  await d.launch();
  // What promoShown(id) and promoTapped(id) call.
  const shown = (id) => d.client.countPromo(id, 'shown');
  const tapped = (id) => d.client.countPromo(id, 'taps');
  shown('A');
  shown('A');
  tapped('A');
  tapped('B');
  const longest = 'y'.repeat(100);
  shown(longest);
  for (const bad of ['', 'x'.repeat(101), 42, undefined, null, {}, '__proto__']) shown(bad);
  for (let i = 0; i < 25; i++) shown('P' + i);
  shown('A'); // an id already counted still counts
  await d.background();

  const promos = d.stored().usage[0].promos;
  assert.equal(Object.keys(promos).length, 20);
  assert.deepEqual(promos.A, { shown: 3, taps: 1 });
  assert.deepEqual(promos.B, { shown: 0, taps: 1 });
  assert.deepEqual(promos[longest], { shown: 1, taps: 0 });
  assert.deepEqual(promos.P16, { shown: 1, taps: 0 });
  assert.equal(promos.P17, undefined, 'past 20 ids, extra ids are dropped');
  assert.equal(Object.prototype.hasOwnProperty.call(promos, '__proto__'), false);

  // Sent as they are once ChartScout answers.
  d.fetch.answer = () => ok();
  d.now += HOUR;
  await d.launch();
  const sent = d.last.usage[0].promos;
  assert.equal(Object.keys(sent).length, 20);
  assert.deepEqual(sent.A, { shown: 3, taps: 1 });
  assert.equal(d.stored().usage.length, 0);
  d.stop();
});

test('promo counts made during a send that fails are merged back, still at most 20 ids', async () => {
  let release;
  const d = device();
  await d.launch();
  for (let i = 0; i < 10; i++) d.client.countPromo('first' + i, 'shown');
  d.fetch.answer = () => new Promise((resolve) => (release = () => resolve({ status: 503, body: {} })));
  const flushing = d.client.flush();
  await new Promise((r) => setTimeout(r, 10));
  d.client.countPromo('first0', 'shown'); // into a new entry: the first one is in flight
  for (let i = 0; i < 15; i++) d.client.countPromo('second' + i, 'taps');
  release();
  await flushing;
  await d.client.idle();

  const usage = d.stored().usage;
  assert.equal(usage.length, 1);
  const promos = usage[0].promos;
  assert.equal(Object.keys(promos).length, 20);
  assert.deepEqual(promos.first0, { shown: 2, taps: 0 });
  assert.deepEqual(promos.second9, { shown: 0, taps: 1 });
  assert.equal(promos.second10, undefined);
  d.stop();
});

test('an entry with only promo counts is sent, from storage too', async () => {
  const d = device();
  await d.launch();
  d.client.countPromo('Kids Puzzles', 'shown');
  await d.flush();
  assert.deepEqual(d.last.usage, [
    {
      day: '2026-12-09',
      version: '1.0.0',
      active: 0,
      week: 0,
      month: 0,
      new: 0,
      sessions: 0,
      seconds: 0,
      promos: { 'Kids Puzzles': { shown: 1, taps: 0 } },
    },
  ]);

  // Tapped as the app goes to the background (the store opens): written at once, and the next
  // start (the next day) sends it.
  await d.stay(6 * MINUTE);
  await d.background();
  d.client.countPromo('Kids Puzzles', 'taps');
  await d.client.idle();
  assert.deepEqual(d.stored().usage[0].promos, { 'Kids Puzzles': { shown: 0, taps: 1 } });
  d.now = T0 + DAY;
  await d.launch();
  assert.deepEqual(d.last.usage[0], {
    day: '2026-12-09',
    version: '1.0.0',
    active: 0,
    week: 0,
    month: 0,
    new: 0,
    sessions: 0,
    seconds: 0,
    promos: { 'Kids Puzzles': { shown: 0, taps: 1 } },
  });
  assert.equal(d.last.usage[1].day, '2026-12-10');
  assert.equal(d.stored().usage.length, 0);
  d.stop();
});
