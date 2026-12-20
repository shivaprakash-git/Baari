/**
 * Single source of truth for Baari constants.
 * Imported by both `api` and `web` (via `@shared/config`).
 * MUST stay pure (zero Node.js imports) so Vite bundles cleanly for browsers.
 */
export const CONFIG = {
  /** Number of people ahead threshold that triggers a "Get ready" alert. */
  ALERT_WINDOW: 10,
  /** Default pace estimate when measured pace is unavailable (seconds per token). */
  DEFAULT_SECONDS_PER_TOKEN: 120,
  /** Outdoor temperature threshold (°C) for cold-night advisories. */
  COLD_THRESHOLD_C: 8,
  /** DynamoDB item time-to-live in hours from creation. */
  TTL_HOURS: 48,
  /** Patient token status polling interval in milliseconds. */
  POLL_TOKEN_MS: 10000,
  /** Operator console and live board polling interval in milliseconds. */
  POLL_OPERATOR_MS: 5000,
  /** Minutes before a WaitSpot availability reading is treated as stale/UNKNOWN. */
  WAITSPOT_STALE_MINUTES: 30,
  /** Maximum number of WaitSpots per queue. */
  MAX_WAIT_SPOTS: 5,
  /** Default WalkBack safety buffer (minutes) subtracted from conservative service window. */
  DEFAULT_SAFETY_BUFFER_MINUTES: 7,
  /** Default FairCall arrival grace period (minutes) after a token is called. */
  ARRIVAL_GRACE_MINUTES: 5,
  /** Maximum number of backup family contacts per token. */
  MAX_BACKUP_CONTACTS: 2,
} as const;

export const TTL_SECONDS = CONFIG.TTL_HOURS * 60 * 60;
export const SESSION_TTL_HOURS = 24;
export const CALL_NEXT_LOCK_MS = 1000;
