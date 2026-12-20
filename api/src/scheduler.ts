import { CONFIG } from './config.js';
import type { BaariStore } from './db.js';
import { createSmsSenderFromEnv, type SmsSender } from './sms.js';
import { createStore } from './storeFactory.js';
import { createOpenMeteoWeatherClient, type WeatherClient } from './weather.js';

export interface ColdNightSchedulerDeps {
  store: BaariStore;
  weather: WeatherClient;
  sms: SmsSender;
  nowFn?: () => Date;
}

export interface ColdNightSchedulerResult {
  ok: boolean;
  thresholdC: number;
  checkedQueues: number;
  coldQueues: number;
  notifiedOperators: number;
  failedQueues: number;
}

/**
 * Core EventBridge cold-night check loop.
 * - Iterates open queues with coordinates.
 * - Evaluates next 14 hours of Open-Meteo forecast against COLD_THRESHOLD_C (8 °C).
 * - Marks coldNight atomically once-only and notifies operator phone via SMS adapter.
 * - Isolates per-queue errors so one failing queue never aborts remaining queues.
 * - Logs structured metadata without PII.
 */
export async function runColdNightCheck(
  deps: ColdNightSchedulerDeps
): Promise<ColdNightSchedulerResult> {
  const nowIso = (deps.nowFn ?? (() => new Date()))().toISOString();
  const queues = await deps.store.listOpenQueuesWithLocation();

  let coldQueues = 0;
  let notifiedOperators = 0;
  let failedQueues = 0;

  for (const q of queues) {
    if (typeof q.lat !== 'number' || typeof q.lon !== 'number') continue;
    try {
      const snap = await deps.weather.getForecastLowC(q.lat, q.lon);
      if (!snap.isColdNight) continue;
      coldQueues += 1;
      const shouldNotify = await deps.store.markColdNight(q.queueId, snap.lowC, nowIso);
      if (shouldNotify && q.operatorPhone) {
        try {
          await deps.sms.send({
            to: q.operatorPhone,
            body: `Baari: Cold night (${snap.lowC} C) at ${q.name}. Consider opening the queue early.`,
          });
          notifiedOperators += 1;
        } catch (smsErr) {
          console.log(
            JSON.stringify({
              ts: nowIso,
              level: 'warn',
              event: 'cold_night_sms_failed',
              queueId: q.queueId,
              reason: smsErr instanceof Error ? smsErr.message : 'unknown',
            })
          );
        }
      }
    } catch (err) {
      failedQueues += 1;
      console.log(
        JSON.stringify({
          ts: nowIso,
          level: 'warn',
          event: 'cold_night_queue_failed',
          queueId: q.queueId,
          reason: err instanceof Error ? err.message : 'unknown',
        })
      );
    }
  }

  console.log(
    JSON.stringify({
      ts: nowIso,
      level: 'info',
      event: 'cold_night_scheduler_done',
      checkedQueues: queues.length,
      coldQueues,
      notifiedOperators,
      failedQueues,
    })
  );

  return {
    ok: failedQueues === 0,
    thresholdC: CONFIG.COLD_THRESHOLD_C,
    checkedQueues: queues.length,
    coldQueues,
    notifiedOperators,
    failedQueues,
  };
}

let cachedDeps: ColdNightSchedulerDeps | null = null;

function getDefaultSchedulerDeps(): ColdNightSchedulerDeps {
  if (!cachedDeps) {
    cachedDeps = {
      store: createStore(),
      weather: createOpenMeteoWeatherClient(),
      sms: createSmsSenderFromEnv(),
    };
  }
  return cachedDeps;
}

import { createBaari3Store } from './store3Dynamo.js';

const defaultStore3 = createBaari3Store();

/**
 * EventBridge scheduler Lambda entry point.
 * Supports two schedules on a single function to minimise infrastructure cost:
 * - { mode: 'cold-night' }      -> hourly 16:00–23:00 IST (cron(30 10-17 * * ? *) UTC)
 * - { mode: 'pulse-freshness' } -> every 15 minutes (rate(15 minutes))
 */
export async function handler(event?: { mode?: 'cold-night' | 'pulse-freshness' }) {
  if (event?.mode === 'pulse-freshness') {
    const refreshed = await defaultStore3.refreshAllPulseSnapshots(new Date());
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'info',
        event: 'pulse_freshness_refreshed',
        hospitalsRefreshed: refreshed,
      })
    );
    return {
      ok: true,
      mode: 'pulse-freshness',
      hospitalsRefreshed: refreshed,
      thresholdC: CONFIG.COLD_THRESHOLD_C,
      checkedQueues: 0,
      coldQueues: 0,
      notifiedOperators: 0,
      failedQueues: 0,
    };
  }
  return runColdNightCheck(getDefaultSchedulerDeps());
}
