/**
 * Where the SDK keeps its queue, state and remote settings. AsyncStorage fits as it is; any
 * object with these two calls does (they may return values or promises).
 */
export interface StorageAdapter {
    getItem(key: string): Promise<string | null | undefined> | string | null | undefined;
    setItem(key: string, value: string): Promise<unknown> | unknown;
}
/** What `addEventListener` returns on React Native's AppState. */
export interface AppStateSubscription {
    remove(): void;
}
/**
 * React Native's AppState, or anything shaped like it: `currentState` is `"active"` while the app
 * is in the foreground, and `"change"` listeners hear every new state.
 */
export interface AppStateAdapter {
    currentState?: string | null;
    addEventListener(type: 'change', listener: (state: string) => void): AppStateSubscription | void | undefined;
}
/** The part of `fetch` the SDK uses. */
export interface FetchInit {
    method: string;
    headers: Record<string, string>;
    body: string;
    /** An AbortSignal when the environment has AbortController (typed `any` so the platform's own `fetch` fits). */
    signal?: any;
}
/** The part of a `fetch` response the SDK reads. */
export interface FetchResponse {
    status: number;
    text(): Promise<string>;
}
export type FetchLike = (url: string, init: FetchInit) => Promise<FetchResponse>;
/** The device platforms ChartScout knows. Vega OS apps send `"vega"`. */
export type Platform = 'ios' | 'android' | 'quest' | 'vega' | 'windows' | 'mac' | 'linux' | 'webgl' | 'other';
/** The kind of device. Vega OS runs on Fire TV: `"tv"`. */
export type DeviceType = 'phone' | 'tablet' | 'headset' | 'tv' | 'computer' | 'other';
/**
 * Where a build is sold, for its cross-promotion. Vega OS apps are on the Amazon Appstore:
 * `"amazon"`.
 */
export type Store = 'appstore' | 'googleplay' | 'amazon' | 'samsung' | 'meta' | 'steam' | 'other';
/** React Native's PixelRatio, or anything with `get()`: the screen's scale. */
export interface PixelRatioAdapter {
    get(): number;
}
/** A promo's image addresses by scale: `"1"`, `"2"`, `"4"` for each image there is (at least one). */
export interface PromoImages {
    '1'?: string;
    '2'?: string;
    '4'?: string;
}
/** One of the app's promos for its store, as set up in ChartScout (Usage & crashes, Cross-promo tab). */
export interface Promo {
    /** The promo's label in ChartScout (at most 100 characters): the id to count it under. */
    id: string;
    /** Where it leads: a store page or any other address. The SDK never opens it itself. */
    url: string;
    /** Its share against the other promos when picking one at random. 0 or less: never picked. */
    weight: number;
    /** Its size in points at scale 1 (0 when ChartScout didn't say). */
    width: number;
    height: number;
    images: PromoImages;
}
export interface InitOptions {
    /** The ChartScout ID from ChartScout's Usage & crashes page (Set up tab): `csa_` and 20 letters and digits. */
    appId: string;
    /** Where the SDK keeps its queue and settings (AsyncStorage or the same calls). */
    storage: StorageAdapter;
    /** React Native's AppState (or the same shape), to see the app go to and from the background. */
    appState: AppStateAdapter;
    /** The app's version as the store shows it. At most 32 characters. */
    appVersion: string;
    /** The device platform. Default `"vega"`. */
    platform?: Platform;
    /**
     * The kind of device, sent for every app, kids-safe ones too. Default `"tv"` on platform `vega`
     * (`"headset"` on `quest`, `"computer"` on `windows`, `mac` and `linux`, else `"other"`).
     */
    deviceType?: DeviceType;
    /** The OS version, if the app knows it. At most 32 characters. */
    os?: string;
    /** The device model, if the app knows it. At most 64 characters. Never sent while the app is kids-safe. */
    model?: string;
    /**
     * A development build: ChartScout answers as usual (settings, kids-safe) but keeps none of its
     * usage or crashes. Default: React Native's `__DEV__` where it exists, else false.
     */
    dev?: boolean;
    /**
     * Where this build is sold: which of the app's cross-promotions ChartScout answers with.
     * Default `"amazon"` on platform `vega` (`"appstore"` on `ios` and `mac`, `"googleplay"` on
     * `android`, `"meta"` on `quest`, else `"other"`).
     */
    store?: Store;
    /** React Native's PixelRatio, for `promoImageUrl`'s default scale. Without it the default is 2. */
    pixelRatio?: PixelRatioAdapter;
    /** ChartScout's address. Default `https://chartscout.com`. */
    baseUrl?: string;
    /** Log what the SDK does to the console. */
    debug?: boolean;
    /** Another `fetch` to send with (for tests). Default: the global `fetch`. */
    fetch?: FetchLike;
    /** Another clock in milliseconds (for tests). Default: `Date.now`. */
    now?: () => number;
    /** Another source of random numbers from 0 up to 1 (for tests). Default: `Math.random`. */
    random?: () => number;
}
/** Called when new remote settings arrive and differ from the stored ones. */
export type SettingsListener = () => void;
/** Called when new promos or links arrive (ChartScout's `promoRev` changed). */
export type PromosListener = () => void;
