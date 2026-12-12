/*
 * ChartScout SDK for Vega OS apps: usage counts, crash reports and remote settings, with no
 * identifiers. Every call here catches its own errors: nothing the SDK does can break the app.
 */

import { ChartScoutClient } from './client.js';
import type { InitOptions, SettingsListener } from './types.js';
import { cleanStack, globalScope } from './util.js';
import { SDK_VERSION } from './version.js';

export type {
  AppStateAdapter,
  AppStateSubscription,
  FetchInit,
  FetchLike,
  FetchResponse,
  InitOptions,
  Platform,
  SettingsListener,
  StorageAdapter,
} from './types.js';
export { SDK_VERSION };

let client: ChartScoutClient | null = null;
const listeners: SettingsListener[] = [];

function notifySettingsChanged(): void {
  for (const listener of listeners.slice()) {
    try {
      listener();
    } catch (e) {
      if (client) client.log('a settings listener threw', e);
    }
  }
}

/**
 * Starts the SDK. Call it once, as early as possible. The promise settles when the stored
 * settings are loaded (it doesn't wait for the network) and never rejects.
 */
export function init(options: InitOptions): Promise<void> {
  try {
    if (client) {
      client.warn('init was called again; the first call counts.');
      return client.ready;
    }
    client = new ChartScoutClient(options, notifySettingsChanged);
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

/** Counts one of the app's events. Names: 1 to 40 of A-Z a-z 0-9 _ . : - */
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
    if (typeof listener !== 'function') return () => undefined;
    listeners.push(listener);
    return () => {
      const at = listeners.indexOf(listener);
      if (at >= 0) listeners.splice(at, 1);
    };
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
  flush,
  SDK_VERSION,
};

export default ChartScout;
