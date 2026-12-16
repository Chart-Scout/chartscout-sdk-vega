import type { InitOptions, Promo, PromosListener, SettingsListener } from './types.js';
import { SDK_VERSION } from './version.js';
export type { AppStateAdapter, AppStateSubscription, DeviceType, FetchInit, FetchLike, FetchResponse, InitOptions, PixelRatioAdapter, Platform, Promo, PromoImages, PromosListener, SettingsListener, StorageAdapter, Store, } from './types.js';
export { SDK_VERSION };
/**
 * Starts the SDK. Call it once, as early as possible. The promise settles when the stored
 * settings and promos are loaded (it doesn't wait for the network) and never rejects.
 */
export declare function init(options: InitOptions): Promise<void>;
/** Counts one of the app's events, and lists it in the session with its time. Names: 1 to 40 of A-Z a-z 0-9 _ . : - */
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
/**
 * The app's promos for its store (maybe none), from ChartScout's last answer, kept on the
 * device. Copies: changing them changes nothing in the SDK.
 */
export declare function getPromos(): Promo[];
/** One promo picked at random by weight (0 or less: never), or null when there are none. */
export declare function pickPromo(): Promo | null;
/**
 * A promo's image address for a scale: that scale's if there is one, else the next larger,
 * else the largest there is. `scale` defaults to PixelRatio's (when given to `init`), else 2.
 * React Native's Image caches it by address; an image never changes under the same address.
 */
export declare function promoImageUrl(promo: Promo | null | undefined, scale?: number): string | null;
/** Counts that a promo was put on screen (once each time it appears). */
export declare function promoShown(id: string): void;
/**
 * Counts that a promo's link was opened. The SDK never opens it: in a kids app, run your
 * parental gate first, then open `promo.url` and call this.
 */
export declare function promoTapped(id: string): void;
/** One of the app's links for its store (`rateThisAppURL`, `moreURL`...), or null. */
export declare function getLink(name: string): string | null;
/**
 * Calls `listener` when new promos or links arrive (ChartScout's `promoRev` changed). Returns
 * a function that stops it.
 */
export declare function onPromosChanged(listener: PromosListener): () => void;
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
    getPromos: typeof getPromos;
    pickPromo: typeof pickPromo;
    promoImageUrl: typeof promoImageUrl;
    promoShown: typeof promoShown;
    promoTapped: typeof promoTapped;
    getLink: typeof getLink;
    onPromosChanged: typeof onPromosChanged;
    flush: typeof flush;
    SDK_VERSION: string;
};
export default ChartScout;
