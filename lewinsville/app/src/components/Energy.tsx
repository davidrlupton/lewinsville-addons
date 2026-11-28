"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Bucket, Energy as E, Range } from "@/lib/energy";
import { Segmented } from "./Segmented";
import { Peak } from "./Peak";

const RANGES: [Range, string][] = [["today", "Today"], ["week", "Week"], ["month", "Month"], ["year", "Year"]];
const kw = (w: number) => (Math.abs(w) >= 1000 ? `${(Math.abs(w) / 1000).toFixed(1)} kW` : `${Math.round(Math.abs(w))} W`);
const kwh = (v: number) => (v >= 100 ? Math.round(v).toString() : v.toFixed(1));
type Unit = "kwh" | "usd";
// Pratima thinks in dollars, David in kWh: the choice sticks per phone. Dollars need a rate from the add-on options.
const UNIT_KEY = "lhh-energy-unit";
const unitStore = {
  subscribe: (cb: () => void) => { window.addEventListener("storage", cb); window.addEventListener(UNIT_KEY, cb); return () => { window.removeEventListener("storage", cb); window.removeEventListener(UNIT_KEY, cb); }; },
  get: (): Unit => { try { return localStorage.getItem(UNIT_KEY) === "kwh" ? "kwh" : "usd"; } catch { return "usd"; } },
  set: (u: Unit) => { try { localStorage.setItem(UNIT_KEY, u); } catch {} window.dispatchEvent(new Event(UNIT_KEY)); },
};
/** Format kWh in the chosen unit: '12.3 kWh' or '$2.21'. */
const fmtE = (v: number, unit: Unit, rate: number | null) => (unit === "usd" && rate ? `$${((v * rate) / 100).toFixed(v * rate / 100 >= 100 ? 0 : 2)}` : `${kwh(v)} kWh`);
const SUN = "var(--marigold)", GRID = "var(--saffron)", SOLD = "var(--leaf)", BATT = "var(--peacock)", HOME = "var(--ink)", BOUGHT = "var(--ink-soft)";

/** The whole home first: live flow, then what the range added up to. Detail (per circuit, per cube) only for owners. */
export function Energy({ detail, peak = false }: { detail: boolean; peak?: boolean }) {
  const [range, setRange] = useState<Range>("today");
  const stored = useSyncExternalStore(unitStore.subscribe, unitStore.get, () => "usd" as Unit);
  const [e, setE] = useState<E | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => fetch(`/api/energy?range=${range}`).then(async (r) => { if (!live) return; if (r.ok) { setE(await r.json()); setErr(null); } else setErr("Energy data unavailable"); }).catch(() => live && setErr("Offline"));
    load(); const t = setInterval(load, 15_000);
    return () => { live = false; clearInterval(t); };
  }, [range]);

  if (err) return <div className="card p-4 text-sm opacity-70">{err}</div>;
  if (!e) return <div className="card p-6 text-center opacity-70">Adding it up…</div>;
  const rangeWord = { today: "so far today", week: "this week", month: "this month", year: "this year" }[e.range];
  const rate = e.totals.rateCents;
  const unit: Unit = rate ? stored : "kwh";
  const f = (v: number) => fmtE(v, unit, rate);

  return (
    <div className="space-y-5">
      <Flow live={e.live} />

      <section className="card p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-extrabold">Added up</h2>
          {rate != null && <Segmented value={unit} options={[["usd", "$"], ["kwh", "kWh"]] as const} onChange={unitStore.set} label="Show as" />}
        </div>
        <div className="my-3"><Segmented value={range} options={RANGES} onChange={setRange} size="md" label="Range" /></div>
        {e.totals.load === 0 && <p className="text-sm opacity-70">Nothing {rangeWord} yet.</p>}
        <div className="mt-3 grid grid-cols-4 gap-1 text-center">
          {([["Used", e.totals.load, HOME], ["Sun made", e.totals.solar, SUN], ["Bought", e.totals.gridIn, GRID], ["Sold", e.totals.gridOut, SOLD]] as const).map(([k, v, c]) => (
            <div key={k}><div className="display text-xl font-extrabold" style={{ color: c }}>{unit === "usd" ? f(v) : kwh(v)}</div><div className="label mt-0.5">{k}</div></div>
          ))}
        </div>
        <Where t={e.totals} f={f} />
        {e.totals.load > 0 && (
          <div className="mt-3 flex items-center justify-between rounded-xl px-3 py-2 text-sm" style={{ background: "var(--cream)" }}
            title={e.totals.rateCents != null ? `Net metering: a kWh sold cancels a kWh bought. Dollars at ${e.totals.rateCents}¢ per kWh, the average on recent bills.` : "Net metering: a kWh sold cancels a kWh bought."}>
            <span className="font-bold">{e.totals.net >= 0 ? "Net from Dominion" : "Net credit"}</span>
            <span className="num"><b>{kwh(Math.abs(e.totals.net))} kWh</b>{e.totals.cost != null && <span className="ml-2 opacity-70">≈ ${Math.abs(e.totals.cost).toFixed(2)}</span>}</span>
          </div>
        )}
        <Chart series={e.series} range={e.range} />
        {e.since && <div className="mt-2 text-xs text-ink-soft">Since {e.since}.</div>}
        {e.live.cubes < 2 && <div className="mt-2 text-xs text-ink-soft">Only one EP Cube is reporting, so these are half the house.</div>}
      </section>

      <Battery e={e} f={f} />

      {detail && <Circuits e={e} f={f} />}

      {detail && e.cubes.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-extrabold">By system</h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {e.cubes.map((c) => (
              <div key={c.name} className="card p-3 text-sm">
                <div className="flex items-center justify-between"><span className="font-bold">{c.name}</span>{c.soc != null && <span className="text-xs font-bold" style={{ color: BATT }}>battery {c.soc}%</span>}</div>
                <div className="num mt-1 grid grid-cols-3 gap-x-3 gap-y-0.5 text-xs text-ink-soft">
                  <span>Used {f(c.load)}</span><span>Sun {f(c.solar)}</span><span>Charged {f(c.battIn)}</span>
                  <span>Bought {f(c.gridIn)}</span><span style={{ color: SOLD }}>Sold {f(c.gridOut)}</span><span>Gave back {f(c.battOut)}</span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {peak && <Peak />}
    </div>
  );
}

/** The two sums nobody can do in their head: where the home's energy came from, and where the sun's went.
 *  The battery sits in both, which is why "sun made" can beat "used" on a day we still bought from the grid. */
function Where({ t, f }: { t: E["totals"]; f: (v: number) => string }) {
  const rows: [string, number, string | null, [string, number, string][]][] = [
    ["Home used", t.load, t.selfPct != null ? `our own ${t.selfPct}%` : null, [["from the sun", Math.max(0, t.load - t.gridIn - t.battOut), SUN], ["from the battery", t.battOut, BATT], ["bought", t.gridIn, GRID]]],
    ["Sun made", t.solar, null, [["to the home", Math.max(0, t.solar - t.battIn - t.gridOut), SUN], ["into the battery", t.battIn, BATT], ["sold", t.gridOut, SOLD]]],
  ];
  return (
    <div className="mt-4 space-y-3">
      {rows.map(([label, total, note, parts]) => total > 0 && (
        <div key={label}>
          <div className="flex items-baseline justify-between text-xs"><span className="font-bold">{label} <span className="num">{f(total)}</span></span>{note && <span className="num font-bold text-ink-soft">{note}</span>}</div>
          <div className="mt-1 flex h-2 overflow-hidden rounded-full" style={{ background: "var(--cream)" }}>
            {parts.map(([k, v, c]) => <div key={k} style={{ width: `${Math.min(100, (v / total) * 100)}%`, background: c }} />)}
          </div>
          <div className="num mt-1 flex flex-wrap gap-x-3 text-[11px] text-ink-soft">
            {parts.map(([k, v, c]) => <span key={k}><i className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: c }} />{k} <b>{f(v)}</b></span>)}
          </div>
        </div>
      ))}
    </div>
  );
}

function Node({ label, value, sub, color, big }: { label: string; value: string; sub: string; color: string; big?: boolean }) {
  return (
    <div className={`card flex flex-col justify-center ${big ? "p-4" : "px-3 py-2"}`}>
      <div className="label">{label}</div>
      <div className={`display whitespace-nowrap font-extrabold leading-tight ${big ? "text-[1.75rem]" : "text-lg"}`} style={{ color }}>{value}</div>
      <div className="text-[11px] text-ink-soft">{sub}</div>
    </div>
  );
}

/** Right now: sun, grid and battery on the left, each with a moving line into (or out of) the home. */
function Flow({ live }: { live: E["live"] }) {
  const buying = live.grid > 0, selling = live.grid < 0;
  const charging = live.battery > 50, giving = live.battery < -50;
  const width = (w: number) => 1.5 + Math.min(6, (Math.abs(w) / 4000) * 6);
  const line = (y: number, active: boolean, out: boolean, color: string, w: number) => (
    <path d={`M0,${y} C50,${y} 50,50 100,50`} fill="none" stroke={color} strokeWidth={width(w)} vectorEffect="non-scaling-stroke" className={`flow-line${!active ? " idle" : out ? " rev" : ""}`} />
  );
  return (
    <section className="grid grid-cols-[1fr_minmax(2.5rem,1fr)_1.25fr] items-stretch gap-0">
      <div className="flex flex-col gap-2">
        <Node label="Sun" value={kw(live.solar)} sub={live.solar > 50 ? "making" : "resting"} color={SUN} />
        <Node label="Grid" value={kw(live.grid)} sub={buying ? "buying" : selling ? "selling" : "quiet"} color={GRID} />
        <Node label="Battery" value={live.soc != null ? `${live.soc}%` : "–"} sub={charging ? `charging ${kw(live.battery)}` : giving ? `giving ${kw(live.battery)}` : "holding"} color={BATT} />
      </div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full" aria-hidden>
        {line(17, live.solar > 50, false, SUN, live.solar)}
        {line(50, buying || selling, selling, GRID, live.grid)}
        {line(83, charging || giving, charging, BATT, live.battery)}
      </svg>
      <Node label="Home" value={kw(live.load)} sub="now" color={HOME} big />
    </section>
  );
}

/** Bars of what the house used (gold = our own, grey = bought) with a thin line for what the sun made; below the axis, what went back to the grid. */
function Chart({ series, range }: { series: Bucket[]; range: Range }) {
  const max = Math.max(0.1, ...series.map((s) => Math.max(s.load, s.solar)));
  const maxOut = Math.max(0.1, ...series.map((s) => s.gridOut));
  const anySold = series.some((s) => s.gridOut > 0);
  const n = series.length;
  const nowIdx = range === "today" ? series.filter((s) => s.has).length : n;
  const ticks = range === "today" ? [0, 6, 12, 18] : range === "week" ? series.map((_, i) => i) : range === "month" ? series.map((_, i) => i).filter((i) => i % 7 === n % 7 - 1 || i === n - 1) : series.map((_, i) => i);
  const pts = series.slice(0, nowIdx).map((s, i) => `${i + 0.5},${100 - (s.solar / max) * 100}`).join(" ");
  return (
    <div className="mt-4">
      <div className="relative h-28">
        <div className="flex h-full items-end gap-[2px]">
          {series.map((s, i) => {
            const self = Math.max(0, s.load - s.gridIn), bought = Math.min(s.load, s.gridIn);
            return (
              <div key={s.t} className="flex h-full flex-1 flex-col justify-end" style={{ opacity: i >= nowIdx ? .35 : 1 }} title={`${s.label}: used ${s.load} kWh (${self.toFixed(1)} ours, ${bought.toFixed(1)} bought), sun ${s.solar} kWh, sold ${s.gridOut} kWh`}>
                <div style={{ height: `${(self / max) * 100}%`, background: SUN, borderRadius: "2px 2px 0 0" }} />
                <div style={{ height: `${(bought / max) * 100}%`, background: BOUGHT, opacity: .45, borderRadius: self > 0 ? 0 : "2px 2px 0 0" }} />
              </div>
            );
          })}
        </div>
        <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          <polyline points={pts} fill="none" stroke="var(--ink)" strokeWidth={1.5} strokeOpacity={.55} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
      </div>
      {anySold && (
        <div className="flex h-7 items-start gap-[2px]" style={{ borderTop: "1px solid var(--ink)" }} aria-label="Sold back to the grid">
          {series.map((s, i) => (
            <div key={s.t} className="flex-1" style={{ height: `${(s.gridOut / maxOut) * 100}%`, background: SOLD, opacity: i >= nowIdx ? .25 : .85, borderRadius: "0 0 2px 2px" }} title={`${s.label}: sold ${s.gridOut} kWh`} />
          ))}
        </div>
      )}
      <div className="relative mt-1 h-4 text-[10px] font-bold text-ink-soft">
        {ticks.map((i) => <span key={i} className={`absolute ${i === 0 ? "" : i === n - 1 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${((i + (i === 0 ? 0 : i === n - 1 ? 1 : 0.5)) / n) * 100}%` }}>{series[i].label}</span>)}
      </div>
      <div className="mt-1 flex gap-3 text-[10px] font-bold text-ink-soft">
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: SUN }} />our own</span>
        <span><i className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: BOUGHT, opacity: .45 }} />bought</span>
        <span><i className="mr-1 inline-block w-3 border-t border-dashed align-middle" style={{ borderColor: "var(--ink)" }} />sun made</span>
        {anySold && <span><i className="mr-1 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: SOLD, opacity: .85 }} />sold</span>}
      </div>
    </div>
  );
}

/** Battery: level now, what it did over the range, and how it rose and fell. */
function Battery({ e, f }: { e: E; f: (v: number) => string }) {
  const soc = e.live.soc;
  const pts = e.series.filter((s) => s.soc != null);
  const n = e.series.length;
  const line = pts.map((s) => `${e.series.indexOf(s) + 0.5},${100 - (s.soc ?? 0)}`).join(" ");
  return (
    <section className="card p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-extrabold">Battery</h2>
        <div className="display text-2xl font-extrabold" style={{ color: BATT }}>{soc != null ? `${soc}%` : "–"}</div>
      </div>
      <div className="mt-2 h-3 overflow-hidden rounded-full" style={{ background: "var(--cream)" }}><div className="h-full rounded-full" style={{ width: `${soc ?? 0}%`, background: BATT }} /></div>
      <div className="num mt-2 flex justify-between text-xs text-ink-soft"><span>Charged <b>{f(e.totals.battIn)}</b></span><span>Gave back <b>{f(e.totals.battOut)}</b></span></div>
      {pts.length > 1 && (
        <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" className="mt-2 h-12 w-full" aria-hidden>
          <line x1={0} x2={n} y1={50} y2={50} stroke="var(--ink)" strokeOpacity={.12} strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          <polyline points={line} fill="none" stroke={BATT} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
      )}
    </section>
  );
}

/** Owners: every circuit on both SPAN panels, by energy used or by what is drawing now. */
function Circuits({ e, f }: { e: E; f: (v: number) => string }) {
  const [by, setBy] = useState<"kwh" | "watts">("kwh");
  const [all, setAll] = useState(false);
  const rows = [...e.circuits].sort((a, b) => b[by] - a[by] || b.kwh - a.kwh).filter((c) => c[by] > 0);
  const max = Math.max(0.01, ...rows.map((c) => c[by]));
  const shown = all ? rows : rows.slice(0, 10);
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lg font-extrabold">By circuit</h2>
        <Segmented value={by} options={[["kwh", "Energy"], ["watts", "Right now"]] as const} onChange={setBy} label="Sort circuits by" />
      </div>
      <div className="card p-3">
        {shown.map((c) => (
          <div key={c.id} className="py-1.5">
            <div className="flex items-center justify-between text-sm">
              <span className="truncate font-bold">{c.name}<span className="label ml-2 opacity-70">{c.panel}</span></span>
              <span className="num shrink-0 pl-2">{by === "kwh" ? f(c.kwh) : kw(c.watts)}<span className="ml-2 text-xs opacity-50">{by === "kwh" ? kw(c.watts) : f(c.kwh)}</span></span>
            </div>
            <div className="mt-1 h-1.5 rounded-full" style={{ background: "var(--cream)" }}><div className="h-1.5 rounded-full" style={{ width: `${(c[by] / max) * 100}%`, background: by === "kwh" ? SUN : GRID }} /></div>
          </div>
        ))}
        {rows.length === 0 && <div className="text-sm text-ink-soft">Nothing yet.</div>}
        {rows.length > 10 && <button className="mt-2 text-xs font-bold text-ink-soft" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
      </div>
    </section>
  );
}
