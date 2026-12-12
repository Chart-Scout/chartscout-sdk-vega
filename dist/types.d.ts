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
export interface InitOptions {
    /** The app ID from ChartScout's Usage & crashes page (Set up tab): `csa_` and 20 letters and digits. */
    appId: string;
    /** Where the SDK keeps its queue and settings (AsyncStorage or the same calls). */
    storage: StorageAdapter;
    /** React Native's AppState (or the same shape), to see the app go to and from the background. */
    appState: AppStateAdapter;
    /** The app's version as the store shows it. At most 32 characters. */
    appVersion: string;
    /** The device platform. Default `"vega"`. */
    platform?: Platform;
    /** The OS version, if the app knows it. At most 32 characters. */
    os?: string;
    /** The device model, if the app knows it. At most 64 characters. Never sent while the app is kids-safe. */
    model?: string;
    /**
     * A development build: ChartScout answers as usual (settings, kids-safe) but keeps none of its
     * usage or crashes. Default: React Native's `__DEV__` where it exists, else false.
     */
    dev?: boolean;
    /** ChartScout's address. Default `https://chartscout.com`. */
    baseUrl?: string;
    /** Log what the SDK does to the console. */
    debug?: boolean;
    /** Another `fetch` to send with (for tests). Default: the global `fetch`. */
    fetch?: FetchLike;
    /** Another clock in milliseconds (for tests). Default: `Date.now`. */
    now?: () => number;
}
/** Called when new remote settings arrive and differ from the stored ones. */
export type SettingsListener = () => void;
