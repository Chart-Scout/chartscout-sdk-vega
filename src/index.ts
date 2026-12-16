/*
 * ChartScout SDK for Vega OS apps: usage counts, crash reports, remote settings and
 * cross-promotion, with no device or user identifiers. Every call here catches its own errors:
 * nothing the SDK does can break the app.
 */

import { ChartScoutClient } from './client.js';
import { DEFAULT_SCALE, imageUrlFor, isScale } from './promos.js';
import type { InitOptions, Promo, PromosListener, SettingsListener } from './types.js';
import { cleanStack, globalScope } from './util.js';
import { SDK_VERSION } from './version.js';

export type {
  AppStateAdapter,
  AppStateSubscription,
  DeviceType,
  FetchInit,
  FetchLike,
  FetchResponse,
  InitOptions,
  PixelRatioAdapter,
  Platform,
  Promo,
  PromoImages,
  PromosListener,
  SettingsListener,
  StorageAdapter,
  Store,
} from './types.js';
export { SDK_VERSION };

let client: ChartScoutClient | null = null;
const settingsListeners: SettingsListener[] = [];
const promosListeners: PromosListener[] = [];

function notify(listeners: Array<() => void>, what: string): void {
  for (const listener of listeners.slice()) {
    try {
      listener();
    } catch (e) {
      if (client) client.log(`a ${what} listener threw`, e);
    }
  }
}

function subscribe(listeners: Array<() => void>, listener: () => void): () => void {
  if (typeof listener !== 'function') return () => undefined;
  listeners.push(listener);
  return () => {
    const at = listeners.indexOf(listener);
    if (at >= 0) listeners.splice(at, 1);
  };
}

/**
 * Starts the SDK. Call it once, as early as possible. The promise settles when the stored
 * settings and promos are loaded (it doesn't wait for the network) and never rejects.
 */
export function init(options: InitOptions): Promise<void> {
  try {
    if (client) {
      client.warn('init was called again; the first call counts.');
      return client.ready;
    }
    client = new ChartScoutClient(
      options,
      () => notify(settingsListeners, 'settings'),
      () => notify(promosListeners, 'promos'),
    );
    return client.ready;
  } catch (e) {
    try {
      globalScope.console.warn('[ChartScout] could not start', e);
    } catch {
      // no console
    }
    return Promise.resolve();
  }
}

/** Counts one of the app's events, and lists it in the session with its time. Names: 1 to 40 of A-Z a-z 0-9 _ . : - */
export function track(name: string): void {
  try {
    if (client) client.track(name);
  } catch {
    // never break the app
  }
}

/** Sends a handled error (kind `error`). `error` is an Error or a message. */
export function reportError(error: unknown, fatal = false): void {
  try {
    if (!client) return;
    // Where the app called from, for errors without a stack of their own (a message): the
    // first frame is this function, so it goes.
    let callSite = '';
    try {
      callSite = cleanStack(String(new Error().stack || ''))
        .split('\n')
        .slice(1)
        .join('\n');
    } catch {
      callSite = '';
    }
    client.reportError(error, fatal, callSite);
  } catch {
    // never break the app
  }
}

/** A true/false remote setting, or `fallback` when there is none. */
export function getBool(key: string, fallback: boolean): boolean {
  try {
    const value = client ? client.value(key) : undefined;
    return typeof value === 'boolean' ? value : fallback;
  } catch {
    return fallback;
  }
}

/** A number remote setting, or `fallback` when there is none. */
export function getNumber(key: string, fallback: number): number {
  try {
    const value = client ? client.value(key) : undefined;
    return typeof value === 'number' && isFinite(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

/** A text remote setting, or `fallback` when there is none. */
export function getString(key: string, fallback: string): string {
  try {
    const value = client ? client.value(key) : undefined;
    return typeof value === 'string' ? value : fallback;
  } catch {
    return fallback;
  }
}

/** The raw JSON text of a remote setting, or null when there is none. */
export function getJson(key: string): string | null {
  try {
    if (!client || !client.has(key)) return null;
    const text = JSON.stringify(client.value(key));
    return typeof text === 'string' ? text : null;
  } catch {
    return null;
  }
}

/**
 * Calls `listener` when new remote settings arrive and differ from the stored ones. Returns a
 * function that stops it.
 */
export function onSettingsChanged(listener: SettingsListener): () => void {
  try {
    return subscribe(settingsListeners, listener);
  } catch {
    return () => undefined;
  }
}

/**
 * The app's promos for its store (maybe none), from ChartScout's last answer, kept on the
 * device. Copies: changing them changes nothing in the SDK.
 */
export function getPromos(): Promo[] {
  try {
    return client ? client.promos() : [];
  } catch {
    return [];
  }
}

/** One promo picked at random by weight (0 or less: never), or null when there are none. */
export function pickPromo(): Promo | null {
  try {
    return client ? client.pickPromo() : null;
  } catch {
    return null;
  }
}

/**
 * A promo's image address for a scale: that scale's if there is one, else the next larger,
 * else the largest there is. `scale` defaults to PixelRatio's (when given to `init`), else 2.
 * React Native's Image caches it by address; an image never changes under the same address.
 */
export function promoImageUrl(promo: Promo | null | undefined, scale?: number): string | null {
  try {
    if (client) return client.promoImageUrl(promo, scale);
    return imageUrlFor(promo, isScale(scale) ? scale : DEFAULT_SCALE);
  } catch {
    return null;
  }
}

/** Counts that a promo was put on screen (once each time it appears). */
export function promoShown(id: string): void {
  try {
    if (client) client.countPromo(id, 'shown');
  } catch {
    // never break the app
  }
}

/**
 * Counts that a promo's link was opened. The SDK never opens it: in a kids app, run your
 * parental gate first, then open `promo.url` and call this.
 */
export function promoTapped(id: string): void {
  try {
    if (client) client.countPromo(id, 'taps');
  } catch {
    // never break the app
  }
}

/** One of the app's links for its store (`rateThisAppURL`, `moreURL`...), or null. */
export function getLink(name: string): string | null {
  try {
    return client ? client.link(name) : null;
  } catch {
    return null;
  }
}

/**
 * Calls `listener` when new promos or links arrive (ChartScout's `promoRev` changed). Returns
 * a function that stops it.
 */
export function onPromosChanged(listener: PromosListener): () => void {
  try {
    return subscribe(promosListeners, listener);
  } catch {
    return () => undefined;
  }
}

/** Sends what is waiting now (rarely needed). Settles when done; never rejects. */
export function flush(): Promise<void> {
  try {
    return client ? client.flush() : Promise.resolve();
  } catch {
    return Promise.resolve();
  }
}

/** All the calls in one object: `import ChartScout from 'chartscout-sdk-vega'`. */
const ChartScout = {
  init,
  track,
  reportError,
  getBool,
  getNumber,
  getString,
  getJson,
  onSettingsChanged,
  getPromos,
  pickPromo,
  promoImageUrl,
  promoShown,
  promoTapped,
  getLink,
  onPromosChanged,
  flush,
  SDK_VERSION,
};

export default ChartScout;
