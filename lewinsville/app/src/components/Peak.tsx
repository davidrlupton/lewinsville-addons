"use client";
import { useEffect, useState } from "react";

type Plan = { on: boolean; start: string; end: string; battery: number | null };
const nice = (t: string) => { const [h, m] = t.split(":").map(Number); return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };

/** Dominion's Peak Time Rebates. When their alert arrives: set the hours, press the button. The house fills its
 *  batteries, runs from them for the event, and goes back to normal on its own. $1.25 for every kWh not bought. */
export function Peak() {
  const [p, setP] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => fetch("/api/peak").then(async (r) => { if (live && r.ok) setP(await r.json()); }).catch(() => {});
    load(); const t = setInterval(load, 30_000);
    return () => { live = false; clearInterval(t); };
  }, []);
  if (!p) return null;
  const send = async (body: Partial<Pick<Plan, "on" | "start" | "end">>) => {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/peak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (r.ok) setP(j); else setErr(j.error ?? "That did not work");
    } catch { setErr("Offline"); }
    setBusy(false);
  };
  const time = (key: "start" | "end", label: string) => (
    <label className="flex-1">
      <span className="label">{label}</span>
      <input type="time" step={900} value={p[key]} disabled={p.on || busy} onChange={(e) => e.target.value && void send({ [key]: e.target.value })}
        className="mt-1 w-full rounded-xl px-3 py-2 text-base font-bold" style={{ background: "var(--cream)", opacity: p.on ? .6 : 1 }} />
    </label>
  );
  return (
    <section className="card p-4">
      <h2 className="text-lg font-extrabold">Peak event</h2>
      <p className="mt-1 text-sm text-ink-soft">
        {p.on
          ? `On. The batteries fill up, then run the house from ${nice(p.start)} to ${nice(p.end)}. It switches itself off afterwards.`
          : "When Dominion says a peak event is coming, set its hours and press the button. They pay us for staying off the grid."}
      </p>
      <div className="mt-3 flex gap-3">{time("start", "From")}{time("end", "Until")}</div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="num text-sm text-ink-soft">{p.battery != null ? `Batteries ${p.battery}%` : ""}</span>
        <button className="rounded-full px-5 py-2.5 font-extrabold" disabled={busy} onClick={() => void send({ on: !p.on })}
          style={{ background: p.on ? "var(--cream)" : "var(--ink)", color: p.on ? "var(--ink)" : "var(--cream)", opacity: busy ? .6 : 1 }}>
          {p.on ? "Cancel" : "Get ready"}
        </button>
      </div>
      {err && <p className="mt-2 text-sm" style={{ color: "var(--saffron)" }}>{err}</p>}
    </section>
  );
}
