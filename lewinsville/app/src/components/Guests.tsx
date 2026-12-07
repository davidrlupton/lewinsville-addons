"use client";
import { useEffect, useState } from "react";

/** "Guests tonight": a small switch in the header, beside the look button (David, 2026-12-07: the full-width card
 *  was "huge and obnoxious"). While it is on the cameras do not wake anyone and the lights do not wind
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
    <button className="card flex h-10 items-center gap-2 px-3 text-sm font-bold transition-colors duration-200" role="switch" aria-checked={on} aria-label="Guests tonight"
      title={on ? "Guests tonight is on: cameras stay quiet and lights stay up until 1 am" : "Tap when people are coming over this evening"}
      style={on ? { background: "var(--leaf)", color: "#fff" } : undefined} onClick={flip}>
      <span className="h-2 w-2 rounded-full" style={{ background: on ? "#fff" : "color-mix(in srgb, var(--ink) 30%, transparent)" }} />
      Guests
    </button>
  );
}
