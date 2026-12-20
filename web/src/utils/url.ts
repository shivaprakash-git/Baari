import { buildTurnNearSms } from '@shared/logic/index';
import type { Lang } from '@shared/types';

/**
 * Resolves the absolute public base URL used for QR codes and shareable links.
 * Uses VITE_PUBLIC_BASE_URL when set; otherwise falls back to window.location.origin.
 */
export function getPublicBaseUrl(): string {
  const configured = (import.meta.env.VITE_PUBLIC_BASE_URL as string | undefined)?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined') {
    return window.location.origin.replace(/\/+$/, '');
  }
  return '';
}

export function isLocalhostUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '::1';
  } catch {
    return false;
  }
}

export function buildJoinPath(queueId: string, joinKey?: string | null): string {
  const base = `/q/${encodeURIComponent(queueId)}/join`;
  return joinKey ? `${base}?k=${encodeURIComponent(joinKey)}` : base;
}

export function buildAbsoluteJoinUrl(queueId: string, joinKey?: string | null): string {
  return `${getPublicBaseUrl()}${buildJoinPath(queueId, joinKey)}`;
}

export function buildAbsoluteTokenUrl(tokenId: string): string {
  return `${getPublicBaseUrl()}/t/${encodeURIComponent(tokenId)}`;
}

export interface ContactLinks {
  telHref: string;
  smsHref: string;
  whatsappHref: string;
  message: string;
}

/**
 * Builds zero-API operator contact links (`tel:`, `sms:`, WhatsApp `wa.me`)
 * using the exact PRD turn-near templates in English or Hindi (Latin script).
 */
export function buildContactLinks(params: {
  phone: string;
  lang: Lang;
  tokenNumber: number;
  placeName: string;
  peopleAhead: number;
  tokenId: string;
}): ContactLinks {
  const e164 = params.phone.startsWith('+') ? params.phone : `+91${params.phone.replace(/\D/g, '')}`;
  const waDigits = e164.replace(/\D/g, '');
  const link = buildAbsoluteTokenUrl(params.tokenId);
  const message = buildTurnNearSms({
    lang: params.lang,
    tokenNumber: params.tokenNumber,
    place: params.placeName,
    peopleAhead: Math.max(0, params.peopleAhead),
    link,
  });
  const encoded = encodeURIComponent(message);
  return {
    telHref: `tel:${e164}`,
    smsHref: `sms:${e164}?body=${encoded}`,
    whatsappHref: `https://wa.me/${waDigits}?text=${encoded}`,
    message,
  };
}
