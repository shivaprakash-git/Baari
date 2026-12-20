import type { TokenView } from '@shared/types';

const TOKEN_MAP_KEY = 'baari:device-tokens';
const TOKEN_QUEUE_MAP_KEY = 'baari:token-queue-map';
const OP_SESSION_PREFIX = 'baari:op-session:';
const OP_JOINKEY_PREFIX = 'baari:op-joinkey:';
const TOKEN_CACHE_PREFIX = 'baari:token-cache:';

export function getDeviceTokenId(queueId: string): string | null {
  try {
    const raw = window.localStorage.getItem(TOKEN_MAP_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    return map[queueId] ?? null;
  } catch {
    return null;
  }
}

export function setDeviceTokenId(queueId: string, tokenId: string): void {
  try {
    const raw = window.localStorage.getItem(TOKEN_MAP_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[queueId] = tokenId;
    window.localStorage.setItem(TOKEN_MAP_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

export function setTokenQueueOrigin(tokenId: string, queueId: string, joinPath: string): void {
  try {
    const raw = window.localStorage.getItem(TOKEN_QUEUE_MAP_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, { queueId: string; joinPath: string }>) : {};
    map[tokenId] = { queueId, joinPath };
    window.localStorage.setItem(TOKEN_QUEUE_MAP_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

export function getTokenQueueOrigin(tokenId: string): { queueId: string; joinPath: string } | null {
  try {
    const raw = window.localStorage.getItem(TOKEN_QUEUE_MAP_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, { queueId: string; joinPath: string }>;
    return map[tokenId] ?? null;
  } catch {
    return null;
  }
}

export function getOperatorSession(queueId: string): string | null {
  try {
    return window.localStorage.getItem(`${OP_SESSION_PREFIX}${queueId}`);
  } catch {
    return null;
  }
}

export function setOperatorSession(queueId: string, token: string): void {
  try {
    window.localStorage.setItem(`${OP_SESSION_PREFIX}${queueId}`, token);
  } catch {
    /* ignore */
  }
}

export function clearOperatorSession(queueId: string): void {
  try {
    window.localStorage.removeItem(`${OP_SESSION_PREFIX}${queueId}`);
  } catch {
    /* ignore */
  }
}

export function setOperatorJoinKey(queueId: string, joinKey: string): void {
  try {
    window.localStorage.setItem(`${OP_JOINKEY_PREFIX}${queueId}`, joinKey);
  } catch {
    /* ignore */
  }
}

export function getOperatorJoinKey(queueId: string): string | null {
  try {
    return window.localStorage.getItem(`${OP_JOINKEY_PREFIX}${queueId}`);
  } catch {
    return null;
  }
}

export function saveCachedTokenView(tokenId: string, view: TokenView): void {
  try {
    window.localStorage.setItem(`${TOKEN_CACHE_PREFIX}${tokenId}`, JSON.stringify(view));
  } catch {
    /* ignore */
  }
}

export function loadCachedTokenView(tokenId: string): TokenView | null {
  try {
    const raw = window.localStorage.getItem(`${TOKEN_CACHE_PREFIX}${tokenId}`);
    if (!raw) return null;
    return JSON.parse(raw) as TokenView;
  } catch {
    return null;
  }
}
