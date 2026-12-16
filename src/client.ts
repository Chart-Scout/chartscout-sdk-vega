/*
 * The SDK's core: counts, crash queue, remote settings, cross-promotion and sending, as
 * docs/sdk-protocol.md in ChartScout describes (protocol version 1). index.ts wraps one of these
 * in the public calls.
 */

import { installHooks } from './hooks.js';
import {
  DEFAULT_SCALE,
  addPromoCount,
  copyPromo,
  imageUrlFor,
  isPromoId,
  isScale,
  pickByWeight,
  readLinks,
  readPromoCounts,
  readPromoRev,
  readPromos,
  type PromoCounts,
} from './promos.js';
import {
  MAX_SESSIONS,
  addSessionEvent,
  addSessionSeconds,
  hasNews,
  isSessionId,
  newSession,
  pieceDone,
  readSession,
  sessionPiece,
  type Session,
  type SessionPiece,
} from './sessions.js';
import type {
  AppStateAdapter,
  DeviceType,
  FetchLike,
  InitOptions,
  PixelRatioAdapter,
  Promo,
  StorageAdapter,
  Store,
} from './types.js';
import {
  clip,
  dayOf,
  daysBetween,
  describeError,
  globalScope,
  hasOwn,
  isDay,
  isDevBuild,
  isoSeconds,
  isPlainObject,
  monthOf,
  nextDayStart,
  stableStringify,
  unref,
  utf8Length,
  weekOf,
  wholeNumber,
  type ErrorInfo,
} from './util.js';
import { SDK_VERSION } from './version.js';

export const STATE_KEY = '@chartscout/state';
export const SETTINGS_KEY = '@chartscout/settings';
/**
 * Development builds keep their own keys, so a test run on a device never uses up the real app's
 * "new install" or "active today", nor leaves counts for its next real run to send.
 */
export const DEV_STATE_KEY = '@chartscout/dev/state';
export const DEV_SETTINGS_KEY = '@chartscout/dev/settings';

const DEFAULT_BASE_URL = 'https://chartscout.com';
const SEND_PATH = '/sdk/v1/send';

const MINUTE = 60 * 1000;
/** Away this long or more, coming back starts a new session. */
const SESSION_GAP_MS = 30 * MINUTE;
/** Going to the background sends only if the last send was this long ago (or a crash waits). */
const BACKGROUND_SEND_GAP_MS = 5 * MINUTE;
/** After 429, 5xx or no network, wait this long before trying again. */
const RETRY_GAP_MS = MINUTE;
const TIMEOUT_MS = 15 * 1000;
/** The same type and stack within this time is counted once. */
const DEDUPE_MS = 10 * 1000;
/** While in the foreground, fold the seconds in and save this often. */
const TICK_MS = MINUTE;
/**
 * No tick for this long while in the foreground means the device was asleep (a Fire TV turned
 * off with the app open): that time is not counted as foreground time.
 */
const ASLEEP_GAP_MS = 5 * MINUTE;

const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_USAGE_PER_REQUEST = 31;
const MAX_CRASHES_PER_REQUEST = 10;
const MAX_USAGE_DAYS = 31;
const MAX_CRASHES_WAITING = 20;
const MAX_EVENT_NAMES = 50;
const TRAIL_LENGTH = 20;
const MAX_SECONDS = 86400;
const MAX_PENDING = 1000;
const MAX_SEND_ROUNDS = 8;

const APP_ID = /^csa_[a-z0-9]{20}$/;
const EVENT_NAME = /^[A-Za-z0-9_.:-]{1,40}$/;
const PLATFORMS = ['ios', 'android', 'quest', 'vega', 'windows', 'mac', 'linux', 'webgl', 'other'];
const STORES = ['appstore', 'googleplay', 'amazon', 'samsung', 'meta', 'steam', 'other'];
/** Where a build is sold when the app doesn't say: by platform, else `other`. */
const STORE_BY_PLATFORM: Record<string, Store> = {
  vega: 'amazon',
  ios: 'appstore',
  mac: 'appstore',
  android: 'googleplay',
  quest: 'meta',
};
const DEVICE_TYPES = ['phone', 'tablet', 'headset', 'tv', 'computer', 'other'];
/** The kind of device when the app doesn't say: by platform where that settles it, else `other`. */
const DEVICE_TYPE_BY_PLATFORM: Record<string, DeviceType> = {
  vega: 'tv',
  quest: 'headset',
  windows: 'computer',
  mac: 'computer',
  linux: 'computer',
};

type Flag = 0 | 1;
type CrashKind = 'exception' | 'exit' | 'error';

interface UsageEntry {
  day: string;
  version: string;
  active: Flag;
  week: Flag;
  month: Flag;
  new: Flag;
  age?: number;
  sessions: number;
  seconds: number;
  events?: Record<string, number>;
  /** Cross-promotion: promo id to how often it was shown and tapped. */
  promos?: PromoCounts;
}

interface Crash {
  at: string;
  version: string;
  kind: CrashKind;
  fatal: boolean;
  type: string;
  message: string;
  stack: string;
  /** The session it happened in (kept only while not kids-safe). */
  session?: string;
  trail?: string[];
}

/** The "in the foreground" mark: the running version and when it was last seen in the foreground. */
interface Mark {
  v: string;
  t: number;
  fatal?: boolean;
}

/** Everything kept between runs except the settings (one storage key). */
interface State {
  /** The UTC day this install first ran. */
  first: string | null;
  /** Whether an entry with `new: 1` was made. */
  newSent: boolean;
  /** The day, ISO week (its Monday) and month of the last entry made, for the 1/0 flags. */
  lastDay: string | null;
  lastWeek: string | null;
  lastMonth: string | null;
  /** From ChartScout's last answer; null until it has answered (acts as true). */
  kidsSafe: boolean | null;
  mark: Mark | null;
  /** The last event names tracked this run (kept only while not kids-safe). */
  trail: string[];
  usage: UsageEntry[];
  /** Sessions with something left to send, oldest first; the running one is the last, and stays. */
  sessions: Session[];
  crashes: Crash[];
  /** When the last send failed (429, 5xx, no network), for the once-a-minute rule. */
  failAt: number | null;
}

/** The remote settings and the cross-promotion, from ChartScout's last answers (one storage key). */
interface StoredSettings {
  rev: number | null;
  values: Record<string, unknown>;
  promoRev: string | null;
  promos: Promo[];
  links: Record<string, string>;
}

function emptySettings(): StoredSettings {
  return { rev: null, values: {}, promoRev: null, promos: [], links: {} };
}

type Outcome = 'sent' | 'dropped' | 'smaller' | 'failed' | 'stop';

function emptyState(): State {
  return {
    first: null,
    newSent: false,
    lastDay: null,
    lastWeek: null,
    lastMonth: null,
    kidsSafe: null,
    mark: null,
    trail: [],
    usage: [],
    sessions: [],
    crashes: [],
    failAt: null,
  };
}

function flag(v: unknown): Flag {
  return v === 1 || v === true ? 1 : 0;
}

function isEventName(name: unknown): name is string {
  return typeof name === 'string' && EVENT_NAME.test(name) && name !== '__proto__';
}

/**
 * Counts `n` of an event, keeping at most 50 names: past that they count under `other` (which
 * ChartScout doesn't count against the 50).
 */
function addEvent(events: Record<string, number>, name: string, n: number): void {
  if (hasOwn(events, name)) {
    events[name] += n;
    return;
  }
  const names = Object.keys(events).length - (hasOwn(events, 'other') ? 1 : 0);
  if (names < MAX_EVENT_NAMES) {
    events[name] = n;
  } else {
    events.other = (hasOwn(events, 'other') ? events.other : 0) + n;
  }
}

/** Folds entry `b` into entry `a` (same day and version). */
function mergeUsage(a: UsageEntry, b: UsageEntry): void {
  if (b.active && !a.active) {
    a.active = 1;
    if (b.age !== undefined) a.age = b.age;
  }
  a.week = (a.week | b.week) as Flag;
  a.month = (a.month | b.month) as Flag;
  a.new = (a.new | b.new) as Flag;
  a.sessions += b.sessions;
  a.seconds = Math.min(MAX_SECONDS, a.seconds + b.seconds);
  if (b.events) {
    if (!a.events) a.events = {};
    for (const name of Object.keys(b.events)) addEvent(a.events, name, b.events[name]);
  }
  if (b.promos) {
    if (!a.promos) a.promos = {};
    for (const id of Object.keys(b.promos)) addPromoCount(a.promos, id, b.promos[id].shown, b.promos[id].taps);
  }
}

/** One entry per day and version, oldest day first, at most 31 days (the oldest go). */
function normalizeUsage(list: UsageEntry[]): UsageEntry[] {
  const out: UsageEntry[] = [];
  const byKey = new Map<string, UsageEntry>();
  for (const entry of list) {
    const key = entry.day + '\n' + entry.version;
    const into = byKey.get(key);
    if (into) mergeUsage(into, entry);
    else {
      byKey.set(key, entry);
      out.push(entry);
    }
  }
  out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return trimDays(out);
}

function trimDays(list: UsageEntry[]): UsageEntry[] {
  const days: string[] = [];
  for (const entry of list) if (days.indexOf(entry.day) < 0) days.push(entry.day);
  if (days.length <= MAX_USAGE_DAYS) return list;
  days.sort();
  const oldestKept = days[days.length - MAX_USAGE_DAYS];
  return list.filter((entry) => entry.day >= oldestKept);
}

function readUsage(v: unknown): UsageEntry | null {
  if (!isPlainObject(v) || !isDay(v.day) || typeof v.version !== 'string') return null;
  const entry: UsageEntry = {
    day: v.day,
    version: v.version,
    active: flag(v.active),
    week: flag(v.week),
    month: flag(v.month),
    new: flag(v.new),
    sessions: wholeNumber(v.sessions),
    seconds: Math.min(MAX_SECONDS, wholeNumber(v.seconds)),
  };
  if (entry.active) entry.age = wholeNumber(v.age);
  if (isPlainObject(v.events)) {
    const events: Record<string, number> = {};
    for (const name of Object.keys(v.events)) {
      const count = wholeNumber(v.events[name]);
      if (isEventName(name) && count > 0) addEvent(events, name, count);
    }
    if (Object.keys(events).length > 0) entry.events = events;
  }
  const promos = readPromoCounts(v.promos);
  if (promos) entry.promos = promos;
  return entry;
}

function readCrash(v: unknown): Crash | null {
  if (!isPlainObject(v)) return null;
  const { at, version, kind, type, message, stack } = v;
  if (typeof at !== 'string' || typeof version !== 'string' || typeof type !== 'string') return null;
  if (kind !== 'exception' && kind !== 'exit' && kind !== 'error') return null;
  const crash: Crash = {
    at,
    version,
    kind,
    fatal: v.fatal === true,
    type,
    message: typeof message === 'string' ? message : '',
    stack: typeof stack === 'string' ? stack : '',
  };
  if (isSessionId(v.session)) crash.session = v.session;
  if (Array.isArray(v.trail)) crash.trail = v.trail.filter(isEventName).slice(-TRAIL_LENGTH);
  return crash;
}

function readState(raw: string | null): State {
  const state = emptyState();
  if (!raw) return state;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return state;
  }
  if (!isPlainObject(o)) return state;
  state.first = isDay(o.first) ? o.first : null;
  state.newSent = o.newSent === true;
  state.lastDay = isDay(o.lastDay) ? o.lastDay : null;
  state.lastWeek = isDay(o.lastWeek) ? o.lastWeek : null;
  state.lastMonth = typeof o.lastMonth === 'string' ? o.lastMonth : null;
  state.kidsSafe = typeof o.kidsSafe === 'boolean' ? o.kidsSafe : null;
  const mark = o.mark;
  if (isPlainObject(mark) && typeof mark.v === 'string' && typeof mark.t === 'number' && isFinite(mark.t)) {
    state.mark = { v: mark.v, t: mark.t };
    if (mark.fatal === true) state.mark.fatal = true;
  }
  if (Array.isArray(o.trail)) state.trail = o.trail.filter(isEventName).slice(-TRAIL_LENGTH);
  if (Array.isArray(o.usage)) {
    // Entries of a send that never got its answer are merged back with later ones here.
    state.usage = normalizeUsage(o.usage.map(readUsage).filter((e): e is UsageEntry => e !== null));
  }
  // None in the state of SDKs before 1.2.0.
  if (Array.isArray(o.sessions)) {
    state.sessions = o.sessions
      .map((v) => readSession(v, isEventName))
      .filter((s): s is Session => s !== null)
      .slice(-MAX_SESSIONS);
  }
  if (Array.isArray(o.crashes)) {
    state.crashes = o.crashes
      .map(readCrash)
      .filter((c): c is Crash => c !== null)
      .slice(-MAX_CRASHES_WAITING);
  }
  state.failAt = typeof o.failAt === 'number' && isFinite(o.failAt) ? o.failAt : null;
  return state;
}

function readSettings(raw: string | null): StoredSettings {
  const settings = emptySettings();
  if (!raw) return settings;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return settings; // start without stored settings
  }
  if (!isPlainObject(o)) return settings;
  if (isPlainObject(o.values)) {
    settings.rev = typeof o.rev === 'number' ? o.rev : null;
    settings.values = o.values;
  }
  settings.promoRev = readPromoRev(o.promoRev);
  settings.promos = readPromos(o.promos);
  settings.links = readLinks(o.links);
  return settings;
}

function isForegroundState(state: unknown): boolean {
  return state === 'active' || state === 'unknown' || state === null || state === undefined;
}

function cleanText(v: unknown, max: number): string | undefined {
  if (v === undefined || v === null) return undefined;
  const text = String(v).trim();
  return text ? clip(text, max) : undefined;
}

function memoryStorage(): StorageAdapter {
  const data: Record<string, string> = {};
  return {
    getItem: (key) => (hasOwn(data, key) ? data[key] : null),
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

/** One running SDK. The app uses the calls in index.ts, which hold one of these. */
export class ChartScoutClient {
  /** Settles once stored state and settings are loaded (never rejects; doesn't wait for the network). */
  readonly ready: Promise<void>;

  private readonly appId: string;
  private readonly appIdOk: boolean;
  private readonly version: string;
  private readonly platform: string;
  /** The kind of device: sent on every request, kids-safe or not. */
  private readonly deviceType: DeviceType;
  private readonly os: string | undefined;
  private readonly model: string | undefined;
  /** Where this build is sold: sent on every request, for the store's cross-promotion. */
  private readonly store: Store;
  private readonly pixelRatio: PixelRatioAdapter | undefined;
  private readonly url: string;
  private readonly debug: boolean;
  private readonly storage: StorageAdapter;
  private readonly fetchOption: FetchLike | undefined;
  /** A development build: every request says `"dev": true`. */
  private readonly dev: boolean;
  private readonly stateKey: string;
  private readonly settingsKey: string;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly settingsChanged: () => void;
  private readonly promosChanged: () => void;

  private state: State = emptyState();
  private settings: StoredSettings = emptySettings();
  private loaded = false;
  private stopped = false;
  /** Storage could not be read: run without writing, so what is stored isn't overwritten. */
  private readOnly = false;
  private pending: Array<() => void> = [];
  private writes: Promise<void> = Promise.resolve();

  private foreground = false;
  private fgSince: number | null = null;
  private bgSince: number | null = null;
  private lastAlive = 0;
  private timer: unknown = null;
  private fatalThisRun = false;
  private recent = new Map<string, number>();
  /** The running session (the last of `state.sessions`); null until the app was in the foreground. */
  private session: Session | null = null;

  private sending: Promise<void> | null = null;
  private sendAgain = false;
  private inflight = new Set<object>();
  private leftover = 0;
  private lastSendAt: number | null = null;
  private maxItems = Infinity;
  /** At most this many session events per request: lowered by a 413, like `maxItems`. */
  private maxEvents = Infinity;
  /** 404: the ChartScout ID isn't known; try again on the next start. */
  private disabled = false;
  private warned400 = false;
  private warned404 = false;

  private unhook: () => void = () => undefined;
  private subscription: { remove(): void } | null = null;
  /** Without AppState every run would look like it ended in the foreground: no exit mark then. */
  private watchesAppState = false;

  constructor(options: InitOptions, onSettingsChanged?: () => void, onPromosChanged?: () => void) {
    const o: Partial<InitOptions> = isPlainObject(options) ? options : {};
    this.debug = o.debug === true;
    this.now = typeof o.now === 'function' ? o.now : () => Date.now();
    this.random = typeof o.random === 'function' ? o.random : () => Math.random();
    this.settingsChanged = typeof onSettingsChanged === 'function' ? onSettingsChanged : () => undefined;
    this.promosChanged = typeof onPromosChanged === 'function' ? onPromosChanged : () => undefined;

    this.appId = typeof o.appId === 'string' ? o.appId.trim() : '';
    this.appIdOk = APP_ID.test(this.appId);
    if (!this.appIdOk) {
      this.warn(
        `"${this.appId}" is not a ChartScout ID (csa_ and 20 lowercase letters and digits, ` +
          'from the Usage & crashes page). Nothing will be sent.',
      );
    }

    const version = cleanText(o.appVersion, 32);
    if (!version) this.warn('appVersion is missing; sending "unknown".');
    this.version = version || 'unknown';

    const platform = typeof o.platform === 'string' ? o.platform : 'vega';
    if (PLATFORMS.indexOf(platform) < 0) this.warn(`"${platform}" is not a known platform; sending "other".`);
    this.platform = PLATFORMS.indexOf(platform) >= 0 ? platform : 'other';
    const defaultType = DEVICE_TYPE_BY_PLATFORM[this.platform] || 'other';
    if (o.deviceType !== undefined && DEVICE_TYPES.indexOf(o.deviceType as string) < 0) {
      this.log(`deviceType ${JSON.stringify(o.deviceType)} is not one ChartScout knows; sending "${defaultType}"`);
    }
    this.deviceType = DEVICE_TYPES.indexOf(o.deviceType as string) >= 0 ? (o.deviceType as DeviceType) : defaultType;
    this.os = cleanText(o.os, 32);
    this.model = cleanText(o.model, 64);
    const defaultStore = STORE_BY_PLATFORM[this.platform] || 'other';
    if (o.store !== undefined && STORES.indexOf(o.store as string) < 0) {
      this.log(`store ${JSON.stringify(o.store)} is not one ChartScout knows; sending "${defaultStore}"`);
    }
    this.store = STORES.indexOf(o.store as string) >= 0 ? (o.store as Store) : defaultStore;
    const ratio = o.pixelRatio;
    this.pixelRatio = ratio && typeof ratio.get === 'function' ? ratio : undefined;
    this.dev = typeof o.dev === 'boolean' ? o.dev : isDevBuild();
    this.stateKey = this.dev ? DEV_STATE_KEY : STATE_KEY;
    this.settingsKey = this.dev ? DEV_SETTINGS_KEY : SETTINGS_KEY;
    if (this.dev) this.log('development build: ChartScout keeps none of its usage or crashes');

    const base = typeof o.baseUrl === 'string' && o.baseUrl.trim() ? o.baseUrl.trim() : DEFAULT_BASE_URL;
    this.url = base.replace(/\/+$/, '') + SEND_PATH;

    const storage = o.storage;
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
      this.storage = storage;
    } else {
      this.warn('no storage was given: nothing is kept between runs.');
      this.storage = memoryStorage();
    }
    this.fetchOption = typeof o.fetch === 'function' ? o.fetch : undefined;

    const startedAt = this.now();
    let foregroundAtStart = true;
    const appState: AppStateAdapter | undefined = o.appState;
    try {
      if (appState) foregroundAtStart = isForegroundState(appState.currentState);
    } catch {
      foregroundAtStart = true;
    }

    // Hook errors and listen to AppState at once, before storage is read: what happens
    // meanwhile waits in `pending`.
    try {
      this.unhook = installHooks({
        onError: (error, fatal) => this.onUnhandledError(error, fatal),
        onRejection: (reason) => this.onUnhandledRejection(reason),
        log: (message, detail) => this.log(message, detail),
      });
    } catch (e) {
      this.log('could not hook unhandled errors', e);
    }
    try {
      if (appState && typeof appState.addEventListener === 'function') {
        const sub = appState.addEventListener('change', (next) => this.onAppStateChange(next));
        if (sub && typeof sub.remove === 'function') this.subscription = sub;
        this.watchesAppState = true;
      }
    } catch (e) {
      this.log('could not listen to AppState', e);
    }
    if (!this.watchesAppState) {
      this.warn('no usable appState: the app counts as always in the foreground, and exits are not reported.');
    }

    this.ready = this.load()
      .then(() => this.start(startedAt, foregroundAtStart))
      .catch((e) => this.log('could not start', e));
  }

  // ---- the app's calls -------------------------------------------------------------------

  track(name: string): void {
    if (!isEventName(name)) {
      this.log(`track(${JSON.stringify(name)}) ignored: a name is 1 to 40 of A-Z a-z 0-9 _ . : -`);
      return;
    }
    const t = this.now();
    this.whenLoaded(() => {
      const entry = this.entry(t);
      if (!entry.events) entry.events = {};
      addEvent(entry.events, name, 1);
      if (this.session) addSessionEvent(this.session, name, t);
      if (this.state.kidsSafe === false) {
        this.state.trail.push(name);
        if (this.state.trail.length > TRAIL_LENGTH) this.state.trail.shift();
      }
      // In the foreground the tick saves; in the background nothing else would.
      if (!this.foreground) this.save();
    });
  }

  /** A handled error, sent as kind `error`. `callSite` is the stack to use when the error has none. */
  reportError(error: unknown, fatal = false, callSite = ''): void {
    const t = this.now();
    const info = describeError(error);
    if (!info.stack) info.stack = callSite;
    this.whenLoaded(() => {
      this.recordCrash('error', fatal === true, info, t);
    });
  }

  /** The stored value of a remote setting, or undefined when there is none. */
  value(key: string): unknown {
    const values = this.settings.values;
    return typeof key === 'string' && hasOwn(values, key) ? values[key] : undefined;
  }

  has(key: string): boolean {
    return typeof key === 'string' && hasOwn(this.settings.values, key);
  }

  /** The app's promos for its store, from the last answer (copies). */
  promos(): Promo[] {
    return this.settings.promos.map(copyPromo);
  }

  /** One promo at random by weight (a copy), or null when there is none to pick. */
  pickPromo(): Promo | null {
    const promo = pickByWeight(this.settings.promos, this.random);
    return promo ? copyPromo(promo) : null;
  }

  /** A promo's image address for `scale` (default: PixelRatio's, else 2): the nearest there is. */
  promoImageUrl(promo: unknown, scale?: number): string | null {
    return imageUrlFor(promo, isScale(scale) ? scale : this.scale());
  }

  /** One of the app's links for its store, or null. */
  link(name: string): string | null {
    const links = this.settings.links;
    return typeof name === 'string' && hasOwn(links, name) ? links[name] : null;
  }

  /** Counts a promo put on screen (`shown`) or its link opened (`taps`), in today's entry. */
  countPromo(id: string, what: 'shown' | 'taps'): void {
    if (!isPromoId(id)) {
      this.log(`promo id ${JSON.stringify(id)} ignored: an id is 1 to 100 characters`);
      return;
    }
    const t = this.now();
    this.whenLoaded(() => {
      const entry = this.entry(t);
      if (!entry.promos) entry.promos = {};
      if (!addPromoCount(entry.promos, id, what === 'shown' ? 1 : 0, what === 'taps' ? 1 : 0)) {
        this.log(`promo "${id}" not counted: 20 promo ids already counted today`);
      }
      // In the foreground the tick saves; in the background nothing else would.
      if (!this.foreground) this.save();
    });
  }

  private scale(): number {
    try {
      const ratio = this.pixelRatio ? this.pixelRatio.get() : undefined;
      return isScale(ratio) ? ratio : DEFAULT_SCALE;
    } catch {
      return DEFAULT_SCALE;
    }
  }

  /** Sends what is waiting now. Settles when done; never rejects. */
  flush(): Promise<void> {
    return this.ready
      .then(() => {
        if (this.stopped) return undefined;
        this.accrue(this.now());
        return this.save().then(() => this.send());
      })
      .catch((e) => this.log('flush failed', e));
  }

  // ---- for tests ---------------------------------------------------------------------------

  /** @internal Settles when no send or storage write is under way. */
  async idle(): Promise<void> {
    await this.ready;
    for (let i = 0; i < 50; i++) {
      const writes = this.writes;
      const sending = this.sending;
      await writes;
      if (sending) await sending;
      await new Promise<void>((resolve) => globalScope.setTimeout(resolve, 0));
      if (writes === this.writes && sending === this.sending && !this.sending) return;
    }
  }

  /** @internal What the foreground timer does: fold the seconds in and save. */
  tick(): void {
    if (!this.loaded || this.stopped || !this.foreground) return;
    const woke = this.accrue(this.now());
    this.save();
    if (woke) this.send();
  }

  /** @internal Unhooks everything and stops writing (a test's way to end a run). */
  stop(): void {
    this.stopped = true;
    this.stopTick();
    try {
      this.unhook();
    } catch {
      // best-effort
    }
    try {
      if (this.subscription) this.subscription.remove();
    } catch {
      // best-effort
    }
  }

  // ---- start, foreground, background ---------------------------------------------------------

  private async load(): Promise<void> {
    const [rawState, rawSettings] = await Promise.all([this.read(this.stateKey), this.read(this.settingsKey)]);
    this.state = readState(rawState);
    this.settings = readSettings(rawSettings);
  }

  private read(key: string): Promise<string | null> {
    return new Promise<unknown>((resolve) => resolve(this.storage.getItem(key))).then(
      (value) => (typeof value === 'string' ? value : null),
      (e) => {
        this.readOnly = true;
        this.log(`could not read ${key}; nothing will be written this run`, e);
        return null;
      },
    );
  }

  private start(startedAt: number, foregroundAtStart: boolean): Promise<void> {
    const state = this.state;
    // The last run ended in the foreground without the SDK seeing it go: a native crash, the OS
    // killing it, or a force-quit.
    if (state.mark && !state.mark.fatal) {
      const exit: Crash = {
        at: isoSeconds(state.mark.t),
        version: state.mark.v,
        kind: 'exit',
        fatal: true,
        type: 'AppExit',
        message: 'The app ended while in the foreground.',
        stack: '',
      };
      if (state.kidsSafe === false) {
        // The session that was running is the last one stored.
        if (state.sessions.length > 0) exit.session = state.sessions[state.sessions.length - 1].id;
        if (state.trail.length > 0) exit.trail = state.trail.slice();
      }
      this.queueCrash(exit);
      this.log(`the last run (${state.mark.v}) ended in the foreground: exit queued`);
    }
    state.mark = null;
    state.trail = [];
    this.trimSessions();
    if (!state.first) state.first = dayOf(startedAt);

    this.loaded = true;
    if (foregroundAtStart) this.enterForeground(startedAt);
    const pending = this.pending;
    this.pending = [];
    for (const fn of pending) this.guard(fn);

    this.log(`started: app ${this.version}, ${state.usage.length} days, ${state.sessions.length} sessions and ${state.crashes.length} crashes waiting`);
    const saved = this.save();
    this.send();
    return saved;
  }

  private onAppStateChange(next: string): void {
    try {
      const t = this.now();
      this.whenLoaded(() => {
        if (isForegroundState(next)) {
          if (this.foreground) return;
          const fresh = this.enterForeground(t);
          this.save();
          // A new session is sent when it begins, like an app start.
          if (fresh) this.send();
        } else {
          this.leaveForeground(t);
        }
      });
    } catch (e) {
      this.log('AppState change failed', e);
    }
  }

  /** Returns whether a new session started. */
  private enterForeground(t: number): boolean {
    if (this.foreground) return false;
    const away = this.bgSince === null ? Infinity : t - this.bgSince;
    this.foreground = true;
    this.fgSince = t;
    this.lastAlive = t;
    const fresh = away >= SESSION_GAP_MS;
    if (fresh) this.startSession(t);
    if (this.watchesAppState) {
      this.state.mark = { v: this.version, t };
      if (this.fatalThisRun) this.state.mark.fatal = true;
    }
    this.startTick();
    return fresh;
  }

  /** Counts a session and starts its record, waiting to be sent. The one before is over. */
  private startSession(t: number): void {
    this.entry(t).sessions += 1;
    this.session = newSession(t, this.version, this.os);
    this.state.sessions.push(this.session);
    this.trimSessions();
  }

  /** Forgets sessions that are over with nothing left to send, and the oldest past 20. */
  private trimSessions(): void {
    this.state.sessions = this.state.sessions.filter((s) => s === this.session || hasNews(s)).slice(-MAX_SESSIONS);
  }

  private leaveForeground(t: number): void {
    if (!this.foreground) return;
    const woke = this.accrue(t);
    this.foreground = false;
    this.fgSince = null;
    this.bgSince = t;
    this.state.mark = null;
    this.stopTick();
    this.save();
    const crashWaiting = this.state.crashes.some((c) => !this.inflight.has(c));
    const waiting =
      crashWaiting || this.state.usage.some((e) => !this.inflight.has(e)) || this.state.sessions.some(hasNews);
    const due =
      crashWaiting || woke || this.lastSendAt === null || t - this.lastSendAt >= BACKGROUND_SEND_GAP_MS;
    if (waiting && due) this.send();
  }

  private startTick(): void {
    if (this.timer !== null || typeof globalScope.setInterval !== 'function') return;
    this.timer = globalScope.setInterval(() => this.guard(() => this.tick()), TICK_MS);
    unref(this.timer);
  }

  private stopTick(): void {
    if (this.timer === null) return;
    try {
      globalScope.clearInterval(this.timer);
    } catch {
      // nothing to do
    }
    this.timer = null;
  }

  /**
   * Adds the foreground time up to `t` to the day (or days) it fell on, and to the session.
   * Returns whether the device woke from a sleep long enough for a new session to start.
   */
  private accrue(t: number): boolean {
    if (!this.foreground || this.fgSince === null) return false;
    let woke = false;
    const from = this.fgSince;
    if (t >= from) {
      // Only the foreground timer can tell sleep apart; without one, count it all.
      const asleep = this.timer !== null && t - this.lastAlive > ASLEEP_GAP_MS;
      // Asleep: count up to when the SDK last ran, plus at most one tick.
      const until = asleep ? Math.min(t, Math.max(from, this.lastAlive + TICK_MS)) : t;
      let start = from;
      while (start < until) {
        const end = Math.min(nextDayStart(start), until);
        const seconds = Math.round((end - start) / 1000);
        if (seconds > 0) {
          const entry = this.entry(start);
          entry.seconds = Math.min(MAX_SECONDS, entry.seconds + seconds);
          if (this.session) addSessionSeconds(this.session, seconds);
        }
        start = end;
      }
      // Waking after 30 minutes or more is like coming back from the background.
      woke = asleep && t - this.lastAlive >= SESSION_GAP_MS;
      if (woke) this.startSession(t);
    }
    this.fgSince = t;
    this.lastAlive = t;
    if (this.state.mark) this.state.mark.t = t;
    return woke;
  }

  /** The waiting usage entry for the day of `t` and this app version, made if needed. */
  private entry(t: number): UsageEntry {
    const day = dayOf(t);
    const state = this.state;
    for (const e of state.usage) {
      if (e.day === day && e.version === this.version && !this.inflight.has(e)) return e;
    }
    const week = weekOf(t);
    const month = monthOf(t);
    const entry: UsageEntry = {
      day,
      version: this.version,
      active: state.lastDay !== day ? 1 : 0,
      week: state.lastWeek !== week ? 1 : 0,
      month: state.lastMonth !== month ? 1 : 0,
      new: state.newSent ? 0 : 1,
      sessions: 0,
      seconds: 0,
    };
    if (entry.active) entry.age = Math.max(0, daysBetween(state.first || day, day));
    state.lastDay = day;
    state.lastWeek = week;
    state.lastMonth = month;
    state.newSent = true;
    let at = state.usage.length;
    while (at > 0 && state.usage[at - 1].day > day) at--;
    state.usage.splice(at, 0, entry);
    state.usage = trimDays(state.usage);
    return entry;
  }

  // ---- crashes ---------------------------------------------------------------------------

  private onUnhandledError(error: unknown, fatal: boolean): Promise<void> {
    const t = this.now();
    const info = describeError(error);
    return new Promise<void>((resolve) => {
      this.whenLoaded(() => {
        this.recordCrash('exception', fatal, info, t).then(resolve, resolve);
      });
    });
  }

  private onUnhandledRejection(reason: unknown): void {
    const t = this.now();
    const info = describeError(reason);
    if (reason === null || typeof reason !== 'object') info.type = 'UnhandledRejection';
    this.whenLoaded(() => {
      this.recordCrash('exception', false, info, t);
    });
  }

  /** Writes a crash to storage, then sends. Settles once it is in storage. */
  private recordCrash(kind: CrashKind, fatal: boolean, info: ErrorInfo, t: number): Promise<void> {
    if (fatal) {
      this.fatalThisRun = true;
      if (this.state.mark) this.state.mark.fatal = true;
    }
    const type = clip(info.type || 'Error', 120);
    const stack = clip(info.stack, 8000);
    const key = type + '\n' + stack;
    this.recent.forEach((at, k) => {
      if (t - at >= DEDUPE_MS || t < at) this.recent.delete(k);
    });
    if (this.recent.has(key)) {
      this.log(`${type} again within 10 seconds: counted once`);
      return fatal ? this.save() : Promise.resolve();
    }
    this.recent.set(key, t);

    const crash: Crash = {
      at: isoSeconds(t),
      version: this.version,
      kind,
      fatal,
      type,
      message: clip(info.message, 500),
      stack,
    };
    // Sleep before the crash may have started a new session: that is the one it happened in.
    this.accrue(this.now());
    if (this.state.kidsSafe === false) {
      if (this.session) crash.session = this.session.id;
      if (this.state.trail.length > 0) crash.trail = this.state.trail.slice();
    }
    this.queueCrash(crash);
    this.log(`${kind}${fatal ? ' (fatal)' : ''}: ${type}: ${crash.message}`);
    const saved = this.save();
    saved.then(() => this.send());
    return saved;
  }

  private queueCrash(crash: Crash): void {
    this.state.crashes.push(crash);
    while (this.state.crashes.length > MAX_CRASHES_WAITING) this.state.crashes.shift();
  }

  // ---- sending -----------------------------------------------------------------------------

  private canSend(t: number): boolean {
    if (!this.loaded || this.stopped || this.disabled || !this.appIdOk) return false;
    const failAt = this.state.failAt;
    return failAt === null || t < failAt || t - failAt >= RETRY_GAP_MS;
  }

  /** Sends what is waiting (if allowed now). Settles when done; never rejects. */
  private send(): Promise<void> {
    if (this.sending) {
      this.sendAgain = true;
      return this.sending;
    }
    if (!this.canSend(this.now())) return Promise.resolve();
    const run = this.sendRounds()
      .catch((e) => this.log('send failed', e))
      .then(() => {
        this.sending = null;
      });
    this.sending = run;
    return run;
  }

  private async sendRounds(): Promise<void> {
    // Once, not every round: each second that passed would be something new to send again.
    this.accrue(this.now());
    for (let round = 0; round < MAX_SEND_ROUNDS; round++) {
      this.sendAgain = false;
      const outcome = await this.sendOnce();
      if (outcome === 'failed' || outcome === 'stop') return;
      const crashWaiting = this.state.crashes.length > 0;
      const asked =
        this.sendAgain && (crashWaiting || this.state.usage.length > 0 || this.state.sessions.some(hasNews));
      if (outcome !== 'smaller' && this.leftover === 0 && !crashWaiting && !asked) return;
      if (!this.canSend(this.now())) return;
    }
  }

  private async sendOnce(): Promise<Outcome> {
    const t = this.now();
    const batch = this.pick();
    const items: object[] = (batch.crashes as object[]).concat(batch.usage);
    for (const item of items) this.inflight.add(item);
    this.lastSendAt = t;
    // Everything is in storage before it goes out.
    await this.save();
    this.log(
      `sending ${batch.usage.length} usage entries, ${batch.sessions.length} sessions and ${batch.crashes.length} crashes`,
    );
    const answer = await this.post(batch.body);
    this.inflight.clear();
    const status = answer ? answer.status : 0;
    const parsed = answer ? parseJson(answer.text) : null;
    this.log(`answer: ${status || 'no network'}`);

    if (status === 200 && parsed && parsed.ok === true) {
      this.removeSent(items, batch.sessions);
      this.state.failAt = null;
      this.applyAnswer(parsed);
      await this.save();
      return 'sent';
    }
    if (status === 400) {
      if (!this.warned400) {
        this.warned400 = true;
        const why = parsed && typeof parsed.error === 'string' ? parsed.error : 'no reason given';
        this.warn(`ChartScout refused the data (400: ${why}). It was dropped.`);
      }
      this.removeSent(items, batch.sessions);
      await this.save();
      return 'dropped';
    }
    if (status === 404) {
      if (!this.warned404) {
        this.warned404 = true;
        this.warn(`No app in ChartScout has the ChartScout ID ${this.appId}. The data is kept and sent on the next start.`);
      }
      this.disabled = true;
      this.state.usage = normalizeUsage(this.state.usage);
      await this.save();
      return 'stop';
    }
    const count = items.length + batch.sessions.length;
    if (status === 413 && count > 0) {
      const events = batch.sessions.reduce((n, piece) => n + piece.count, 0);
      if (count === 1 && events <= 1) {
        // Halving can't go below one item: drop it, or it would block everything after it.
        this.warn('ChartScout found one item too large (413). It was dropped.');
        this.removeSent(items, batch.sessions);
      } else {
        if (count > 1) this.maxItems = Math.floor(count / 2);
        if (events > 1) this.maxEvents = Math.floor(events / 2);
        this.state.usage = normalizeUsage(this.state.usage);
      }
      await this.save();
      return 'smaller';
    }
    // 429, 5xx, no network, or an answer that isn't ChartScout's (a captive portal): keep it all.
    this.state.failAt = t;
    this.state.usage = normalizeUsage(this.state.usage);
    await this.save();
    return 'failed';
  }

  /**
   * The oldest items that fit one request: at most 10 crashes, 31 usage entries, 20 sessions and
   * 64 KB. Sessions get the room the others leave; a long one goes in parts.
   */
  private pick(): { usage: UsageEntry[]; crashes: Crash[]; sessions: SessionPiece[]; body: string } {
    const limit = this.maxItems;
    let crashes = this.state.crashes.slice(0, Math.min(MAX_CRASHES_PER_REQUEST, limit));
    let usage = this.state.usage.slice(0, Math.max(0, Math.min(MAX_USAGE_PER_REQUEST, limit - crashes.length)));
    let body = this.body(usage, crashes, []);
    while (utf8Length(body) > MAX_REQUEST_BYTES && usage.length + crashes.length > 1) {
      if (usage.length > 0) usage = usage.slice(0, -1);
      else crashes = crashes.slice(0, -1);
      body = this.body(usage, crashes, []);
    }
    this.leftover = this.state.usage.length - usage.length + (this.state.crashes.length - crashes.length);

    const waiting = this.state.sessions.filter(hasNews);
    const sessions: SessionPiece[] = [];
    let items = usage.length + crashes.length;
    let events = this.maxEvents;
    let room = MAX_REQUEST_BYTES - utf8Length(body) - ',"sessions":[]'.length;
    for (const session of waiting) {
      if (items >= limit) break;
      const next = sessionPiece(session, events, room, isoSeconds);
      if (!next) break;
      sessions.push(next.piece);
      items += 1;
      events -= next.piece.count;
      room -= next.bytes + 1;
      if (next.piece.count < session.events.length) {
        this.leftover += 1;
        break;
      }
    }
    this.leftover += waiting.length - sessions.length;
    if (sessions.length > 0) body = this.body(usage, crashes, sessions);
    return { usage, crashes, sessions, body };
  }

  private body(usage: UsageEntry[], crashes: Crash[], sessions: SessionPiece[]): string {
    const kidsSafe = this.state.kidsSafe !== false;
    const device: Record<string, string> = { platform: this.platform, type: this.deviceType };
    if (this.os) device.os = this.os;
    if (this.model && !kidsSafe) device.model = this.model;
    const request: Record<string, unknown> = {
      appId: this.appId,
      sdk: 'vega/' + SDK_VERSION,
      app: { version: this.version },
      device,
      // Asks for the cross-promotion of the store this build is sold in.
      store: this.store,
    };
    // ChartScout answers a development build as usual but keeps none of its usage or crashes.
    if (this.dev) request.dev = true;
    if (usage.length > 0) {
      request.usage = usage.map((e) => {
        const out: Record<string, unknown> = {
          day: e.day,
          version: e.version,
          active: e.active,
          week: e.week,
          month: e.month,
          new: e.new,
        };
        if (e.active) out.age = e.age || 0;
        out.sessions = e.sessions;
        out.seconds = e.seconds;
        if (e.events && Object.keys(e.events).length > 0) out.events = e.events;
        if (e.promos && Object.keys(e.promos).length > 0) out.promos = e.promos;
        return out;
      });
    }
    if (sessions.length > 0) request.sessions = sessions.map((piece) => piece.json);
    if (crashes.length > 0) {
      request.crashes = crashes.map((c) => {
        const out: Record<string, unknown> = {
          at: c.at,
          version: c.version,
          kind: c.kind,
          fatal: c.fatal,
          type: c.type,
          message: c.message,
          stack: c.stack,
        };
        if (!kidsSafe && c.session) out.session = c.session;
        if (!kidsSafe && c.trail && c.trail.length > 0) out.trail = c.trail;
        return out;
      });
    }
    return JSON.stringify(request);
  }

  /** ChartScout has these (or refused them for good). */
  private removeSent(items: object[], pieces: SessionPiece[]): void {
    const sent = new Set<object>(items);
    this.state.usage = this.state.usage.filter((e) => !sent.has(e));
    this.state.crashes = this.state.crashes.filter((c) => !sent.has(c));
    pieces.forEach(pieceDone);
    this.trimSessions();
  }

  private applyAnswer(answer: Record<string, unknown>): void {
    if (typeof answer.kidsSafe === 'boolean') {
      if (answer.kidsSafe !== this.state.kidsSafe) this.log(`kids-safe: ${answer.kidsSafe}`);
      this.state.kidsSafe = answer.kidsSafe;
      if (answer.kidsSafe) {
        this.state.trail = [];
        for (const crash of this.state.crashes) {
          delete crash.trail;
          delete crash.session;
        }
      }
    }
    const settings = this.settings;
    let dirty = false;
    let settingsChanged = false;
    let promosChanged = false;
    if (isPlainObject(answer.settings)) {
      const values = answer.settings;
      const rev = typeof answer.settingsRev === 'number' ? answer.settingsRev : null;
      settingsChanged = stableStringify(values) !== stableStringify(settings.values);
      if (settingsChanged || rev !== settings.rev) {
        settings.rev = rev;
        settings.values = values;
        dirty = true;
      }
    }
    // Cross-promotion: replaced on every answer that has it (ChartScout sends all three together).
    if (hasOwn(answer, 'promoRev') || hasOwn(answer, 'promos') || hasOwn(answer, 'links')) {
      const promoRev = readPromoRev(answer.promoRev);
      const promos = readPromos(answer.promos);
      const links = readLinks(answer.links);
      promosChanged = promoRev !== settings.promoRev;
      const differs = stableStringify([promos, links]) !== stableStringify([settings.promos, settings.links]);
      if (promosChanged || differs) {
        settings.promoRev = promoRev;
        settings.promos = promos;
        settings.links = links;
        dirty = true;
      }
    }
    if (dirty) this.write(this.settingsKey, JSON.stringify(settings));
    if (settingsChanged) {
      this.log('remote settings changed');
      try {
        this.settingsChanged();
      } catch (e) {
        this.log('a settings listener threw', e);
      }
    }
    if (promosChanged) {
      this.log(`promos changed (${settings.promos.length} for ${this.store})`);
      try {
        this.promosChanged();
      } catch (e) {
        this.log('a promos listener threw', e);
      }
    }
  }

  private post(body: string): Promise<{ status: number; text: string } | null> {
    const fetchFn: FetchLike | undefined =
      this.fetchOption || (typeof globalScope.fetch === 'function' ? globalScope.fetch : undefined);
    if (!fetchFn) {
      this.log('no fetch here: nothing sent');
      return Promise.resolve(null);
    }
    let timer: unknown = null;
    let controller: { signal: unknown; abort(): void } | null = null;
    try {
      if (typeof globalScope.AbortController === 'function') controller = new globalScope.AbortController();
    } catch {
      controller = null;
    }
    const timeout = new Promise<null>((resolve) => {
      timer = globalScope.setTimeout(() => {
        try {
          if (controller) controller.abort();
        } catch {
          // nothing to do
        }
        resolve(null);
      }, TIMEOUT_MS);
      unref(timer);
    });
    const request = new Promise<{ status: number; text: string }>((resolve, reject) => {
      const init: Parameters<FetchLike>[1] = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      };
      if (controller) init.signal = controller.signal;
      Promise.resolve(fetchFn(this.url, init))
        .then((res) =>
          Promise.resolve(res.text()).then((text) => ({ status: Number(res.status), text: String(text) })),
        )
        .then(resolve, reject);
    });
    return Promise.race([request, timeout])
      .catch((e) => {
        this.log('request failed', e);
        return null;
      })
      .then((result) => {
        globalScope.clearTimeout(timer);
        return result;
      });
  }

  // ---- storage and plumbing -----------------------------------------------------------------

  private save(): Promise<void> {
    if (!this.loaded) return Promise.resolve();
    return this.write(this.stateKey, JSON.stringify(this.state));
  }

  /** Writes in order, one after another. Settles when written; never rejects. */
  private write(key: string, value: string): Promise<void> {
    if (this.stopped || this.readOnly) return Promise.resolve();
    const next = this.writes
      .then(() => this.storage.setItem(key, value))
      .then(
        () => undefined,
        (e) => this.log(`could not write ${key}`, e),
      );
    this.writes = next;
    return next;
  }

  /** Runs now when storage has been read, else once it has (in order). */
  private whenLoaded(fn: () => void): void {
    if (this.stopped) return;
    if (this.loaded) this.guard(fn);
    else if (this.pending.length < MAX_PENDING) this.pending.push(fn);
  }

  private guard(fn: () => void): void {
    try {
      fn();
    } catch (e) {
      this.log('internal error', e);
    }
  }

  log(message: string, detail?: unknown): void {
    if (!this.debug) return;
    try {
      const console = globalScope.console;
      if (detail === undefined) console.log('[ChartScout] ' + message);
      else console.log('[ChartScout] ' + message, detail);
    } catch {
      // no console
    }
  }

  warn(message: string): void {
    try {
      globalScope.console.warn('[ChartScout] ' + message);
    } catch {
      // no console
    }
  }
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return isPlainObject(value) ? value : null;
  } catch {
    return null;
  }
}
