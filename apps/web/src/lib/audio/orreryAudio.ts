/**
 * Procedural Web Audio for Orrery (spec §11.3). Zero audio files: every sound is synthesized
 * with OscillatorNode -> BiquadFilterNode -> GainNode. The AudioContext is only created inside
 * a user gesture (Enter Orrery, the audio toggle, or any action that calls a play* helper).
 *
 * Usage from any component:
 *   import { playMechanicalTick, playConfirmationChime } from "@/lib/audio/orreryAudio";
 */

export const AUDIO_MUTED_KEY = "orrery_audio_muted";
const MUTE_EVENT = "orrery:audio-muted";
const MASTER_GAIN = 0.16;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function isAudioMuted(): boolean {
  return storage()?.getItem(AUDIO_MUTED_KEY) === "1";
}

export function setAudioMuted(muted: boolean): void {
  storage()?.setItem(AUDIO_MUTED_KEY, muted ? "1" : "0");
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<boolean>(MUTE_EVENT, { detail: muted }));
  if (!muted) void unlockAudio();
}

/** Subscribe to mute changes (same tab via custom event, other tabs via storage event). */
export function subscribeAudioMuted(cb: (muted: boolean) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = (e: Event) => cb((e as CustomEvent<boolean>).detail);
  const onStorage = (e: StorageEvent) => {
    if (e.key === AUDIO_MUTED_KEY) cb(e.newValue === "1");
  };
  window.addEventListener(MUTE_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(MUTE_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = MASTER_GAIN;
    master.connect(ctx.destination);
  }
  return ctx;
}

/** Call from inside a click/keypress handler to satisfy autoplay policies. */
export async function unlockAudio(): Promise<boolean> {
  const c = getContext();
  if (!c) return false;
  if (c.state === "suspended") {
    try {
      await c.resume();
    } catch {
      return false;
    }
  }
  return c.state === "running";
}

function ready(): { c: AudioContext; out: GainNode } | null {
  if (isAudioMuted()) return null;
  const c = getContext();
  if (!c || !master) return null;
  if (c.state === "suspended") void c.resume();
  return { c, out: master };
}

function lowpass(c: AudioContext, freq: number, q = 0.7): BiquadFilterNode {
  const f = c.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function voice(c: AudioContext, dest: AudioNode, type: OscillatorType, freq: number, start: number, decay: number, peak: number) {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(peak, start + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, start + decay);
  osc.connect(g).connect(dest);
  osc.start(start);
  osc.stop(start + decay + 0.05);
}

/** Warm harmonic fifth: 220 Hz sine + 330 Hz triangle through a 900 Hz low-pass, 420 ms exponential decay. */
export function playEnterChord(): void {
  const r = ready();
  if (!r) return;
  const { c, out } = r;
  const f = lowpass(c, 900);
  f.connect(out);
  const t = c.currentTime + 0.01;
  voice(c, f, "sine", 220, t, 0.42, 0.9);
  voice(c, f, "triangle", 330, t, 0.42, 0.55);
}

/** Crisp 18 ms brass escapement click: filtered noise impulse centred at 1,400 Hz. */
export function playMechanicalTick(): void {
  const r = ready();
  if (!r) return;
  const { c, out } = r;
  const len = Math.max(1, Math.floor(c.sampleRate * 0.018));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1400;
  bp.Q.value = 6;
  const g = c.createGain();
  g.gain.value = 1.4;
  src.connect(bp).connect(g).connect(out);
  src.start();
}

/** Ascending two-tone harmonic 440 Hz -> 659.25 Hz, 260 ms decay per tone. */
export function playConfirmationChime(): void {
  const r = ready();
  if (!r) return;
  const { c, out } = r;
  const f = lowpass(c, 2400);
  f.connect(out);
  const t = c.currentTime + 0.01;
  voice(c, f, "sine", 440, t, 0.26, 0.7);
  voice(c, f, "sine", 659.25, t + 0.11, 0.26, 0.6);
}
