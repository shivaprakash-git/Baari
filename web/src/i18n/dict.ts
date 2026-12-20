import { en, type Dictionary, type I18nKey } from './en';
import { hi } from './hi';

/** Full dictionary re-export for unit tests and build-time checks. */
export const dict = { en, hi } as const;
export type { Dictionary, I18nKey };
