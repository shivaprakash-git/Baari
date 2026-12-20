import type { ApiErrorBody, PublicWaitSpot, QueueEvent } from '@shared/types';
import { ApiError, type BaariApiClient } from './client';

const BASE_URL = (
  (import.meta.env.VITE_API_URL as string | undefined) ||
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  'http://127.0.0.1:3001'
).replace(/\/$/, '');

async function request<T>(path: string, init: RequestInit = {}, authToken?: string): Promise<T> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  if (authToken) {
    headers.authorization = `Bearer ${authToken}`;
  }

  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Network request failed.');
  }

  if (!res.ok) {
    let body: ApiErrorBody = { error: 'REQUEST_FAILED', message: `HTTP ${res.status}` };
    try {
      body = (await res.json()) as ApiErrorBody;
    } catch {
      /* fallback */
    }
    throw new ApiError(res.status, body.error, body.message);
  }

  return (await res.json()) as T;
}

export function createRealClient(): BaariApiClient {
  return {
    mode: 'real',
    createQueue(input) {
      return request('/queues', { method: 'POST', body: JSON.stringify(input) });
    },
    login(queueId, pin) {
      return request(`/queues/${encodeURIComponent(queueId)}/login`, {
        method: 'POST',
        body: JSON.stringify({ pin }),
      });
    },
    getQueue(queueId) {
      return request(`/queues/${encodeURIComponent(queueId)}`);
    },
    getOperatorQueue(queueId, operatorToken) {
      return request(`/queues/${encodeURIComponent(queueId)}`, {}, operatorToken);
    },
    getOperatorTokens(queueId, operatorToken) {
      return request(`/queues/${encodeURIComponent(queueId)}/tokens`, {}, operatorToken);
    },
    joinQueue(queueId, input) {
      return request(`/queues/${encodeURIComponent(queueId)}/tokens`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    issueToken(queueId, operatorToken, input) {
      return request(
        `/queues/${encodeURIComponent(queueId)}/tokens/issue`,
        { method: 'POST', body: JSON.stringify(input) },
        operatorToken
      );
    },
    getToken(tokenId) {
      return request(`/tokens/${encodeURIComponent(tokenId)}`);
    },
    callNext(queueId, operatorToken, version) {
      return request(
        `/queues/${encodeURIComponent(queueId)}/next`,
        { method: 'POST', body: JSON.stringify({ version }) },
        operatorToken
      );
    },
    markMissed(queueId, operatorToken, version) {
      return request(
        `/queues/${encodeURIComponent(queueId)}/missed`,
        { method: 'POST', body: JSON.stringify({ version }) },
        operatorToken
      );
    },
    recall(queueId, operatorToken, number, version) {
      return request(
        `/queues/${encodeURIComponent(queueId)}/recall`,
        { method: 'POST', body: JSON.stringify({ number, version }) },
        operatorToken
      );
    },
    setStatus(queueId, operatorToken, status, version, options) {
      return request(
        `/queues/${encodeURIComponent(queueId)}/status`,
        { method: 'POST', body: JSON.stringify({ status, version, ...(options ?? {}) }) },
        operatorToken
      );
    },
    coldCheck(queueId, operatorToken) {
      return request(
        `/queues/${encodeURIComponent(queueId)}/cold-check`,
        { method: 'POST' },
        operatorToken
      );
    },
    async getWaitSpots(queueId) {
      const res = await request<{ waitSpots: PublicWaitSpot[] }>(
        `/queues/${encodeURIComponent(queueId)}/waitspots`
      );
      return res.waitSpots;
    },
    async upsertWaitSpot(queueId, operatorToken, input) {
      const res = await request<{ waitSpot: PublicWaitSpot }>(
        `/queues/${encodeURIComponent(queueId)}/waitspots`,
        { method: 'POST', body: JSON.stringify(input) },
        operatorToken
      );
      return res.waitSpot;
    },
    async updateWaitSpot(queueId, operatorToken, spotId, input) {
      const res = await request<{ waitSpot: PublicWaitSpot }>(
        `/queues/${encodeURIComponent(queueId)}/waitspots/${encodeURIComponent(spotId)}`,
        { method: 'PATCH', body: JSON.stringify(input) },
        operatorToken
      );
      return res.waitSpot;
    },
    async deleteWaitSpot(queueId, operatorToken, spotId) {
      await request(
        `/queues/${encodeURIComponent(queueId)}/waitspots/${encodeURIComponent(spotId)}`,
        { method: 'DELETE' },
        operatorToken
      );
    },
    selectWaitSpot(tokenId, spotId, walkingMinutes) {
      return request(`/tokens/${encodeURIComponent(tokenId)}/waitspot`, {
        method: 'POST',
        body: JSON.stringify({ spotId, walkingMinutes }),
      });
    },
    acknowledgeCall(tokenId) {
      return request(`/tokens/${encodeURIComponent(tokenId)}/ack`, { method: 'POST' });
    },
    confirmArrival(tokenId) {
      return request(`/tokens/${encodeURIComponent(tokenId)}/arrive`, { method: 'POST' });
    },
    addBackupContact(tokenId, input) {
      return request(`/tokens/${encodeURIComponent(tokenId)}/backup-contacts`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    revokeBackupContact(tokenId, contactId) {
      return request(
        `/tokens/${encodeURIComponent(tokenId)}/backup-contacts/${encodeURIComponent(contactId)}`,
        { method: 'DELETE' }
      );
    },
    async getQueueEvents(queueId, operatorToken) {
      const res = await request<{ events: QueueEvent[] }>(
        `/queues/${encodeURIComponent(queueId)}/events`,
        {},
        operatorToken
      );
      return res.events;
    },
    getHandoverSummary(queueId, operatorToken) {
      return request(`/queues/${encodeURIComponent(queueId)}/handover`, {}, operatorToken);
    },
  };
}
