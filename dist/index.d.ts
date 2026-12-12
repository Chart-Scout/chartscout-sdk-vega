import type { InitOptions, SettingsListener } from './types.js';
import { SDK_VERSION } from './version.js';
export type { AppStateAdapter, AppStateSubscription, FetchInit, FetchLike, FetchResponse, InitOptions, Platform, SettingsListener, StorageAdapter, } from './types.js';
export { SDK_VERSION };
/**
 * Starts the SDK. Call it once, as early as possible. The promise settles when the stored
 * settings are loaded (it doesn't wait for the network) and never rejects.
 */
export declare function init(options: InitOptions): Promise<void>;
/** Counts one of the app's events. Names: 1 to 40 of A-Z a-z 0-9 _ . : - */
export declare function track(name: string): void;
/** Sends a handled error (kind `error`). `error` is an Error or a message. */
export declare function reportError(error: unknown, fatal?: boolean): void;
/** A true/false remote setting, or `fallback` when there is none. */
export declare function getBool(key: string, fallback: boolean): boolean;
/** A number remote setting, or `fallback` when there is none. */
export declare function getNumber(key: string, fallback: number): number;
/** A text remote setting, or `fallback` when there is none. */
export declare function getString(key: string, fallback: string): string;
/** The raw JSON text of a remote setting, or null when there is none. */
export declare function getJson(key: string): string | null;
/**
 * Calls `listener` when new remote settings arrive and differ from the stored ones. Returns a
 * function that stops it.
 */
export declare function onSettingsChanged(listener: SettingsListener): () => void;
/** Sends what is waiting now (rarely needed). Settles when done; never rejects. */
export declare function flush(): Promise<void>;
/** All the calls in one object: `import ChartScout from 'chartscout-sdk-vega'`. */
declare const ChartScout: {
    init: typeof init;
    track: typeof track;
    reportError: typeof reportError;
    getBool: typeof getBool;
    getNumber: typeof getNumber;
    getString: typeof getString;
    getJson: typeof getJson;
    onSettingsChanged: typeof onSettingsChanged;
    flush: typeof flush;
    SDK_VERSION: string;
};
export default ChartScout;
