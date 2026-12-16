import type { InitOptions, Promo } from './types.js';
export declare const STATE_KEY = "@chartscout/state";
export declare const SETTINGS_KEY = "@chartscout/settings";
/**
 * Development builds keep their own keys, so a test run on a device never uses up the real app's
 * "new install" or "active today", nor leaves counts for its next real run to send.
 */
export declare const DEV_STATE_KEY = "@chartscout/dev/state";
export declare const DEV_SETTINGS_KEY = "@chartscout/dev/settings";
/** One running SDK. The app uses the calls in index.ts, which hold one of these. */
export declare class ChartScoutClient {
    /** Settles once stored state and settings are loaded (never rejects; doesn't wait for the network). */
    readonly ready: Promise<void>;
    private readonly appId;
    private readonly appIdOk;
    private readonly version;
    private readonly platform;
    /** The kind of device: sent on every request, kids-safe or not. */
    private readonly deviceType;
    private readonly os;
    private readonly model;
    /** Where this build is sold: sent on every request, for the store's cross-promotion. */
    private readonly store;
    private readonly pixelRatio;
    private readonly url;
    private readonly debug;
    private readonly storage;
    private readonly fetchOption;
    /** A development build: every request says `"dev": true`. */
    private readonly dev;
    private readonly stateKey;
    private readonly settingsKey;
    private readonly now;
    private readonly random;
    private readonly settingsChanged;
    private readonly promosChanged;
    private state;
    private settings;
    private loaded;
    private stopped;
    /** Storage could not be read: run without writing, so what is stored isn't overwritten. */
    private readOnly;
    private pending;
    private writes;
    private foreground;
    private fgSince;
    private bgSince;
    private lastAlive;
    private timer;
    private fatalThisRun;
    private recent;
    /** The running session (the last of `state.sessions`); null until the app was in the foreground. */
    private session;
    private sending;
    private sendAgain;
    private inflight;
    private leftover;
    private lastSendAt;
    private maxItems;
    /** At most this many session events per request: lowered by a 413, like `maxItems`. */
    private maxEvents;
    /** 404: the ChartScout ID isn't known; try again on the next start. */
    private disabled;
    private warned400;
    private warned404;
    private unhook;
    private subscription;
    /** Without AppState every run would look like it ended in the foreground: no exit mark then. */
    private watchesAppState;
    constructor(options: InitOptions, onSettingsChanged?: () => void, onPromosChanged?: () => void);
    track(name: string): void;
    /** A handled error, sent as kind `error`. `callSite` is the stack to use when the error has none. */
    reportError(error: unknown, fatal?: boolean, callSite?: string): void;
    /** The stored value of a remote setting, or undefined when there is none. */
    value(key: string): unknown;
    has(key: string): boolean;
    /** The app's promos for its store, from the last answer (copies). */
    promos(): Promo[];
    /** One promo at random by weight (a copy), or null when there is none to pick. */
    pickPromo(): Promo | null;
    /** A promo's image address for `scale` (default: PixelRatio's, else 2): the nearest there is. */
    promoImageUrl(promo: unknown, scale?: number): string | null;
    /** One of the app's links for its store, or null. */
    link(name: string): string | null;
    /** Counts a promo put on screen (`shown`) or its link opened (`taps`), in today's entry. */
    countPromo(id: string, what: 'shown' | 'taps'): void;
    private scale;
    /** Sends what is waiting now. Settles when done; never rejects. */
    flush(): Promise<void>;
    /** @internal Settles when no send or storage write is under way. */
    idle(): Promise<void>;
    /** @internal What the foreground timer does: fold the seconds in and save. */
    tick(): void;
    /** @internal Unhooks everything and stops writing (a test's way to end a run). */
    stop(): void;
    private load;
    private read;
    private start;
    private onAppStateChange;
    /** Returns whether a new session started. */
    private enterForeground;
    /** Counts a session and starts its record, waiting to be sent. The one before is over. */
    private startSession;
    /** Forgets sessions that are over with nothing left to send, and the oldest past 20. */
    private trimSessions;
    private leaveForeground;
    private startTick;
    private stopTick;
    /**
     * Adds the foreground time up to `t` to the day (or days) it fell on, and to the session.
     * Returns whether the device woke from a sleep long enough for a new session to start.
     */
    private accrue;
    /** The waiting usage entry for the day of `t` and this app version, made if needed. */
    private entry;
    private onUnhandledError;
    private onUnhandledRejection;
    /** Writes a crash to storage, then sends. Settles once it is in storage. */
    private recordCrash;
    private queueCrash;
    private canSend;
    /** Sends what is waiting (if allowed now). Settles when done; never rejects. */
    private send;
    private sendRounds;
    private sendOnce;
    /**
     * The oldest items that fit one request: at most 10 crashes, 31 usage entries, 20 sessions and
     * 64 KB. Sessions get the room the others leave; a long one goes in parts.
     */
    private pick;
    private body;
    /** ChartScout has these (or refused them for good). */
    private removeSent;
    private applyAnswer;
    private post;
    private save;
    /** Writes in order, one after another. Settles when written; never rejects. */
    private write;
    /** Runs now when storage has been read, else once it has (in order). */
    private whenLoaded;
    private guard;
    log(message: string, detail?: unknown): void;
    warn(message: string): void;
}
