/*
 * Cross-promotion: the promos and links in ChartScout's answers (read loosely: anything malformed
 * is left out), picking one by weight, choosing its image for a scale, and the shown/taps counts
 * that go in usage entries.
 */

import type { Promo, PromoImages } from './types.js';
import { hasOwn, isPlainObject, wholeNumber } from './util.js';

/** A promo id is its label in ChartScout: 1 to 100 characters. */
const MAX_PROMO_ID = 100;
/** At most this many promo ids per usage entry; past that, extra ids are dropped. */
const MAX_PROMO_IDS = 20;
/** The image scales ChartScout gives, smallest first. */
const SCALES: Array<keyof PromoImages> = ['1', '2', '4'];
/** The scale `promoImageUrl` uses when neither the app nor PixelRatio gives one. */
export const DEFAULT_SCALE = 2;

/** How often one promo was shown and tapped. */
export interface PromoCount {
  shown: number;
  taps: number;
}

/** Promo id to its counts, in a usage entry. */
export type PromoCounts = Record<string, PromoCount>;

export function isPromoId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_PROMO_ID && id !== '__proto__';
}

export function isScale(v: unknown): v is number {
  return typeof v === 'number' && isFinite(v) && v > 0;
}

/** Adds to a promo's counts, keeping at most 20 ids. False when the id was dropped. */
export function addPromoCount(counts: PromoCounts, id: string, shown: number, taps: number): boolean {
  if (hasOwn(counts, id)) {
    counts[id].shown += shown;
    counts[id].taps += taps;
    return true;
  }
  if (Object.keys(counts).length >= MAX_PROMO_IDS) return false;
  counts[id] = { shown, taps };
  return true;
}

/** A usage entry's stored promo counts, or undefined when there are none. */
export function readPromoCounts(v: unknown): PromoCounts | undefined {
  if (!isPlainObject(v)) return undefined;
  const counts: PromoCounts = {};
  for (const id of Object.keys(v)) {
    const c = v[id];
    if (!isPromoId(id) || !isPlainObject(c)) continue;
    const shown = wholeNumber(c.shown);
    const taps = wholeNumber(c.taps);
    if (shown + taps > 0) addPromoCount(counts, id, shown, taps);
  }
  return Object.keys(counts).length > 0 ? counts : undefined;
}

function size(v: unknown): number {
  return typeof v === 'number' && isFinite(v) && v > 0 ? v : 0;
}

/** One promo, or null when it can't be shown or counted (no id, no address or no image). */
function readPromo(v: unknown): Promo | null {
  if (!isPlainObject(v) || !isPromoId(v.id) || typeof v.url !== 'string' || !v.url.trim()) return null;
  const images: PromoImages = {};
  if (isPlainObject(v.images)) {
    for (const scale of SCALES) {
      const url = v.images[scale];
      if (typeof url === 'string' && url) images[scale] = url;
    }
  }
  if (Object.keys(images).length === 0) return null;
  return {
    id: v.id,
    url: v.url,
    weight: typeof v.weight === 'number' && isFinite(v.weight) ? v.weight : 1,
    width: size(v.width),
    height: size(v.height),
    images,
  };
}

/** The promos of an answer or of storage, in order; the first of a repeated id counts. */
export function readPromos(v: unknown): Promo[] {
  if (!Array.isArray(v)) return [];
  const out: Promo[] = [];
  const ids = new Set<string>();
  for (const item of v) {
    const promo = readPromo(item);
    if (promo && !ids.has(promo.id)) {
      ids.add(promo.id);
      out.push(promo);
    }
  }
  return out;
}

/** The links of an answer or of storage: name to address, text only. */
export function readLinks(v: unknown): Record<string, string> {
  const links: Record<string, string> = {};
  if (!isPlainObject(v)) return links;
  for (const name of Object.keys(v)) {
    const url = v[name];
    if (name && name !== '__proto__' && typeof url === 'string' && url) links[name] = url;
  }
  return links;
}

/** `promoRev` as text (an answer may give it as a number), or null when there is none. */
export function readPromoRev(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && isFinite(v)) return String(v);
  return null;
}

/** A copy the app can change without touching the SDK's own. */
export function copyPromo(promo: Promo): Promo {
  return { ...promo, images: { ...promo.images } };
}

/** One promo at random by weight (weights of 0 or less never), or null when none can be picked. */
export function pickByWeight(promos: Promo[], random: () => number): Promo | null {
  const eligible = promos.filter((p) => p.weight > 0);
  if (eligible.length === 0) return null;
  const total = eligible.reduce((sum, p) => sum + p.weight, 0);
  const r = random();
  let left = (typeof r === 'number' && r >= 0 && r < 1 ? r : 0) * total;
  for (const promo of eligible) {
    left -= promo.weight;
    if (left < 0) return promo;
  }
  return eligible[eligible.length - 1];
}

/**
 * The image address for a scale: that scale's if there is one, else the smallest larger one,
 * else the largest smaller one. Null when the promo has no image.
 */
export function imageUrlFor(promo: unknown, scale: number): string | null {
  if (!isPlainObject(promo) || !isPlainObject(promo.images)) return null;
  const images = promo.images;
  let smaller: string | null = null;
  for (const key of SCALES) {
    const url = images[key];
    if (typeof url !== 'string' || !url) continue;
    if (Number(key) >= scale) return url; // the exact scale, or the smallest larger one
    smaller = url; // the largest smaller one so far
  }
  return smaller;
}
