"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { BlockHeartbeat } from "@/components/shell/Controls";
import { BRAND } from "@/config/brand";
import { playEnterChord, unlockAudio } from "@/lib/audio/orreryAudio";
import { hasSeenIntro, INTRO_REPLAY_EVENT, markIntroSeen } from "./introState";

const EASE = [0.22, 0.9, 0.24, 1] as const;
// Choreography (seconds): rings align 0–1.4, ticks + wordmark 1.4–2.6, heartbeat + CTA 2.6–4.4.
const T = { rings: 1.4, ticks: 1.4, name: 1.6, cta: 2.6, end: 4.4 };

const RINGS = [
  { r: 62, from: -140, planet: 5, delay: 0 },
  { r: 104, from: 115, planet: 6.5, delay: 0.08 },
  { r: 146, from: -85, planet: 4.5, delay: 0.16 },
];
const TICKS = Array.from({ length: 48 }, (_, i) => i);

function clearPrepaintCover() {
  if (typeof document !== "undefined") delete document.documentElement.dataset.intro;
}

/**
 * Framer-style cinematic intro (spec §11.3). Shown once per browser (localStorage "orrery_intro_seen"),
 * replayable via replayIntro(). Honors prefers-reduced-motion with a static welcome frame.
 */
export function OrreryIntro() {
  const reduce = useReducedMotion() ?? false;
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState(0);
  const enterRef = useRef<HTMLButtonElement>(null);
  const prevFocus = useRef<Element | null>(null);

  useEffect(() => {
    if (!hasSeenIntro()) setOpen(true);
    clearPrepaintCover();
    const onReplay = () => {
      setRun((r) => r + 1);
      setOpen(true);
    };
    window.addEventListener(INTRO_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(INTRO_REPLAY_EVENT, onReplay);
  }, []);

  const close = useCallback((withSound: boolean) => {
    markIntroSeen();
    if (withSound) void unlockAudio().then(() => playEnterChord());
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    prevFocus.current = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => enterRef.current?.focus({ preventScroll: true }), reduce ? 0 : T.cta * 1000 + 200);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
      if (prevFocus.current instanceof HTMLElement) prevFocus.current.focus({ preventScroll: true });
    };
  }, [open, reduce, close]);

  const d = (s: number) => (reduce ? 0 : s);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key={`intro-${run}`}
          role="dialog"
          aria-modal="true"
          aria-label={`Welcome to ${BRAND.name}`}
          className="fixed inset-0 z-[90] flex flex-col items-center justify-center overflow-hidden bg-bg px-6"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: reduce ? 0.01 : 0.5, ease: EASE } }}
        >
          <motion.button
            type="button"
            onClick={() => close(false)}
            className="absolute right-4 top-4 min-h-[44px] rounded-md px-4 text-sm text-muted transition hover:text-fg"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: d(0.3), duration: 0.4 }}
          >
            Skip
          </motion.button>

          <div className="relative aspect-square w-[min(78vw,380px)]">
            <svg viewBox="-170 -170 340 340" className="absolute inset-0 h-full w-full" aria-hidden>
              {/* meridian ticks */}
              {TICKS.map((i) => {
                const a = (i / TICKS.length) * Math.PI * 2;
                const major = i % 4 === 0;
                const r1 = 158;
                const r2 = major ? 168 : 163;
                return (
                  <motion.line
                    key={i}
                    x1={Math.cos(a) * r1}
                    y1={Math.sin(a) * r1}
                    x2={Math.cos(a) * r2}
                    y2={Math.sin(a) * r2}
                    stroke="var(--orrery-accent)"
                    strokeWidth={major ? 1.4 : 0.8}
                    initial={{ opacity: reduce ? 0.7 : 0 }}
                    animate={{ opacity: major ? 0.85 : 0.4 }}
                    transition={{ delay: d(T.ticks + (i / TICKS.length) * 0.7), duration: 0.3 }}
                  />
                );
              })}
              {/* meridian axis */}
              <motion.line
                x1={0}
                y1={-150}
                x2={0}
                y2={150}
                stroke="var(--orrery-accent)"
                strokeWidth={0.6}
                strokeDasharray="2 4"
                initial={{ opacity: reduce ? 0.5 : 0 }}
                animate={{ opacity: 0.5 }}
                transition={{ delay: d(T.ticks), duration: d(0.9), ease: EASE }}
              />
              {/* central body */}
              <motion.circle
                r={26}
                fill="none"
                stroke="var(--orrery-fg)"
                strokeWidth={0.6}
                initial={{ opacity: 0 }}
                animate={{ opacity: 0.4 }}
                transition={{ delay: d(1.0), duration: 0.6 }}
              />
            </svg>
            {/* rings rotating into alignment; planets end stacked on the meridian */}
            {RINGS.map((ring, i) => (
              <motion.div
                key={ring.r}
                className="absolute inset-0"
                initial={reduce ? { rotate: 0, opacity: 1 } : { rotate: ring.from, opacity: 0, scale: 0.92 }}
                animate={{ rotate: 0, opacity: 1, scale: 1 }}
                transition={{ duration: d(T.rings - ring.delay), delay: d(ring.delay), ease: EASE }}
                aria-hidden
              >
                <svg viewBox="-170 -170 340 340" className="h-full w-full">
                  <circle r={ring.r} fill="none" stroke="var(--orrery-accent)" strokeWidth={1.2} opacity={0.35 + i * 0.15} />
                  <circle cx={0} cy={-ring.r} r={ring.planet} fill={i === 1 ? "var(--orrery-accent)" : "var(--orrery-fg)"} />
                  {i === 2 && <circle cx={0} cy={ring.r} r={3} fill="var(--orrery-accent-2)" />}
                </svg>
              </motion.div>
            ))}
            <svg viewBox="-170 -170 340 340" className="absolute inset-0 h-full w-full" aria-hidden>
              <motion.circle
                r={18}
                fill="var(--orrery-fg)"
                initial={reduce ? { scale: 1 } : { scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ duration: d(0.8), delay: d(0.2), ease: EASE }}
              />
            </svg>
          </div>

          <motion.h1
            className="mt-8 font-display text-5xl text-fg sm:text-6xl"
            initial={reduce ? { opacity: 1, letterSpacing: "0.01em" } : { opacity: 0, letterSpacing: "0.32em", filter: "blur(6px)" }}
            animate={{ opacity: 1, letterSpacing: "0.01em", filter: "blur(0px)" }}
            transition={{ delay: d(T.name), duration: d(1.0), ease: EASE }}
          >
            {BRAND.name}
          </motion.h1>
          <motion.p
            className="mt-3 max-w-md text-center text-sm text-muted"
            initial={{ opacity: reduce ? 1 : 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: d(T.name + 0.5), duration: 0.6 }}
          >
            {BRAND.tagline}
          </motion.p>

          <motion.div
            className="mt-8 flex flex-col items-center gap-5"
            initial={reduce ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: d(T.cta), duration: d(T.end - T.cta - 0.8), ease: EASE }}
          >
            <button
              ref={enterRef}
              type="button"
              onClick={() => close(true)}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-accent px-7 text-sm font-semibold text-accent-fg transition hover:brightness-110"
            >
              Enter {BRAND.name}
            </button>
            <BlockHeartbeat />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
