let activeCtx: AudioContext | null = null;
let closeTimerId: number | null = null;

/**
 * Plays a gentle two-tone WebAudio chime when a Focus or Pomodoro block completes.
 * Fails silently if the WebAudio API is unavailable or blocked.
 */
export function playCompletionChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (closeTimerId !== null) {
      window.clearTimeout(closeTimerId);
      closeTimerId = null;
    }
    if (activeCtx) {
      void activeCtx.close().catch(() => {});
      activeCtx = null;
    }

    const ctx = new AudioCtx();
    activeCtx = ctx;
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.08, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playTone(587.33, 0, 0.28); // D5
    playTone(880.0, 0.14, 0.42); // A5

    closeTimerId = window.setTimeout(() => {
      closeTimerId = null;
      if (activeCtx === ctx) {
        activeCtx = null;
      }
      void ctx.close().catch(() => {});
    }, 800);
  } catch {
    // Ignore audio context errors in restricted environments.
  }
}
