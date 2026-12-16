// Fakes for the tests: storage, AppState, fetch and a clock, and a harness that runs the SDK
// through app runs (start, foreground, background, killed).

import { ChartScoutClient, SETTINGS_KEY, STATE_KEY } from '../dist/client.js';

export { STATE_KEY, SETTINGS_KEY };
export const APP_ID = 'csa_k3v9q2m8x4w7r1t6p5z0';
/** Wednesday 2026-12-09, 12:00 UTC. */
export const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);
export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function fakeStorage() {
  const data = new Map();
  return {
    data,
    async getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
  };
}

export function fakeAppState(currentState = 'active') {
  const listeners = new Set();
  return {
    currentState,
    addEventListener(type, listener) {
      if (type === 'change') listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    set(state) {
      this.currentState = state;
      for (const listener of [...listeners]) listener(state);
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

/** A 200 answer from ChartScout. */
export function ok(extra = {}) {
  return { status: 200, body: { ok: true, kidsSafe: true, settingsRev: 1, settings: {}, ...extra } };
}

/**
 * A fetch that records every request and answers with `answer(body, n)` (default: 200). The
 * answer may be { status, body } or 'network' (the request fails) or 'hang' (never answers).
 */
export function fakeFetch(answer = () => ok()) {
  const calls = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, init, body, bytes: Buffer.byteLength(init.body, 'utf8') });
    const reply = await fetch.answer(body, calls.length);
    if (reply === 'network') throw new TypeError('Network request failed');
    if (reply === 'hang') return new Promise(() => {});
    return {
      status: reply.status,
      text: async () => (typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? {})),
    };
  };
  fetch.answer = answer;
  fetch.calls = calls;
  return fetch;
}

/**
 * One device with one app on it. `launch()` starts a run; starting again without
 * `background()` first is a run that was killed in the foreground.
 */
export function device({ t = T0, answer, options = {} } = {}) {
  let now = t;
  const d = {
    storage: fakeStorage(),
    fetch: fakeFetch(answer),
    clock: () => now,
    appState: null,
    client: null,
    settingsChanges: 0,
    promosChanges: 0,
    get now() {
      return now;
    },
    set now(value) {
      now = value;
    },
    async launch({ appVersion = '1.0.0', state = 'active', ...extra } = {}) {
      if (d.client) {
        await d.client.idle();
        d.client.stop();
      }
      d.appState = fakeAppState(state);
      d.client = new ChartScoutClient(
        {
          appId: APP_ID,
          storage: d.storage,
          appState: d.appState,
          appVersion,
          os: '1.1',
          model: 'AFTKRT',
          fetch: d.fetch,
          now: d.clock,
          ...options,
          ...extra,
        },
        () => d.settingsChanges++,
        () => d.promosChanges++,
      );
      await d.client.ready;
      await d.client.idle();
      return d.client;
    },
    /** Stays in the foreground for `ms`, the SDK's timer ticking every minute. */
    async stay(ms) {
      const end = now + ms;
      while (now < end) {
        now = Math.min(end, now + MINUTE);
        d.client.tick();
      }
      await d.client.idle();
    },
    async background() {
      d.appState.set('background');
      await d.client.idle();
    },
    async foreground() {
      d.appState.set('active');
      await d.client.idle();
    },
    async flush() {
      await d.client.flush();
      await d.client.idle();
    },
    stored() {
      const raw = d.storage.data.get(STATE_KEY);
      return raw ? JSON.parse(raw) : null;
    },
    get bodies() {
      return d.fetch.calls.map((c) => c.body);
    },
    get last() {
      const calls = d.fetch.calls;
      return calls.length ? calls[calls.length - 1].body : null;
    },
    /** Every usage entry sent so far. */
    sentUsage() {
      return d.bodies.flatMap((b) => b.usage || []);
    },
    /** Every piece of a session sent so far. */
    sentSessions() {
      return d.bodies.flatMap((b) => b.sessions || []);
    },
    sentCrashes() {
      return d.bodies.flatMap((b) => b.crashes || []);
    },
    /** Sums of what was sent for one day. */
    totals(day) {
      const out = { active: 0, week: 0, month: 0, new: 0, sessions: 0, seconds: 0, events: {} };
      for (const e of d.sentUsage().filter((u) => u.day === day)) {
        for (const k of ['active', 'week', 'month', 'new', 'sessions', 'seconds']) out[k] += e[k];
        for (const [name, n] of Object.entries(e.events || {})) out.events[name] = (out.events[name] || 0) + n;
      }
      return out;
    },
    stop() {
      if (d.client) d.client.stop();
    },
  };
  return d;
}

/** Runs `fn` with console.warn captured; returns the warnings. */
export async function captureWarnings(fn) {
  const original = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    await fn();
  } finally {
    console.warn = original;
  }
  return warnings;
}
