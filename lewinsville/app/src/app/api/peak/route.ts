// Dominion Peak Time Rebates: the "peak event today" plan. Dominion emails a few hours ahead of an event; someone
// in the household sets the hours and switches the plan on, and Home Assistant does the rest
// (ha/automations/peak_event.yaml: fill the batteries, run the house from them for the event, then back to normal).
// GET returns the plan; POST {on?: boolean, start?: "HH:MM", end?: "HH:MM"} changes it.
import { gate } from "@/lib/gate";
import { hub } from "@/lib/ha";
import { append } from "@/lib/log";

export const dynamic = "force-dynamic";
const ON = "input_boolean.peak_event", START = "input_datetime.peak_event_start", END = "input_datetime.peak_event_end";
const SOC = ["sensor.epcube_l_batterysoc", "sensor.epcube_r_batterysoc"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

async function allowed(req: Request) {
  const g = await gate(req, "peak");
  if (g.deny) return { deny: g.deny, name: "" };
  // Owners, and household members who live here (Pratima); not wifi-only visitors.
  if (g.person.role !== "owner" && !(g.person.role === "household" && !g.person.wifiOnly)) return { deny: Response.json({ error: "not for this person" }, { status: 403 }), name: "" };
  return { deny: null, name: g.person.name };
}

async function plan() {
  const h = hub(); await h.connect();
  const e = h.entities;
  const soc = SOC.map((id) => Number(e[id]?.state)).filter((n) => Number.isFinite(n));
  return {
    on: e[ON]?.state === "on",
    start: String(e[START]?.state ?? "15:00:00").slice(0, 5),
    end: String(e[END]?.state ?? "18:00:00").slice(0, 5),
    battery: soc.length ? Math.round(soc.reduce((a, b) => a + b, 0) / soc.length) : null,
  };
}

export async function GET(req: Request) {
  const a = await allowed(req); if (a.deny) return a.deny;
  return Response.json(await plan());
}

export async function POST(req: Request) {
  const a = await allowed(req); if (a.deny) return a.deny;
  const b = (await req.json().catch(() => ({}))) as { on?: boolean; start?: string; end?: string };
  const t0 = Date.now(), did: string[] = [];
  try {
    for (const [key, entity] of [["start", START], ["end", END]] as const) {
      const v = b[key];
      if (v === undefined) continue;
      if (!HHMM.test(v)) return Response.json({ error: "times look like 15:00" }, { status: 400 });
      await hub().callService("input_datetime", "set_datetime", { time: `${v}:00` }, { entity_id: entity });
      did.push(`${key} ${v}`);
    }
    if (typeof b.on === "boolean") {
      await hub().callService("input_boolean", b.on ? "turn_on" : "turn_off", {}, { entity_id: ON });
      did.push(b.on ? "peak plan on" : "peak plan off");
    }
    void append({ source: "button", who: a.name, asked: "peak event", reply: "", did, ms: Date.now() - t0, ok: true });
    await new Promise((r) => setTimeout(r, 400));
    return Response.json(await plan());
  } catch (e) {
    void append({ source: "button", who: a.name, asked: "peak event", reply: "", did: [(e as Error).message], ms: Date.now() - t0, ok: false });
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}
