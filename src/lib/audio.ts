/* Web Audio klaxon — everything is synthesised, no audio files. */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let klaxon: number | null = null;

export function ensureAudio(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (!ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return false;
      ctx = new Ctor();
      master = ctx.createGain();
      master.gain.value = 0.7;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume();
    return true;
  } catch {
    ctx = null;
    master = null;
    return false;
  }
}

export function setVolume(v: number) {
  if (!ctx || !master) return;
  master.gain.setTargetAtTime(Math.max(0, Math.min(1, v)), ctx.currentTime, 0.03);
}

function tone(
  freq: number,
  at: number,
  dur: number,
  type: OscillatorType,
  peak: number,
  glideTo?: number,
) {
  if (!ctx || !master) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, at + dur);
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peak), at + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(gain);
  gain.connect(master);
  osc.start(at);
  osc.stop(at + dur + 0.06);
}

function burst() {
  if (!ctx) return;
  const t = ctx.currentTime + 0.02;
  tone(744, t, 0.13, "square", 0.2);
  tone(744, t + 0.17, 0.13, "square", 0.2);
  tone(744, t + 0.34, 0.16, "square", 0.22);
  tone(232, t + 0.5, 0.42, "sawtooth", 0.26, 158);
}

/** Looping three-pulse klaxon with a low growl underneath. */
export function startKlaxon() {
  if (!ensureAudio()) return;
  stopKlaxon();
  burst();
  klaxon = window.setInterval(burst, 950);
}

export function stopKlaxon() {
  if (klaxon !== null) {
    window.clearInterval(klaxon);
    klaxon = null;
  }
}

/** Short UI blip — countdown ticks and button presses. */
export function blip(freq = 1150, dur = 0.05, vol = 0.18) {
  if (!ensureAudio()) return;
  if (!ctx) return;
  tone(freq, ctx.currentTime + 0.01, dur, "square", vol);
}

/** Two-note confirmation when the interval is armed. */
export function chime() {
  if (!ensureAudio() || !ctx) return;
  const t = ctx.currentTime + 0.02;
  tone(660, t, 0.1, "triangle", 0.2);
  tone(990, t + 0.11, 0.16, "triangle", 0.2);
}
