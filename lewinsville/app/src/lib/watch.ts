// Camera watch (CAMERA_WATCH.md). The portal already holds a live copy of every HA entity, so it watches the
// Protect smart-detection events itself: a person, vehicle or package on a camera -> the event's thumbnail and a
// frame of the scene -> one Claude call with the house's context -> a verdict written to /share/lewinsville/watch
// and fired into Home Assistant as an `lhh_watch` event. This file never alerts anyone itself: the automations in
// ha/automations/watch_*.yaml do, and at night they alert unless a verdict here clears the detection, so the judge
// being down (no credit, no internet) makes the house more cautious, not silent.
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hub, haFetch, type HassEntities } from "./ha";
import { ENTERTAINING_LED } from "./house";
import { client, VOICE_MODEL } from "./claude";
import { everyone } from "./identity";

export type Verdict = "family" | "expected" | "unexpected" | "unsure" | "error";
export type Review = {
  id: string; at: string; camera: string; kind: string; verdict: Verdict; who: string; why: string;
  confidence: number; protectedHours: boolean; guests: boolean; ms: number; grade?: "fine" | "not_fine";
  faces?: string[];   // names Protect matched to faces in this detection ("" = a face it has no name for)
  visitor?: boolean;  // the judge's reading: a guest arriving or leaving (not family, not a delivery or a trade)
  ongoing?: boolean;  // a harmless daylight activity carrying on; this camera was then left alone for SNOOZE
  say?: string;       // a few words for the house to say aloud when someone is arriving; empty otherwise
};
type Line = Review | { grade: string; value: "fine" | "not_fine"; by: string; at: string };

export const DIR = `${process.env.LOG_DIR ?? (process.env.SUPERVISOR_TOKEN ? "/share/lewinsville" : ".lhh-log")}/watch`;
const monthFile = (d: Date) => `${DIR}/reviews-${d.toISOString().slice(0, 7)}.jsonl`;
export const imageFile = (id: string, scene = false) => `${DIR}/img/${id.replace(/[^a-z0-9]/gi, "")}${scene ? "-scene" : ""}.jpg`;

const KINDS = new Set(["person", "vehicle", "car", "package", "face", "license_plate"]);   // animals are ignored
const DEBOUNCE = 120_000;        // one review per camera per two minutes
const DAILY_CAP = 300;           // a stuck camera cannot run up the bill
const TZ = "America/New_York";
// Home Assistant replays a camera's last event when the camera or the recorder drops out and comes back (about every
// third night, 01:00 to 04:00). Until 2026-12-06 those were reviewed as new: a daytime crop judged at 3 AM, 11 of the
// first month's 15 "unexpected". A real detection is seconds old.
const FRESH = 90_000;
const lastTold = new Map<string, Record<string, unknown>>();   // camera -> the last verdict sent to Home Assistant
/** Tell Home Assistant. The watch_* automations wait for this; nothing else acts on a verdict. */
async function tell(type: string, data: Record<string, unknown>) {
  try { await hub().send({ type: "fire_event", event_type: type, event_data: data }); } catch (e) { console.error(`watch ${type}:`, (e as Error).message); }
}
// The evening so far. Each detection used to be judged alone, so on Friday 2026-11-20 six lots of guests arrived
// between 18:00 and 19:33 and the people leaving after 23:30 were still "no guests expected". Now the judge is
// shown the last three hours, and three visitor arrivals inside that window switch "Guests tonight" on in Home
// Assistant (which also holds off the light wind-down); the 06:00 automation switches it off again.
const MEMORY = 3 * 3600_000, GATHERING = 3, GUESTS = "input_boolean.guests_tonight";
let recent: { at: number; camera: string; verdict: string; who: string; visitor: boolean }[] = [];
const remembered = () => (recent = recent.filter((r) => Date.now() - r.at < MEMORY));
// The deck crew, 2026-12-01 to 12-05: about 680 reviews of the same men building the same deck, and the credit ran
// out. When the judge says a harmless daylight activity is simply carrying on (a crew working, mowing, children
// playing), that camera is left alone for a while. Never in the dark or in protected hours.
const SNOOZE = 30 * 60_000;
const quiet = new Map<string, number>();   // camera -> not reviewed again before this time

type Known = { protected_hours: { from: string; until: string }; cameras?: Record<string, string>; vehicles: unknown[]; people: unknown[] };
function known(): Known {
  for (const f of [join(process.cwd(), "watch", "known.json"), join(process.cwd(), "..", "ha", "watch", "known.json")]) {
    try { return JSON.parse(readFileSync(f, "utf-8")); } catch { /* try the next */ }
  }
  return { protected_hours: { from: "22:00", until: "06:00" }, vehicles: [], people: [] };
}
const hhmm = (d: Date) => d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
function inHours(now: string, from: string, until: string) { return from <= until ? now >= from && now < until : now >= from || now < until; }
const ago = (iso: string | undefined) => (iso && !Number.isNaN(Date.parse(iso)) ? Math.round((Date.now() - Date.parse(iso)) / 1000) : null);

function context(camera: string, kind: string, ents: HassEntities, k: Known) {
  const now = new Date();
  const prot = inHours(hhmm(now), k.protected_hours.from, k.protected_hours.until);
  const guests = ents["input_boolean.guests_tonight"]?.state === "on" || ents[ENTERTAINING_LED]?.state === "on";
  const lines = [
    `Local time: ${now.toLocaleString("en-US", { timeZone: TZ, weekday: "long", hour: "numeric", minute: "2-digit" })}. ${ents["sun.sun"]?.state === "below_horizon" ? "It is dark outside." : "It is daylight."}`,
    `Protected hours (${k.protected_hours.from} to ${k.protected_hours.until}): ${prot ? "yes, now" : "no"}. Guests expected tonight: ${guests ? "yes" : "no"}.`,
    `Camera: ${camera.replace(/_/g, " ")}${k.cameras?.[camera] ? ` (${k.cameras[camera]})` : ""}. Protect detected: ${kind}.`,
    `What Protect reported: ${JSON.stringify(ents[`event.${camera}_smart_detection`]?.attributes ?? {}, (key, v) => (["event_types", "attribution", "friendly_name"].includes(key) ? undefined : v))}`,
  ];
  const veh = ents[`event.${camera}_vehicle`];
  const vehAgo = ago(veh?.state);
  if (vehAgo !== null && vehAgo < 180) lines.push(`Vehicle seen on this camera ${vehAgo}s ago: ${JSON.stringify(veh.attributes.attributes ?? {})}`);
  const others = Object.keys(ents).filter((e) => /^event\..+_smart_detection$/.test(e) && e !== `event.${camera}_smart_detection`)
    .map((e) => [e.slice(6, -16).replace(/_/g, " "), ents[e].attributes.event_type, ago(ents[e].state)] as const).filter(([, , s]) => s !== null && s < 300);
  if (others.length) lines.push(`Other cameras in the last five minutes: ${others.map(([c, t, s]) => `${c} saw ${t} ${s}s ago`).join("; ")}.`);
  const ring = ago(ents["event.front_door_doorbell"]?.state);
  if (ring !== null && ring < 300) lines.push(`The doorbell was rung ${ring}s ago.`);
  const phones = everyone().filter((p) => p.device && ents[p.device]).map((p) => `${p.name}'s phone ${ents[p.device!].state === "home" ? "is home" : "is away"}`);
  if (phones.length) lines.push(`Phones: ${phones.join("; ")}.`);
  lines.push(`Known vehicles (true plates; the cameras often misread a character or two, so match loosely and use colour and body type): ${JSON.stringify(k.vehicles)}`);
  if (k.people.length) lines.push(`Known people and regulars: ${JSON.stringify(k.people)}`);
  const seen = remembered();
  if (seen.length) lines.push(`What the cameras saw in the last three hours (${seen.filter((r) => r.visitor).length} looked like visitors):\n${seen.slice(-10).map((r) => `- ${hhmm(new Date(r.at))} ${r.camera.replace(/_/g, " ")}: ${r.who} (${r.verdict})`).join("\n")}`);
  return { text: lines.join("\n"), prot, guests };
}

const SYSTEM = `You review one camera detection at a family home (two adults, two young children) and decide whether it
is worth anyone's attention. You get a close crop of what the camera detected, a wider frame of the scene taken a
moment later, and what the house knows. Always answer by calling the verdict tool, once, and write nothing else.

family: a member of the household or a family vehicle. expected: a known regular, a delivery, the mail, a trade
working in daylight, a guest when guests are expected, someone passing on the street or pavement. unexpected: a
person or vehicle that does not fit the time and place, such as someone unknown close to the house at night, in
the back yard or by the workshop, trying a door or a car, or looking in. unsure: you cannot tell; say what is
missing.

You cannot recognise anyone by their face and must not try. The camera system can: when it matched a face to a
person the owners named, the house tells you the name and how clear the face was. Treat a match as strong evidence,
not proof (a small or blurred face can be matched wrongly), check it against everything else, and look the name up
in the known people to see whether they are family or a regular. A face with no name only means the owners have not
named that person yet. Otherwise go by what the house tells you (plates, phones that
are home, the doorbell, guests expected), by vehicles, by what the person is doing and carrying, and by the time.
Someone walking in from a known car with shopping while the family's phones are home is family or expected.
During protected hours be stricter: an adult you cannot place near the house is unexpected.
You are shown what the cameras saw in the last three hours. Several unfamiliar cars and people arriving in one
evening is a gathering: once that is the picture, later arrivals and people leaving, even after midnight, are
expected guests, not strangers. Set "visitor" to true when this detection looks like a guest arriving or leaving,
and false for family, deliveries, the mail, trades and passers-by. "who" is a short
description; use a name only when the house gave you one ("likely David, carrying a car seat"), never a guess at
a stranger's identity. "why" is one plain sentence a child could hear.
Set "ongoing" to true only when this is a harmless activity that is plainly carrying on and will keep setting the
camera off: a crew building or digging, someone mowing or gardening, children playing in the yard, and the last
three hours already show the same thing on this camera at least twice. One person arriving, leaving or passing is
not ongoing.
"say" is spoken aloud inside the house in the daytime when someone arrives. Fill it only when a person or vehicle
is arriving at the driveway or the front door: four to eight friendly words such as "Pratima is home", "A delivery
at the front door", "Someone is coming up the driveway". Leave it empty for anyone leaving, passing, already here,
working or playing.`;

const TOOL = {
  name: "verdict", description: "Record the verdict for this detection.",
  input_schema: {
    type: "object" as const, required: ["verdict", "who", "why", "confidence", "visitor"],
    properties: {
      verdict: { type: "string", enum: ["family", "expected", "unexpected", "unsure"] },
      who: { type: "string", description: "Short description, e.g. 'adult carrying shopping bags', 'blue SUV, likely Pratima'" },
      why: { type: "string", description: "One plain sentence" },
      confidence: { type: "number", description: "0 to 1" },
      visitor: { type: "boolean", description: "A guest arriving or leaving; false for family, deliveries, trades, passers-by" },
      ongoing: { type: "boolean", description: "The same harmless activity as earlier on this camera, still carrying on" },
      say: { type: "string", description: "Words to say in the house when someone is arriving; empty when not an arrival" },
    },
  },
};

async function jpeg(path: string): Promise<Buffer | null> {
  try { const r = await haFetch(path); return r.ok && (r.headers.get("content-type") ?? "").includes("image") ? Buffer.from(await r.arrayBuffer()) : null; }
  catch { return null; }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let protectEntry: string | null = null;
async function thumbnail(eventId: string) {
  if (!protectEntry) protectEntry = (await hub().send<{ entry_id: string; domain: string }[]>({ type: "config_entries/get", domain: "unifiprotect" }))[0]?.entry_id ?? null;
  if (!protectEntry) return null;
  for (const wait of [4000, 6000]) {   // Protect cuts the thumbnail a few seconds into the event
    await sleep(wait);
    const img = await jpeg(`unifiprotect/thumbnail/${protectEntry}/${eventId}`);
    if (img) return img;
  }
  return null;
}

/** Faces Protect found in this event, through ha/custom_components/teddy_brain/protect.py. Empty on any failure. */
async function faces(eventId: string): Promise<{ name: string; quality: number }[]> {
  try {
    const r = await hub().send<{ thumbnails: { type: string; attributes?: { matchedName?: string; qualityScore?: number } }[] }>({ type: "teddy_brain/protect_event", event_id: eventId });
    return r.thumbnails.filter((t) => t.type === "face").map((t) => ({ name: String(t.attributes?.matchedName ?? "").trim(), quality: Number(t.attributes?.qualityScore) || 0 }));
  } catch { return []; }
}

async function review(camera: string, kind: string, eventId: string | undefined, ents: HassEntities) {
  const t0 = Date.now(); const id = `${t0.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const k = known(); const ctx = context(camera, kind, ents, k);
  const out: Review = { id, at: new Date().toISOString(), camera, kind, verdict: "error", who: "", why: "", confidence: 0, protectedHours: ctx.prot, guests: ctx.guests, ms: 0 };
  try {
    const [scene, crop] = await Promise.all([jpeg(`camera_proxy/camera.${camera}_high_resolution_channel?width=1280&height=720`), eventId ? thumbnail(eventId) : null]);
    if (!scene && !crop) throw new Error("no picture");
    const seen = eventId ? await faces(eventId) : [];   // after the thumbnail wait, so Protect has had time to match
    if (seen.length) {
      out.faces = seen.map((f) => f.name);
      ctx.text += `
Faces the camera system found in this detection: ${seen.map((f) => `${f.name ? `matched to ${f.name}` : "a face with no name"} (clarity ${f.quality} of 100)`).join("; ")}.`;
    }
    await mkdir(`${DIR}/img`, { recursive: true });
    if (crop) await writeFile(imageFile(id), crop);
    if (scene) await writeFile(imageFile(id, true), scene);
    const image = (b: Buffer) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: b.toString("base64") } });
    const msg = await client().messages.create({
      model: VOICE_MODEL, max_tokens: 400, system: SYSTEM, tools: [TOOL],   // forcing the tool (tool_choice) is refused by this model; the system prompt asks for it
      messages: [{ role: "user", content: [
        ...(crop ? [{ type: "text" as const, text: "Close crop of the detection:" }, image(crop)] : []),
        ...(scene ? [{ type: "text" as const, text: "The scene a few seconds later:" }, image(scene)] : []),
        { type: "text" as const, text: ctx.text },
      ] }],
    });
    const use = msg.content.find((b) => b.type === "tool_use");
    if (!use || use.type !== "tool_use") throw new Error("no verdict");
    const v = use.input as { verdict: Verdict; who?: string; why?: string; confidence?: number; visitor?: boolean; ongoing?: boolean; say?: string };
    if (!["family", "expected", "unexpected", "unsure"].includes(v.verdict)) v.verdict = "unsure";   // the judge sometimes leaves it out
    if (v.ongoing === true && (v.verdict === "family" || v.verdict === "expected") && !ctx.prot && ents["sun.sun"]?.state === "above_horizon") {
      quiet.set(camera, Date.now() + SNOOZE); out.ongoing = true;
    }
    Object.assign(out, { verdict: v.verdict, who: String(v.who ?? "").slice(0, 120), why: String(v.why ?? "").slice(0, 300), confidence: Number(v.confidence) || 0, visitor: v.visitor === true, say: String(v.say ?? "").slice(0, 80) });
    recent.push({ at: t0, camera, verdict: out.verdict, who: out.who, visitor: out.visitor === true });
    const hour = Number(hhmm(new Date()).slice(0, 2));
    if (!ctx.guests && (hour >= 15 || hour < 2) && remembered().filter((r) => r.visitor).length >= GATHERING) {
      try { await hub().callService("input_boolean", "turn_on", {}, { entity_id: GUESTS }); console.log("watch: a gathering, Guests tonight switched on"); } catch (e) { console.error("watch guests:", (e as Error).message); }
    }
  } catch (e) { out.why = (e as Error).message.slice(0, 200); }
  out.ms = Date.now() - t0;
  try { await mkdir(DIR, { recursive: true }); await appendFile(monthFile(new Date()), JSON.stringify(out) + "\n"); } catch (e) { console.error("watch log:", (e as Error).message); }
  console.log(`watch: ${camera} ${kind} -> ${out.verdict} (${out.who}) ${out.ms}ms`);
  const told = { id, camera, kind, verdict: out.verdict, who: out.who, why: out.why, say: out.say ?? "", night: ctx.prot, guests: ctx.guests };
  lastTold.set(camera, told);
  await tell("lhh_watch", told);
}

/** The evening summary, once a day at 19:30: one line for the phone, opening the Cameras card. */
async function digest() {
  const day = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  const today = (await reviews(2)).filter((r) => new Date(r.at).toLocaleDateString("en-CA", { timeZone: TZ }) === day);
  if (!today.length) return;
  const n = (f: (r: Review) => boolean) => today.filter(f).length;
  const check = n((r) => (r.verdict === "unexpected" || r.verdict === "unsure") && !r.grade), failed = n((r) => r.verdict === "error");
  const text = [`${n((r) => r.verdict === "family")} family`, `${n((r) => r.verdict === "expected")} expected`, check ? `${check} to check` : "nothing to check", ...(failed ? [`${failed} could not be looked at`] : [])].join(", ");
  await tell("lhh_watch_digest", { text: `Cameras today: ${text}.`, check });
}

/** Begin watching. Called once at server start, in the add-on only. */
export function startWatch() {
  const g = globalThis as typeof globalThis & { __lhhWatch?: boolean };
  if (g.__lhhWatch) return; g.__lhhWatch = true;
  const seen = new Map<string, string>(); const last = new Map<string, number>(); let day = ""; let count = 0; let primed = false;
  hub().onChange((ents) => {
    for (const e of Object.keys(ents)) {
      const m = /^event\.(.+)_smart_detection$/.exec(e); if (!m) continue;
      const s = ents[e]; const was = seen.get(e); seen.set(e, s.state);
      if (!primed || was === undefined || was === s.state || Number.isNaN(Date.parse(s.state))) continue;   // first sight, or no new event
      if (Date.now() - Date.parse(s.state) > FRESH) continue;   // an old event replayed after a dropout
      const kind = String(s.attributes.event_type ?? "");
      if (!KINDS.has(kind)) continue;
      if (Date.now() - (last.get(m[1]) ?? 0) < DEBOUNCE) {
        // Same camera again inside two minutes: not reviewed twice, but at night the alert automation is waiting to
        // hear, so it is told the verdict just given (someone cleared a minute ago is still cleared).
        const t = lastTold.get(m[1]); const k = known();
        if (t && inHours(hhmm(new Date()), k.protected_hours.from, k.protected_hours.until)) setTimeout(() => void tell("lhh_watch", { ...t, repeat: true }), 3000);   // after the automation has begun waiting
        continue;
      }
      if (Date.now() < (quiet.get(m[1]) ?? 0) && ents["sun.sun"]?.state === "above_horizon") continue;   // ongoing daylight activity
      const today = new Date().toDateString(); if (today !== day) { day = today; count = 0; }
      if (++count > DAILY_CAP) continue;
      last.set(m[1], Date.now());
      void review(m[1], kind, s.attributes.event_id as string | undefined, ents);
    }
    primed = true;
  });
  const connect = () => hub().connect().catch(() => setTimeout(connect, 30_000));   // HA may still be starting
  connect();
  let sent = "";
  setInterval(() => {
    const now = new Date(); const day = now.toDateString();
    if (hhmm(now) === "19:30" && sent !== day) { sent = day; void digest().catch((e) => console.error("watch digest:", (e as Error).message)); }
  }, 30_000);
  console.log("watch: started");
}

/** Reviews from the last `days`, newest first, with grades applied. */
export async function reviews(days = 2): Promise<Review[]> {
  const now = new Date(); const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lines: Line[] = [];
  for (const f of [monthFile(prev), monthFile(now)]) {
    try { for (const l of (await readFile(f, "utf8")).split("\n")) if (l.trim()) lines.push(JSON.parse(l)); } catch { /* no file yet */ }
  }
  const grades = new Map<string, "fine" | "not_fine">(); const out: Review[] = [];
  for (const l of lines) { if ("grade" in l && "value" in l) grades.set(l.grade, l.value); else out.push(l as Review); }
  const cutoff = Date.now() - days * 86400_000;
  return out.filter((r) => Date.parse(r.at) >= cutoff).map((r) => ({ ...r, grade: grades.get(r.id) })).sort((a, b) => b.at.localeCompare(a.at));
}
export async function grade(id: string, value: "fine" | "not_fine", by: string) {
  await mkdir(DIR, { recursive: true });
  await appendFile(monthFile(new Date()), JSON.stringify({ grade: id, value, by, at: new Date().toISOString() }) + "\n");
}
