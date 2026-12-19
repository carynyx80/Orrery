/** Procedural Web Audio micro-sounds (§11.3). Zero audio assets; muted via localStorage "orrery_audio_muted". */
let ctx: AudioContext | null = null;

function isMuted(): boolean {
  try {
    return localStorage.getItem("orrery_audio_muted") === "1";
  } catch {
    return true;
  }
}

function audio(): AudioContext | null {
  if (typeof window === "undefined" || isMuted()) return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx ??= new Ctor();
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function tone(c: AudioContext, freq: number, type: OscillatorType, start: number, decay: number, peak: number, lowpass: number) {
  const osc = c.createOscillator();
  const filter = c.createBiquadFilter();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  filter.type = "lowpass";
  filter.frequency.value = lowpass;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + decay);
  osc.connect(filter).connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(start + decay + 0.02);
}

export function playEnterChord(): void {
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  tone(c, 220, "sine", t, 0.42, 0.06, 900);
  tone(c, 330, "triangle", t, 0.42, 0.04, 900);
}

export function playMechanicalTick(): void {
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  const len = Math.floor(c.sampleRate * 0.018);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const src = c.createBufferSource();
  src.buffer = buf;
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 1400;
  filter.Q.value = 6;
  const gain = c.createGain();
  gain.gain.value = 0.18;
  src.connect(filter).connect(gain).connect(c.destination);
  src.start(t);
}

export function playConfirmationChime(): void {
  const c = audio();
  if (!c) return;
  const t = c.currentTime;
  tone(c, 440, "sine", t, 0.26, 0.05, 2400);
  tone(c, 659.25, "sine", t + 0.12, 0.26, 0.05, 2400);
}
