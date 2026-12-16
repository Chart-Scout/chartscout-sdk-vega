/** At most this many sessions wait on the device (the oldest go), and go in one request. */
export declare const MAX_SESSIONS = 20;
/** The first events of a session are listed; later ones only add to its total. */
export declare const MAX_SESSION_EVENTS = 500;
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
    sent: {
        seconds: number;
        total: number;
    } | null;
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
export declare function newSessionId(): string;
export declare function isSessionId(v: unknown): v is string;
export declare function newSession(t: number, version: string, os: string | undefined): Session;
export declare function addSessionSeconds(session: Session, seconds: number): void;
export declare function addSessionEvent(session: Session, name: string, t: number): void;
/** Whether there is anything ChartScout doesn't have yet. */
export declare function hasNews(session: Session): boolean;
/**
 * The next piece of a session, with at most `maxEvents` events and `room` bytes of JSON; null
 * when it doesn't fit, or only without the events that are waiting.
 */
export declare function sessionPiece(session: Session, maxEvents: number, room: number, isoSeconds: (t: number) => string): {
    piece: SessionPiece;
    bytes: number;
} | null;
/** ChartScout has this piece (or refused it for good): only what came after it is still to send. */
export declare function pieceDone(piece: SessionPiece): void;
/** A stored session, or null when it can't be one. */
export declare function readSession(v: unknown, isEventName: (name: unknown) => name is string): Session | null;
