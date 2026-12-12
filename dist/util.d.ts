/** The global object (React Native's `global`), read loosely: ErrorUtils, HermesInternal, fetch, timers. */
export declare const globalScope: any;
/** Whether this is a React Native development build (`__DEV__`), false where there is no such flag. */
export declare function isDevBuild(): boolean;
/** The UTC day of a time, `YYYY-MM-DD`. */
export declare function dayOf(t: number): string;
/** The UTC month of a time, `YYYY-MM`. */
export declare function monthOf(t: number): string;
/** The Monday (UTC) that starts the ISO week of a time; two times share an ISO week when this matches. */
export declare function weekOf(t: number): string;
/** Whole days from one `YYYY-MM-DD` to another. */
export declare function daysBetween(from: string, to: string): number;
/** The start of the next UTC day after a time. */
export declare function nextDayStart(t: number): number;
/** UTC, ISO 8601 to the second: `2026-12-11T14:03:22Z`. */
export declare function isoSeconds(t: number): string;
export declare function isDay(v: unknown): v is string;
export declare function isPlainObject(v: unknown): v is Record<string, unknown>;
export declare function hasOwn(o: object, key: string): boolean;
export declare function wholeNumber(v: unknown): number;
/** Text cut to at most `max` characters, without splitting a surrogate pair. */
export declare function clip(text: string, max: number): string;
/** The size of a string in UTF-8 bytes. */
export declare function utf8Length(text: string): number;
/** JSON with object keys sorted, to compare values whatever their key order. */
export declare function stableStringify(v: unknown): string;
export declare function safeString(v: unknown): string;
export interface ErrorInfo {
    type: string;
    message: string;
    stack: string;
}
/**
 * The frames of a stack, innermost first, one per line. Hermes and V8 put a `Type: message`
 * header before the frames; it is dropped so the stack doesn't carry the message (ChartScout
 * groups crashes by type and stack).
 */
export declare function cleanStack(stack: string): string;
/** Type, message and stack of anything thrown or rejected. */
export declare function describeError(e: unknown): ErrorInfo;
/** Lets Node exit while an SDK timer is waiting (React Native timers have no `unref`). */
export declare function unref(timer: unknown): void;
