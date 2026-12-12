import type { Promo } from './types.js';
/** The scale `promoImageUrl` uses when neither the app nor PixelRatio gives one. */
export declare const DEFAULT_SCALE = 2;
/** How often one promo was shown and tapped. */
export interface PromoCount {
    shown: number;
    taps: number;
}
/** Promo id to its counts, in a usage entry. */
export type PromoCounts = Record<string, PromoCount>;
export declare function isPromoId(id: unknown): id is string;
export declare function isScale(v: unknown): v is number;
/** Adds to a promo's counts, keeping at most 20 ids. False when the id was dropped. */
export declare function addPromoCount(counts: PromoCounts, id: string, shown: number, taps: number): boolean;
/** A usage entry's stored promo counts, or undefined when there are none. */
export declare function readPromoCounts(v: unknown): PromoCounts | undefined;
/** The promos of an answer or of storage, in order; the first of a repeated id counts. */
export declare function readPromos(v: unknown): Promo[];
/** The links of an answer or of storage: name to address, text only. */
export declare function readLinks(v: unknown): Record<string, string>;
/** `promoRev` as text (an answer may give it as a number), or null when there is none. */
export declare function readPromoRev(v: unknown): string | null;
/** A copy the app can change without touching the SDK's own. */
export declare function copyPromo(promo: Promo): Promo;
/** One promo at random by weight (weights of 0 or less never), or null when none can be picked. */
export declare function pickByWeight(promos: Promo[], random: () => number): Promo | null;
/**
 * The image address for a scale: that scale's if there is one, else the smallest larger one,
 * else the largest smaller one. Null when the promo has no image.
 */
export declare function imageUrlFor(promo: unknown, scale: number): string | null;
