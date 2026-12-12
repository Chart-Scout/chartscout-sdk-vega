/** How long the app's own handler may wait for a fatal crash to reach storage. */
export declare const FATAL_SAVE_WAIT_MS = 1000;
export interface HookCallbacks {
    /** An unhandled error. Returns a promise that settles once the crash is in storage. */
    onError(error: unknown, fatal: boolean): Promise<void> | undefined;
    /** An unhandled promise rejection. */
    onRejection(reason: unknown): void;
    log(message: string, detail?: unknown): void;
}
/**
 * Hooks React Native's `ErrorUtils.setGlobalHandler`, keeping the handler that was there and
 * calling it after ours, and, best-effort, unhandled promise rejections. Returns a function
 * that unhooks.
 */
export declare function installHooks(callbacks: HookCallbacks): () => void;
