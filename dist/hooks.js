/* Hooks for unhandled errors (ErrorUtils) and unhandled promise rejections. */
import { globalScope, unref } from './util.js';
/** How long the app's own handler may wait for a fatal crash to reach storage. */
export const FATAL_SAVE_WAIT_MS = 1000;
/**
 * Hooks React Native's `ErrorUtils.setGlobalHandler`, keeping the handler that was there and
 * calling it after ours, and, best-effort, unhandled promise rejections. Returns a function
 * that unhooks.
 */
export function installHooks(callbacks) {
    let active = true;
    const undo = [];
    const errorUtils = globalScope.ErrorUtils;
    if (errorUtils && typeof errorUtils.setGlobalHandler === 'function') {
        let previous = null;
        try {
            if (typeof errorUtils.getGlobalHandler === 'function') {
                previous = errorUtils.getGlobalHandler() || null;
            }
        }
        catch {
            previous = null;
        }
        const ours = (error, isFatal) => {
            const fatal = isFatal === true;
            let saved;
            if (active) {
                try {
                    saved = callbacks.onError(error, fatal);
                }
                catch (e) {
                    callbacks.log('could not record an unhandled error', e);
                }
            }
            const handler = previous;
            if (!handler)
                return;
            if (fatal && saved) {
                // On a fatal error the app's own handler usually ends the app, so let the crash reach
                // storage first (at most FATAL_SAVE_WAIT_MS).
                let called = false;
                const callPrevious = () => {
                    if (called)
                        return;
                    called = true;
                    try {
                        handler(error, isFatal);
                    }
                    catch (e) {
                        callbacks.log('the previous error handler threw', e);
                    }
                };
                saved.then(callPrevious, callPrevious);
                unref(globalScope.setTimeout(callPrevious, FATAL_SAVE_WAIT_MS));
            }
            else {
                handler(error, isFatal);
            }
        };
        errorUtils.setGlobalHandler(ours);
        undo.push(() => {
            if (!previous || typeof errorUtils.getGlobalHandler !== 'function')
                return;
            if (errorUtils.getGlobalHandler() === ours)
                errorUtils.setGlobalHandler(previous);
        });
    }
    else {
        callbacks.log('ErrorUtils is not here: unhandled errors are not hooked');
    }
    const onUnhandled = (_id, reason) => {
        if (!active)
            return;
        try {
            callbacks.onRejection(reason);
        }
        catch (e) {
            callbacks.log('could not record an unhandled rejection', e);
        }
    };
    const hermes = globalScope.HermesInternal;
    if (hermes && typeof hermes.enablePromiseRejectionTracker === 'function') {
        if (globalScope.__DEV__ === true) {
            // React Native installs its own tracker in development (the yellow warnings); there is no
            // way to chain to it, so leave it alone. Release builds have none, so ours goes in.
            callbacks.log('development build: unhandled promise rejections are left to React Native');
        }
        else {
            hermes.enablePromiseRejectionTracker({
                allRejections: true,
                onUnhandled,
                onHandled: () => undefined,
            });
        }
    }
    else if (typeof globalScope.addEventListener === 'function') {
        const listener = (event) => onUnhandled(null, event && typeof event === 'object' ? event.reason : event);
        globalScope.addEventListener('unhandledrejection', listener);
        undo.push(() => {
            if (typeof globalScope.removeEventListener === 'function') {
                globalScope.removeEventListener('unhandledrejection', listener);
            }
        });
    }
    else {
        callbacks.log('no hook for unhandled promise rejections here');
    }
    return () => {
        active = false;
        for (const fn of undo) {
            try {
                fn();
            }
            catch {
                // unhooking is best-effort
            }
        }
    };
}
