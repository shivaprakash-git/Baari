import { describe, expect, it } from 'vitest';
import { CONFIG, TTL_SECONDS } from './config.js';
import { isColdTemperature } from './weather.js';

describe('Phase 0 config baseline', () => {
  it('exposes the exact PRD constants', () => {
    expect(CONFIG.ALERT_WINDOW).toBe(10);
    expect(CONFIG.DEFAULT_SECONDS_PER_TOKEN).toBe(120);
    expect(CONFIG.COLD_THRESHOLD_C).toBe(8);
    expect(CONFIG.TTL_HOURS).toBe(48);
    expect(CONFIG.POLL_TOKEN_MS).toBe(10000);
    expect(CONFIG.POLL_OPERATOR_MS).toBe(5000);
    expect(TTL_SECONDS).toBe(48 * 3600);
  });

  it('flags temperatures at or below COLD_THRESHOLD_C', () => {
    expect(isColdTemperature(8)).toBe(true);
    expect(isColdTemperature(4.5)).toBe(true);
    expect(isColdTemperature(8.1)).toBe(false);
  });
});
