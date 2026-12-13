"use client";
import { isRoomFan, supportsColor, type Device, type House, type Room } from "@/lib/house";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useHouse } from "@/components/useHouse";
import { ClimateCard, DeviceTile, FLOOR_COLOR, GroupLights, MediaCard } from "@/components/Tiles";
import { Icon, type IconName } from "@/components/Icons";
import { Chat } from "@/components/Chat";
import { Entertain } from "@/components/Entertain";
import { Energy } from "@/components/Energy";
import { Sounds } from "@/components/Sounds";
import { Log } from "@/components/Log";
import { Watch } from "@/components/Watch";
import { Guests } from "@/components/Guests";
import { People } from "@/components/People";

const TABS: readonly (readonly [string, string, IconName])[] = [["home", "Home", "home"], ["rooms", "Rooms", "rooms"], ["energy", "Energy", "energy"], ["climate", "Climate", "climate"], ["talk", "Talk", "talk"]];
type Tab = (typeof TABS)[number][0];
type Theme = "festival" | "slate";
function readSavedTheme(): Theme | null { try { const t = localStorage.getItem("lhh-theme"); return t === "slate" || t === "festival" ? t : null; } catch { return null; } }
function subscribeTheme(cb: () => void) { window.addEventListener("lhh-theme", cb); window.addEventListener("storage", cb); return () => { window.removeEventListener("lhh-theme", cb); window.removeEventListener("storage", cb); }; }
// The status bar matches the page background of the look in use, one colour per scheme.
const TOP: Record<Theme, [string, string]> = { festival: ["#fff6e9", "#15102b"], slate: ["#f2f3f5", "#0e1013"] };

// The whole primary suite as one room, pinned at the top of Rooms (David, 2026-10-31).
const SUITE = ["primary_bedroom", "primary_bath", "primary_closet", "primary_water_closet"];
// The bedroom's four things come first, full width, in the order the family uses them: lights, shades, fan, climate.
// Bath, closet and water closet follow as one "Bathroom" block of half-width tiles (David, 2026-11-28).
const BEDROOM_ORDER = ["light", "cover", "fan", "climate"];
const BEDROOM_NAME: Record<string, string> = { light: "Lights", cover: "Shades", fan: "Fan" };
function suite(house: House): { room: Room; bedroom: Device[]; bath: Device[] } {
  const parts = house.rooms.filter((r) => SUITE.includes(r.id));
  const order = (d: Device) => (BEDROOM_ORDER.indexOf(d.domain) + 1) || 9;
  const bedroom = parts.filter((r) => r.id === "primary_bedroom").flatMap((r) => r.devices).sort((a, b) => order(a) - order(b))
    .map((d) => ({ ...d, name: BEDROOM_NAME[d.domain] ?? d.name }));
  const bath = SUITE.slice(1).flatMap((id) => parts.filter((r) => r.id === id)).flatMap((r) => {
    const label = r.name.replace(/^Primary ?/, "");
    return r.devices.map((d) => ({ ...d, name: r.id === "primary_bath" ? d.name : d.name === "Light" ? label : d.name === "Fan" ? "Vent Fan" : `${label} ${d.name}` }));
  });
  return { room: { id: "primary_suite", name: "Primary Suite", floor: "Second Floor", devices: [...bedroom, ...bath] }, bedroom, bath };
}

export default function Page() {
  const { house, me, error, call, blocked } = useHouse();
  const [tab, setTab] = useState<Tab>("home");
  const [room, setRoom] = useState<string | null>(null);
  const [pop, setPop] = useState(false);    // the list slides in from the left only when returning from a room
  const goRoom = (id: string) => { setPop(false); setRoom(id); };
  const backToRooms = () => { setPop(true); setRoom(null); };
  const [armed, setArmed] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [shades, setShades] = useState(false);   // the all-shades screen, reached from the Shades card on Home
  // The look: the person's default from the server, overridden by whatever they last picked on this device.
  const saved = useSyncExternalStore(subscribeTheme, readSavedTheme, () => null);
  const theme: Theme | null = saved ?? me?.theme ?? null;
  useEffect(() => {
    if (!theme) return;
    document.documentElement.dataset.theme = theme;
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", TOP[theme][m.media.includes("dark") ? 1 : 0]));
  }, [theme]);
  const setTheme = (t: Theme) => { try { localStorage.setItem("lhh-theme", t); } catch {} window.dispatchEvent(new Event("lhh-theme")); };
  const confirmThen = (key: string, fn: () => void) => {
    if (armed === key) { setArmed(null); fn(); return; }
    setArmed(key); setTimeout(() => setArmed((a) => (a === key ? null : a)), 3000);
  };
  // Problems surface as a toast above the tab bar; a lost connection stays up until it is back.
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    if (!error || error === "Reconnecting…") return;
    const t = setTimeout(() => setDismissed(error), 3500);
    return () => clearTimeout(t);
  }, [error]);
  const toast = error && dismissed !== error ? error : null;

  const all = useMemo(() => house?.rooms.flatMap((r) => r.devices) ?? [], [house]);
  const lightsOn = all.filter((d) => d.domain === "light" && d.state === "on");
  const fansOn = all.filter(d => isRoomFan(d) && d.state === "on");
  const active = [...fansOn, ...lightsOn.filter(supportsColor), ...lightsOn.filter(d => !supportsColor(d))];
  const covers = all.filter((d) => d.domain === "cover");
  const climates = all.filter((d) => d.domain === "climate");
  const media = all.filter((d) => d.domain === "media_player" && d.state === "playing");
  const tabIndex = Math.max(0, TABS.findIndex(([k]) => k === tab));
  const ring = (key: string) => (armed === key ? { boxShadow: "0 0 0 3px var(--ink)" } : undefined);
  const shadeButtons = (
    <div className="grid grid-cols-3 gap-2 font-bold">
      <button className="rounded-2xl bg-sky/25 py-3" style={ring("open")} onClick={() => confirmThen("open", () => call({ entity_ids: covers.map((c) => c.id), action: "open" }))}>{armed === "open" ? "Tap again" : "Open all"}</button>
      <button className="rounded-2xl bg-ink/10 py-3" style={ring("half")} onClick={() => confirmThen("half", () => call({ entity_ids: covers.filter((c) => c.id !== "cover.living_room_shade").map((c) => c.id), action: "set_position", value: 50 }))}>{armed === "half" ? "Tap again" : "Halfway"}</button>
      <button className="rounded-2xl bg-indigo/25 py-3" style={ring("close")} onClick={() => confirmThen("close", () => call({ entity_ids: covers.map((c) => c.id), action: "close" }))}>{armed === "close" ? "Tap again" : "Close all"}</button>
    </div>
  );

  // Turned away: paused by an owner, or a wifi-only person who is not in the house. One screen, one button.
  if (blocked) return (
    <div className="enter mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center px-4 text-center">
      <div className="label mb-2">Lewinsville</div>
      <h1 className="display text-2xl font-extrabold">Not right now</h1>
      <p className="mt-2 text-ink-soft">{blocked}</p>
      <button className="card mt-6 px-5 py-3 font-bold" onClick={() => location.reload()}>Try again</button>
    </div>
  );

  return (
    <div data-panel={tab} className="hub mx-auto flex min-h-dvh max-w-xl flex-col px-6 pb-32 pt-4" style={{ paddingTop: "max(1rem, env(safe-area-inset-top))" }}>
      <header className="mb-4 flex items-end justify-between">
        <h1 className="display text-[26px] font-extrabold sm:text-3xl">Lewinsville</h1>
        <div className="flex items-center gap-2">
        {(me?.role === "owner" || (me?.role === "household" && !me?.wifiOnly)) && <Guests />}
        <button className="card flex h-10 w-10 items-center justify-center text-base" aria-label="Switch look" title={theme === "slate" ? "Switch to colour" : "Switch to quiet"} onClick={() => setTheme(theme === "slate" ? "festival" : "slate")}>{theme === "slate" ? "◑" : "◐"}</button>
        </div>
      </header>

      {tab === "home" && house && shades && (
        <section key="shades" className="enter-right space-y-5">
          <button className="text-sm font-bold text-ink-soft" onClick={() => setShades(false)}>‹ Home</button>
          <div className="-mt-2 flex items-baseline justify-between">
            <h2 className="display text-2xl font-extrabold">Shades</h2><span className="label">{covers.length} in the house</span>
          </div>
          {shadeButtons}
          {house.floors.map((f) => {
            const cs = covers.filter((c) => c.floor === f);
            if (!cs.length) return null;
            return (
              <section key={f}>
                <h3 className="mb-2 text-lg font-extrabold" style={{ color: FLOOR_COLOR[f] }}>{f}</h3>
                <div className="stagger grid grid-cols-1 gap-2 sm:grid-cols-2">{cs.map((d) => <DeviceTile key={d.id} d={{ ...d, name: `${d.room} · ${d.name}` }} call={call} color={FLOOR_COLOR[f]} />)}</div>
              </section>
            );
          })}
        </section>
      )}

      {tab === "home" && house && !shades && (
        <div key="home" className="home-layout enter">
          <div className="home-controls space-y-5">
          <section>
            <div className="grid grid-cols-2 gap-3">
              {([["welcome", "Welcome", "welcome"], ["all_off", "All off", "night"]] as const).map(([k, l, tint]) => (
                <button key={k} data-armed={armed === k} className="scene jaali h-20 text-xl font-extrabold text-white shadow-lg" style={{ background: `var(--scene-${tint})`, ...ring(k) }} onClick={() => confirmThen(k, () => call({ scene: k }))}>{armed === k ? "Tap again" : l}
                  {k === "all_off" && <span className="block text-xs font-semibold">Lights, ceiling &amp; bath fans</span>}
                </button>
              ))}
            </div>
          </section>
          <section className="card p-4">
            <button className="mb-2 flex w-full items-baseline justify-between text-left" onClick={() => setShades(true)}>
              <h2 className="text-lg font-extrabold">Shades</h2><span className="label">{covers.length} in the house ›</span>
            </button>
            {shadeButtons}
          </section>
          </div>
          <section className="home-active">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-extrabold">Lights &amp; fans</h2>
                <p className="text-sm text-ink-soft">{lightsOn.length} {lightsOn.length === 1 ? "light" : "lights"} on · {fansOn.length} {fansOn.length === 1 ? "fan" : "fans"} running</p>
              </div>
              {active.length > 0 && <button className="rounded-full bg-ink px-4 py-3 text-sm font-bold text-cream" style={ring("active-off")} onClick={() => confirmThen("active-off", () => call({ entity_ids: active.map((d) => d.id), action: "turn_off" }))}>{armed === "active-off" ? "Tap again" : "All off"}</button>}
            </div>
            {active.length === 0 ? <div className="card p-4 text-sm text-ink-soft">Lights and fans are off.</div> : (
              <div className="space-y-4">{[...new Set([...house.floors, ...active.map((d) => d.floor)])].map((f) => {
                // One block per floor, in house order, so Exterior sits last and a whole floor can be switched off from another.
                const on = active.filter((d) => d.floor === f);
                if (!on.length) return null;
                const key = `floor-off-${f}`;
                return (
                  <section key={f}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="font-extrabold" style={{ color: FLOOR_COLOR[f] }}>{f} <span className="num text-xs font-bold text-ink-soft">{on.length}</span></h3>
                      <button className="min-h-11 rounded-full bg-ink/10 px-4 text-sm font-bold" style={ring(key)} aria-label={`Turn off ${f}`} onClick={() => confirmThen(key, () => call({ entity_ids: on.map((d) => d.id), action: "turn_off" }))}>{armed === key ? "Tap again" : "Off"}</button>
                    </div>
                    <div className="stagger grid grid-cols-2 gap-3">{on.map((d) => <DeviceTile key={d.id} d={{ ...d, name: `${d.room} · ${d.name}` }} call={call} color={FLOOR_COLOR[f]} compact />)}</div>
                  </section>
                );
              })}</div>
            )}
          </section>
          <section className="home-temperature">
            <h2 className="mb-2 text-lg font-extrabold">Temperature</h2>
            <div className="grid grid-cols-2 gap-2">
              {climates.map((d) => (
                <button key={d.id} data-action={d.state === "off" ? "off" : String(d.attrs.hvac_action ?? "idle")} className="card p-3 text-left" onClick={() => setTab("climate")}>
                  <div className="label">{d.room}</div>
                  <div className="display text-3xl font-extrabold">{String(d.attrs.current_temperature ?? "–")}°</div>
                  <div className="num text-xs text-ink-soft">{d.state === "off" ? "off" : `${d.attrs.hvac_action ?? "idle"} · set ${d.attrs.temperature}°`}</div>
                  {d.state !== "off" && typeof d.attrs.fan_mode === "string" && <div className="mt-1 text-xs font-semibold text-ink-soft">Fan · {d.attrs.fan_mode}</div>}
                </button>
              ))}
            </div>
          </section>
          <div className="home-more space-y-5">
          {media.length > 0 && <section><h2 className="mb-2 text-lg font-extrabold">Playing</h2><div className="space-y-2">{media.map((d) => <MediaCard key={d.id} d={d} call={call} />)}</div></section>}
          <Sounds me={me} />
          {(me?.role === "owner" || (me?.role === "household" && !me?.wifiOnly)) && <Watch />}
          {me?.role === "owner" && <People />}
          </div>
        </div>
      )}

      {tab === "rooms" && house && (
        room === null ? (
          <div key="rooms-list" className={`room-list ${pop ? "enter-left" : "enter"} space-y-5`}>
            <div className="grid grid-cols-1 gap-2">
              <button className="card scene jaali flex h-16 w-full items-center justify-between px-4 text-left text-white shadow-lg" style={{ background: "var(--scene-night)" }} onClick={() => goRoom("primary_suite")}>
                <span className="text-lg font-extrabold">Primary Suite</span><span className="text-xs font-bold opacity-80">bedroom · bath · closet</span>
              </button>
              <button className="card scene jaali flex h-16 w-full items-center justify-between px-4 text-left text-white shadow-lg" style={{ background: "var(--scene-welcome)" }} onClick={() => goRoom("lounge")}>
                <span className="text-lg font-extrabold">Lounge</span><span className="text-xs font-bold opacity-80">living · kitchen · dining</span>
              </button>
            </div>
            {house.floors.map((f) => (
              <section key={f}>
                <h2 className="mb-2 text-lg font-extrabold" style={{ color: FLOOR_COLOR[f] }}>{f}</h2>
                <div className="grid grid-cols-2 gap-2">
                  {house.rooms.filter((r) => r.floor === f).map((r) => {
                    const on = r.devices.filter((d) => d.domain === "light" && d.state === "on").length;
                    return (
                      <button key={r.id} className="tile card flex h-20 flex-col justify-between border-l-8" style={{ borderColor: FLOOR_COLOR[f] }} onClick={() => goRoom(r.id)}>
                        <span className="font-extrabold leading-tight">{r.name}</span>
                        <span className="num text-xs font-bold text-ink-soft">{on ? `${on} light${on > 1 ? "s" : ""} on` : `${r.devices.length} thing${r.devices.length === 1 ? "" : "s"}`}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : room === "lounge" ? (
          <section key="lounge" className="enter-right">
            <button className="mb-3 text-sm font-bold text-ink-soft" onClick={backToRooms}>‹ All rooms</button>
            <h2 className="display mb-3 text-2xl font-extrabold">Lounge</h2>
            <Entertain house={house} call={call} />
          </section>
        ) : (() => {
          const s = room === "primary_suite" ? suite(house) : null;
          const r = s ? s.room : house.rooms.find((x) => x.id === room)!;
          const lights = r.devices.filter((d) => d.domain === "light");
          const off = (ds: Device[]) => call({ entity_ids: ds.filter((d) => d.domain === "light" || isRoomFan(d)).map((d) => d.id), action: "turn_off" });
          return (
            <section key={r.id} className="enter-right">
              <button className="mb-3 text-sm font-bold text-ink-soft" onClick={backToRooms}>‹ All rooms</button>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="display text-2xl font-extrabold">{r.name}</h2>
                {lights.length > 0 && <div className="flex gap-2 text-xs font-bold">
                  <button className="rounded-full px-3 py-1.5 text-white" style={{ background: FLOOR_COLOR[r.floor] }} onClick={() => call({ entity_ids: lights.map((l) => l.id), action: "turn_on" })}>All on</button>
                  <button className="rounded-full bg-ink px-3 py-1.5 text-cream" onClick={() => off(r.devices)}>All off</button>
                </div>}
              </div>
              {s ? (<>
                <div className="stagger grid grid-cols-1 gap-2">{s.bedroom.map((d) => <DeviceTile key={d.id} d={d} call={call} color={FLOOR_COLOR[r.floor]} />)}</div>
                <div className="mb-2 mt-5 flex items-center justify-between">
                  <h3 className="text-lg font-extrabold">Bathroom</h3>
                  <button className="rounded-full bg-ink/10 px-3 py-1 text-xs font-bold" onClick={() => off(s.bath)}>Off</button>
                </div>
                <div className="stagger grid grid-cols-2 gap-2 text-sm">{s.bath.map((d) => <DeviceTile key={d.id} d={d} call={call} color={FLOOR_COLOR[r.floor]} />)}</div>
              </>) : (<>
                <div className="mb-3"><GroupLights lights={lights} call={call} title="All lights" /></div>
                <div className="stagger grid grid-cols-1 gap-2 sm:grid-cols-2">{r.devices.map((d) => <DeviceTile key={d.id} d={d} call={call} color={FLOOR_COLOR[r.floor]} />)}</div>
              </>)}
            </section>
          );
        })()
      )}

      {tab === "energy" && <div key="energy" className="enter"><Energy detail={me?.role === "owner"} peak={me?.role === "owner" || (me?.role === "household" && !me?.wifiOnly)} /></div>}

      {tab === "climate" && house && <div key="climate" className="stagger grid gap-3 md:grid-cols-2">{climates.map((d) => <ClimateCard key={d.id} d={d} call={call} big />)}</div>}

      {tab === "talk" && (
        <div key="talk" className="enter h-[calc(100dvh-14rem)]">
          {me?.role === "owner" && (
            <div className="mb-2 flex justify-end"><button className="rounded-full bg-ink/10 px-3 py-1 text-xs font-bold" onClick={() => setShowLog((v) => !v)}>{showLog ? "‹ Back to chat" : "History"}</button></div>
          )}
          {showLog && me?.role === "owner" ? <div className="scroll-y h-full pb-4"><Log /></div> : <Chat enabled={Boolean(me?.chat)} name={me?.name ?? "there"} />}
        </div>
      )}

      {!house && !error && <div className="card p-6 text-center text-ink-soft"><span className="pulse">Waking the house…</span></div>}

      {/* Toast sits just above the tab bar and leaves the way it came. */}
      <div data-alert={Boolean(toast)} className="toast pointer-events-none fixed inset-x-0 z-20 mx-auto flex max-w-xl justify-center px-4" style={{ bottom: "calc(5.75rem + env(safe-area-inset-bottom, 0px))" }} data-hidden={toast ? "false" : "true"} role="status" aria-live="polite">
        <div className="glass rounded-full px-4 py-2 text-sm font-bold" style={{ color: "var(--ink)" }}>{toast ?? ""}</div>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-10 mx-auto max-w-xl px-4" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }} aria-label="Sections">
        <div className="glass relative flex rounded-[1.5rem] p-1.5">
          <div aria-hidden className="pill pointer-events-none absolute bottom-1.5 left-1.5 top-1.5 rounded-2xl" style={{ width: `calc((100% - 12px) / ${TABS.length})`, transform: `translateX(${tabIndex * 100}%)`, background: "var(--ink)" }} />
          {TABS.map(([k, l, i]) => {
            const active = tab === k;
            return (
              <button key={k} aria-current={active ? "page" : undefined} onClick={() => { setTab(k); if (k === "rooms") { setPop(false); setRoom(null); } if (k === "home") setShades(false); }}
                className="relative z-10 flex flex-1 flex-col items-center gap-0.5 rounded-2xl py-1.5 text-[11px] font-bold" style={{ color: active ? "var(--cream)" : "var(--ink)" }}>
                {Icon[i]()}{l}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
