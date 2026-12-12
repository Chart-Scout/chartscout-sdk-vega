import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HOUR, SETTINGS_KEY, device, ok } from './helpers.js';

test('settings from the answer replace the stored ones, and a change is told once', async () => {
  const d = device({
    answer: () =>
      ok({ settingsRev: 12, settings: { show_holiday_theme: true, max_hints: 3, welcome_text: 'Happy holidays!', theme: { a: 1, b: [2] } } }),
  });
  await d.launch();
  const c = d.client;
  assert.equal(d.settingsChanges, 1);
  assert.equal(c.value('show_holiday_theme'), true);
  assert.equal(c.value('max_hints'), 3);
  assert.deepEqual(JSON.parse(d.storage.data.get(SETTINGS_KEY)), {
    rev: 12,
    values: { show_holiday_theme: true, max_hints: 3, welcome_text: 'Happy holidays!', theme: { a: 1, b: [2] } },
    promoRev: null,
    promos: [],
    links: {},
  });

  // The same settings, keys in another order: no change.
  d.fetch.answer = () =>
    ok({ settingsRev: 12, settings: { theme: { b: [2], a: 1 }, welcome_text: 'Happy holidays!', max_hints: 3, show_holiday_theme: true } });
  await d.flush();
  assert.equal(d.settingsChanges, 1);

  // A key that is no longer in the answer is gone.
  d.fetch.answer = () => ok({ settingsRev: 13, settings: { max_hints: 5 } });
  await d.flush();
  assert.equal(d.settingsChanges, 2);
  assert.equal(c.value('max_hints'), 5);
  assert.equal(c.has('show_holiday_theme'), false);

  // An answer without settings leaves them as they are.
  d.fetch.answer = () => ({ status: 200, body: { ok: true, kidsSafe: true } });
  await d.flush();
  assert.equal(c.value('max_hints'), 5);
  assert.equal(d.settingsChanges, 2);
  d.stop();
});

test('stored settings are readable on the next start while the request is still out', async () => {
  const d = device({ answer: () => ok({ settingsRev: 3, settings: { max_hints: 7 } }) });
  await d.launch();
  await d.background();
  let release;
  d.fetch.answer = () => new Promise((resolve) => (release = () => resolve('network')));
  d.now += HOUR;
  const run = d.launch();
  while (d.fetch.calls.length < 2) await new Promise((r) => setTimeout(r, 1));
  assert.equal(d.client.value('max_hints'), 7);
  assert.equal(d.settingsChanges, 1, 'loading stored settings is not a change');
  release();
  await run;
  assert.equal(d.client.value('max_hints'), 7, 'kept when the request fails');
  d.stop();
});
