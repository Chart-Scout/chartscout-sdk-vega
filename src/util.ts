/* Small helpers: UTC dates, text limits, error descriptions. */

const DAY_MS = 86400000;

/** The global object (React Native's `global`), read loosely: ErrorUtils, HermesInternal, fetch, timers. */
export const globalScope: any = globalThis;

/** React Native's development-build flag; Metro replaces it at build time. */
declare const __DEV__: boolean | undefined;

/** Whether this is a React Native development build (`__DEV__`), false where there is no such flag. */
export function isDevBuild(): boolean {
  return typeof __DEV__ !== 'undefined' && __DEV__ === true;
}

/** The UTC day of a time, `YYYY-MM-DD`. */
export function dayOf(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

/** The UTC month of a time, `YYYY-MM`. */
export function monthOf(t: number): string {
  return dayOf(t).slice(0, 7);
}

/** The Monday (UTC) that starts the ISO week of a time; two times share an ISO week when this matches. */
export function weekOf(t: number): string {
  const d = new Date(t);
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  return dayOf(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday));
}

function dayStart(day: string): number {
  return Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
}

/** Whole days from one `YYYY-MM-DD` to another. */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayStart(to) - dayStart(from)) / DAY_MS);
}

/** The start of the next UTC day after a time. */
export function nextDayStart(t: number): number {
  return (Math.floor(t / DAY_MS) + 1) * DAY_MS;
}

/** UTC, ISO 8601 to the second: `2026-12-11T14:03:22Z`. */
export function isoSeconds(t: number): string {
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function isDay(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function hasOwn(o: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, key);
}

export function wholeNumber(v: unknown): number {
  return typeof v === 'number' && isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

/** Text cut to at most `max` characters, without splitting a surrogate pair. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/** The size of a string in UTF-8 bytes. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** JSON with object keys sorted, to compare values whatever their key order. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (isPlainObject(v)) {
    return (
      '{' +
      Object.keys(v)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + stableStringify(v[k]))
        .join(',') +
      '}'
    );
  }
  const text = JSON.stringify(v);
  return text === undefined ? 'null' : text;
}

export function safeString(v: unknown): string {
  try {
    const text = JSON.stringify(v);
    if (typeof text === 'string') return text;
  } catch {
    // fall through to String()
  }
  try {
    return String(v);
  } catch {
    return '';
  }
}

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
export function cleanStack(stack: string): string {
  let lines = stack.split('\n');
  const firstFrame = lines.findIndex((line) => /^\s*at\s/.test(line));
  if (firstFrame > 0) lines = lines.slice(firstFrame);
  return lines
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

/** Type, message and stack of anything thrown or rejected. */
export function describeError(e: unknown): ErrorInfo {
  if (e !== null && typeof e === 'object') {
    const o = e as { name?: unknown; message?: unknown; stack?: unknown };
    const type = typeof o.name === 'string' && o.name ? o.name : 'Error';
    const message = typeof o.message === 'string' ? o.message : safeString(e);
    const stack = typeof o.stack === 'string' ? cleanStack(o.stack) : '';
    return { type, message, stack };
  }
  return { type: 'Error', message: typeof e === 'string' ? e : safeString(e), stack: '' };
}

/** Lets Node exit while an SDK timer is waiting (React Native timers have no `unref`). */
export function unref(timer: unknown): void {
  const t = timer as { unref?: () => void } | null;
  if (t && typeof t.unref === 'function') t.unref();
}
