export const INTRO_SEEN_KEY = "orrery_intro_seen";
export const INTRO_REPLAY_EVENT = "orrery:replay-intro";

export function hasSeenIntro(): boolean {
  try {
    return localStorage.getItem(INTRO_SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markIntroSeen(): void {
  try {
    localStorage.setItem(INTRO_SEEN_KEY, "1");
  } catch {
    /* ignore */
  }
}

/** Replays the cinematic intro on the current page (used by the "Replay intro" links). */
export function replayIntro(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(INTRO_REPLAY_EVENT));
}
