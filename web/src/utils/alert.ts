let audioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

/**
 * Unlocks Web Audio on first user gesture and optionally requests browser
 * Notification permission so in-app alerts can chime & notify reliably.
 */
export async function allowDeviceAlerts(): Promise<{ sound: boolean; notifications: boolean }> {
  let sound = false;
  let notifications = false;

  const ctx = getAudioCtx();
  if (ctx) {
    try {
      if (ctx.state === 'suspended') await ctx.resume();
      sound = ctx.state === 'running';
    } catch {
      sound = false;
    }
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    try {
      if (Notification.permission === 'granted') {
        notifications = true;
      } else if (Notification.permission === 'default') {
        const perm = await Notification.requestPermission();
        notifications = perm === 'granted';
      }
    } catch {
      notifications = false;
    }
  }

  return { sound, notifications };
}

/** Synchronous gesture unlock for button taps before async navigation. */
export function unlockAlertAudio(): void {
  const ctx = getAudioCtx();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
}

/** Gentle two-note chime + short vibration + optional browser notification. */
export function triggerTurnAlert(urgent = false, notificationText?: { title: string; body: string }): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(urgent ? [160, 80, 200] : [120, 60, 120]);
    }
  } catch {
    /* ignore */
  }

  if (
    notificationText &&
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'granted'
  ) {
    try {
      new Notification(notificationText.title, {
        body: notificationText.body,
        icon: '/icon-192.svg',
      });
    } catch {
      /* ignore */
    }
  }

  const ctx = getAudioCtx();
  if (!ctx || ctx.state !== 'running') return;

  try {
    const now = ctx.currentTime;
    const notes = urgent ? [523.25, 659.25, 783.99] : [440, 554.37];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.3);
    });
  } catch {
    /* ignore */
  }
}
