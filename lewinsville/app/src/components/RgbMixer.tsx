"use client";
import { useRef, useState } from "react";
import type { Device } from "@/lib/house";

type RGB = [number, number, number];
const savedKey = "lhh-colours-v1";
const hex = (rgb: RGB) => "#" + rgb.map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase();
const parse = (s: string) => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)) as RGB;
const valid = /^#[0-9a-f]{6}$/i;

// Home Assistant reports hue and saturation separately from the 0–255 brightness.
export function rgbOf(d: Device): RGB {
  const [h, s] = Array.isArray(d.attrs.hs_color) ? d.attrs.hs_color : [0, 0];
  const v = typeof d.attrs.brightness === "number" ? d.attrs.brightness : 255;
  return [5, 3, 1].map(n => {
    const k = (n + h / 60) % 6;
    return Math.round(v * (1 - s / 100 * Math.max(0, Math.min(k, 4 - k, 1))));
  }) as RGB;
}

export function rgbCommand([r, g, b]: RGB) {
  const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
  if (!max) return { action: "turn_off" };
  const sector = !delta ? 0 : max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return { action: "set_color", hs: [(sector * 60 + 360) % 360, 100 * delta / max], brightness: max };
}

export function RgbMixer({ lights, name, call }: {
  lights: Device[]; name: string; call: (body: Record<string, unknown>) => Promise<boolean>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState("#FFFFFF");
  const [saved, setSaved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fine, setFine] = useState(false);   // the hex field and channel sliders, for whoever wants an exact colour
  const current = hex(rgbOf(lights[0]));
  const mixed = lights.some(d => hex(rgbOf(d)) !== current);
  const ok = valid.test(draft);
  const rgb = parse(ok ? draft : current);
  function open() {
    setDraft(current);
    setError("");
    setFine(false);
    try {
      const list = JSON.parse(localStorage.getItem(savedKey) || "[]");
      if (Array.isArray(list)) setSaved(list.filter(v => typeof v === "string" && valid.test(v)).slice(0, 6));
    } catch { setSaved([]); }
    dialog.current?.showModal();
  }
  function save() {
    const next = saved.includes(draft) ? saved.filter(s => s !== draft) : [draft, ...saved].slice(0, 6);
    try { localStorage.setItem(savedKey, JSON.stringify(next)); setSaved(next); setError(""); }
    catch { setError("Could not save on this device."); }
  }
  async function apply() {
    if (!ok || busy) return;
    setBusy(true);
    try {
      if (await call({ entity_ids: lights.map(d => d.id), ...rgbCommand(rgb) })) dialog.current?.close();
      else setError("Could not apply to every light. Check the lights and try again.");
    } catch { setError("Connection lost. Check the lights and try again."); }
    finally { setBusy(false); }
  }
  return <>
    <button className="rgb-open" onClick={open} aria-label={`More colours for ${name}`} aria-haspopup="dialog">
      <span style={{ background: mixed ? "linear-gradient(120deg,#ec927a,#8278ce)" : current }} />More colours
    </button>
    <dialog className="mixer" ref={dialog} aria-label={`More colours for ${name}`} onCancel={e => { if (busy) e.preventDefault(); }}>
      <fieldset disabled={busy} className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <h3 className="min-w-0 text-xl font-bold">{name}</h3>
          <button className="shrink-0 whitespace-nowrap p-2 font-bold" onClick={() => dialog.current?.close()}>Cancel</button>
        </div>
        <p className="text-sm text-ink-soft">{lights.length === 1 ? "1 light" : `${lights.length} lights`}{mixed && " · Starting with the first light’s colour"}</p>
        <div className="flex items-center gap-3">
          <input type="color" aria-label="Pick a colour" value={hex(rgb)} onChange={e => setDraft(e.target.value.toUpperCase())} />
          <button className="py-3 text-sm font-bold" disabled={!ok} onClick={save}>{saved.includes(draft) ? "Remove" : "Save"}</button>
        </div>
        {saved.length > 0 && <div className="flex flex-wrap gap-2">{saved.map(s =>
          <button key={s} className="chip" aria-label={`Use saved ${s}`} style={{ background: s }} onClick={() => setDraft(s)} />)}</div>}
        <button className="py-2 text-sm font-bold text-ink-soft" aria-expanded={fine} onClick={() => { if (fine && !ok) setDraft(hex(rgb)); setFine(!fine); }}>{fine ? "Hide exact colour" : "Exact colour"}</button>
        {fine && <>
          <label className="flex items-center gap-3 text-sm font-bold"><span className="w-14 shrink-0">Code</span>
            <input className="w-32 rounded-xl bg-cream p-3 text-center font-mono" aria-label="Hex colour" aria-invalid={!ok}
            value={draft} maxLength={7} onFocus={e => e.target.select()} onChange={e => setDraft("#" + e.target.value.replace(/^#/, "").toUpperCase().slice(0, 6))} />
          </label>
        {!ok && <p className="text-sm">Use six hex digits, like #FF8040.</p>}
        {["Red", "Green", "Blue"].map((channel, i) => {
          const colour = (value: number) => hex(rgb.map((v, j) => j === i ? value : v) as RGB);
          return <label key={channel} className="flex items-center gap-3 text-sm font-bold">
            <span className="w-14 shrink-0">{channel}</span>
            <input className="warmth min-w-0" type="range" min={0} max={255} value={rgb[i]}
              style={{ ["--track" as string]: `linear-gradient(90deg,${colour(0)},${colour(255)})` }}
              onChange={e => setDraft(colour(Number(e.target.value)))} />
            <span className="num w-8 text-right">{rgb[i]}</span>
          </label>;
        })}
        </>}
        {error && <p role="alert" className="text-sm">{error}</p>}
        <button disabled={!ok} className="w-full rounded-xl bg-ink py-3 font-bold text-cream disabled:opacity-50" onClick={apply}>
          {busy ? "Applying…" : ok && Math.max(...rgb) === 0 ? "Turn off" : "Apply colour"}
        </button>
      </fieldset>
    </dialog>
  </>;
}
