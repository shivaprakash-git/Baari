import { describe, expect, it } from 'vitest';
import { dict } from './dict';

const ALLOWED_LATIN_IN_HI = new Set(['Baari', 'SMS', 'PIN', 'QR']);
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const LATIN_WORD_RE = /[A-Za-z]+/g;

describe('i18n dictionary integrity', () => {
  const enKeys = Object.keys(dict.en) as Array<keyof typeof dict.en>;
  const hiKeys = Object.keys(dict.hi) as Array<keyof typeof dict.hi>;

  it('has identical keys in en and hi', () => {
    const missingInHi = enKeys.filter((k) => !(k in dict.hi));
    const missingInEn = hiKeys.filter((k) => !(k in dict.en));
    expect(missingInHi, `Missing in hi: ${missingInHi.join(', ')}`).toEqual([]);
    expect(missingInEn, `Missing in en: ${missingInEn.join(', ')}`).toEqual([]);
  });

  it('contains no empty or whitespace-only values in either language', () => {
    for (const key of enKeys) {
      expect(dict.en[key].trim().length, `Empty en value for ${key}`).toBeGreaterThan(0);
    }
    for (const key of hiKeys) {
      expect(dict.hi[key].trim().length, `Empty hi value for ${key}`).toBeGreaterThan(0);
    }
  });

  it('contains no Devanagari characters in en values', () => {
    const offenders = enKeys.filter((k) => DEVANAGARI_RE.test(dict.en[k]));
    expect(offenders, `Devanagari found in en keys: ${offenders.join(', ')}`).toEqual([]);
  });

  it('contains no Latin text in hi values except proper nouns (Baari, SMS, PIN, QR)', () => {
    const offenders: string[] = [];
    for (const key of hiKeys) {
      const words = dict.hi[key].match(LATIN_WORD_RE) ?? [];
      const bad = words.filter((w) => !ALLOWED_LATIN_IN_HI.has(w));
      if (bad.length > 0) {
        offenders.push(`${key}: ${bad.join(', ')}`);
      }
    }
    expect(offenders, `Unexpected Latin in hi values: ${offenders.join('; ')}`).toEqual([]);
  });
});
