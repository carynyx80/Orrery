"use client";

import { useCallback, useEffect, useState } from "react";
import {
  isAudioMuted,
  playConfirmationChime,
  playEnterChord,
  playMechanicalTick,
  setAudioMuted,
  subscribeAudioMuted,
  unlockAudio,
} from "@/lib/audio/orreryAudio";

/** React binding for the procedural audio engine with a persisted mute state. */
export function useOrreryAudio() {
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    setMuted(isAudioMuted());
    return subscribeAudioMuted(setMuted);
  }, []);

  const toggleMuted = useCallback(() => {
    const next = !isAudioMuted();
    setAudioMuted(next);
    if (!next) {
      void unlockAudio().then(() => playMechanicalTick());
    }
  }, []);

  return { muted, toggleMuted, setMuted: setAudioMuted, unlock: unlockAudio, playEnterChord, playMechanicalTick, playConfirmationChime };
}
