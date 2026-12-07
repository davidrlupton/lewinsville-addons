"use client";
import { useEffect, useState } from "react";

/** "Guests tonight": one switch on Home. While it is on the cameras do not wake anyone and the lights do not wind
 *  down; the house switches it off by itself at 1 am (David, 2026-12-06: it has to be easy to find). */
export function Guests() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { fetch("/api/watch?guests=1").then((r) => r.json()).then((j) => setOn(j.guests === true)).catch(() => {}); }, []);
  if (on === null) return null;
  const flip = async () => {
    const next = !on; setOn(next);
    const r = await fetch("/api/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guests: next }) }).catch(() => null);
    if (!r?.ok) setOn(!next);
  };
  return (
    <button className="card flex w-full items-center justify-between p-4 text-left" role="switch" aria-checked={on} onClick={flip}>
      <span>
        <span className="block text-lg font-extrabold">Guests tonight</span>
        <span className="block text-sm text-ink-soft">{on ? "Cameras stay quiet and lights stay up until 1 am." : "Tap when people are coming over this evening."}</span>
      </span>
      <span className="relative h-8 w-14 shrink-0 rounded-full transition-colors duration-200" style={{ background: on ? "var(--leaf)" : "color-mix(in srgb, var(--ink) 18%, transparent)" }}>
        <span className="absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-transform duration-200" style={{ left: 4, transform: on ? "translateX(24px)" : "none" }} />
      </span>
    </button>
  );
}
