/*
 * Session records: what one session did, sent in pieces. A session's ID is random, made when it
 * starts, and forgotten once the session is over and its last piece has arrived.
 */

import { clip, globalScope, isPlainObject, utf8Length, wholeNumber } from './util.js';

/** At most this many sessions wait on the device (the oldest go), and go in one request. */
export const MAX_SESSIONS = 20;
/** The first events of a session are listed; later ones only add to its total. */
export const MAX_SESSION_EVENTS = 500;
const MAX_SECONDS = 86400;

const SESSION_ID = /^[a-z0-9]{16}$/;
const ID_LENGTH = 16;
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** An event's name and the whole seconds since its session started. */
export type SessionEvent = [string, number];

/** A session waiting to be sent, or the running one (kept even when all of it has been sent). */
export interface Session {
  id: string;
  /** When it started, in milliseconds. */
  start: number;
  version: string;
  os?: string;
  /** Seconds in the foreground so far. */
  seconds: number;
  /** Events tracked so far, listed or not. */
  total: number;
  /** How many of its listed events ChartScout has. */
  from: number;
  /** The listed events after those. */
  events: SessionEvent[];
  /** The seconds and total ChartScout has; null until the first piece has arrived. */
  sent: { seconds: number; total: number } | null;
}

/** What one request holds of a session. */
export interface SessionPiece {
  session: Session;
  /** How many events of `session.events`, from its first on. */
  count: number;
  seconds: number;
  total: number;
  /** As it goes in the request. */
  json: Record<string, unknown>;
}

/** 16 random characters of a-z0-9, from nothing about the device. */
export function newSessionId(): string {
  let id = '';
  try {
    const crypto = globalScope.crypto;
    if (crypto && typeof crypto.getRandomValues === 'function') {
      for (const byte of crypto.getRandomValues(new Uint8Array(4 * ID_LENGTH)) as Uint8Array) {
        // 252 is 7 times 36: bytes from there on would make some characters likelier.
        if (byte < 252 && id.length < ID_LENGTH) id += ID_CHARS[byte % 36];
      }
    }
  } catch {
    // Math.random does too
  }
  while (id.length < ID_LENGTH) id += ID_CHARS[Math.floor(Math.random() * 36)];
  return id;
}

export function isSessionId(v: unknown): v is string {
  return typeof v === 'string' && SESSION_ID.test(v);
}

export function newSession(t: number, version: string, os: string | undefined): Session {
  const session: Session = { id: newSessionId(), start: t, version, seconds: 0, total: 0, from: 0, events: [], sent: null };
  if (os) session.os = os;
  return session;
}

export function addSessionSeconds(session: Session, seconds: number): void {
  session.seconds = Math.min(MAX_SECONDS, session.seconds + seconds);
}

export function addSessionEvent(session: Session, name: string, t: number): void {
  session.total += 1;
  if (session.from + session.events.length < MAX_SESSION_EVENTS) {
    session.events.push([name, Math.max(0, Math.floor((t - session.start) / 1000))]);
  }
}

/** Whether there is anything ChartScout doesn't have yet. */
export function hasNews(session: Session): boolean {
  const sent = session.sent;
  return !sent || session.events.length > 0 || session.seconds !== sent.seconds || session.total !== sent.total;
}

/**
 * The next piece of a session, with at most `maxEvents` events and `room` bytes of JSON; null
 * when it doesn't fit, or only without the events that are waiting.
 */
export function sessionPiece(
  session: Session,
  maxEvents: number,
  room: number,
  isoSeconds: (t: number) => string,
): { piece: SessionPiece; bytes: number } | null {
  const { seconds, total } = session;
  const json: Record<string, unknown> = { id: session.id, start: isoSeconds(session.start), version: session.version };
  if (session.os) json.os = session.os;
  json.seconds = seconds;
  json.total = total;
  json.from = session.from;
  json.events = [];
  let bytes = utf8Length(JSON.stringify(json));
  if (bytes > room) return null;
  const events: SessionEvent[] = [];
  for (const event of session.events) {
    const more = utf8Length(JSON.stringify(event)) + (events.length > 0 ? 1 : 0);
    if (events.length >= maxEvents || bytes + more > room) break;
    events.push(event);
    bytes += more;
  }
  if (events.length === 0 && session.events.length > 0) return null;
  json.events = events;
  return { piece: { session, count: events.length, seconds, total, json }, bytes };
}

/** ChartScout has this piece (or refused it for good): only what came after it is still to send. */
export function pieceDone(piece: SessionPiece): void {
  const session = piece.session;
  // Events tracked while the request was out are after the piece's own.
  session.events.splice(0, piece.count);
  session.from += piece.count;
  session.sent = { seconds: piece.seconds, total: piece.total };
}

/** A stored session, or null when it can't be one. */
export function readSession(v: unknown, isEventName: (name: unknown) => name is string): Session | null {
  if (!isPlainObject(v) || !isSessionId(v.id) || typeof v.version !== 'string') return null;
  if (typeof v.start !== 'number' || !isFinite(v.start) || Math.abs(v.start) > 8.64e15) return null;
  const from = Math.min(MAX_SESSION_EVENTS, wholeNumber(v.from));
  const events: SessionEvent[] = [];
  if (Array.isArray(v.events)) {
    for (const event of v.events) {
      if (from + events.length >= MAX_SESSION_EVENTS) break;
      if (Array.isArray(event) && isEventName(event[0])) events.push([event[0], wholeNumber(event[1])]);
    }
  }
  const session: Session = {
    id: v.id,
    start: v.start,
    version: v.version,
    seconds: Math.min(MAX_SECONDS, wholeNumber(v.seconds)),
    total: Math.max(wholeNumber(v.total), from + events.length),
    from,
    events,
    sent: isPlainObject(v.sent) ? { seconds: wholeNumber(v.sent.seconds), total: wholeNumber(v.sent.total) } : null,
  };
  if (typeof v.os === 'string' && v.os) session.os = clip(v.os, 32);
  return session;
}
