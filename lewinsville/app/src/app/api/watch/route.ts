// The camera watch, for owners and the resident household: GET lists the last days' reviews; GET ?img=<id>[&scene=1] is the picture;
// POST {id, grade: "fine" | "not_fine"} records an owner's judgement of a verdict. GET ?guests=1 and POST {guests: boolean}
// read and set "Guests tonight" (input_boolean.guests_tonight), which stands the night alerts down until 1 am.
import { readFile } from "node:fs/promises";
import { gate } from "@/lib/gate";
import { grade, imageFile, reviews } from "@/lib/watch";
import { hub } from "@/lib/ha";
import { append } from "@/lib/log";

const GUESTS = "input_boolean.guests_tonight";

export const dynamic = "force-dynamic";

async function owner(req: Request) {
  const g = await gate(req);
  if (g.deny) return { deny: g.deny, name: "" };
  // Owners, and household members who are not wifi-only visitors (Pratima; not Priya, Steve or Chantal).
  if (g.person.role !== "owner" && !(g.person.role === "household" && !g.person.wifiOnly)) return { deny: Response.json({ error: "not for this person" }, { status: 403 }), name: "" };
  return { deny: null, name: g.person.name };
}

export async function GET(req: Request) {
  const o = await owner(req); if (o.deny) return o.deny;
  const q = new URL(req.url).searchParams;
  const img = q.get("img");
  if (img) {
    try { return new Response(new Uint8Array(await readFile(imageFile(img, q.get("scene") === "1"))), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400" } }); }
    catch { return new Response(null, { status: 404 }); }
  }
  if (q.get("guests")) { await hub().connect(); return Response.json({ guests: hub().entities[GUESTS]?.state === "on" }); }
  return Response.json({ reviews: await reviews(Math.min(31, Math.max(1, Number(q.get("days") ?? 2)))) });
}

export async function POST(req: Request) {
  const o = await owner(req); if (o.deny) return o.deny;
  const { id, grade: value, guests } = (await req.json().catch(() => ({}))) as { id?: string; grade?: string; guests?: boolean };
  if (typeof guests === "boolean") {
    await hub().callService("input_boolean", guests ? "turn_on" : "turn_off", {}, { entity_id: GUESTS });
    void append({ source: "button", who: o.name, asked: `guests tonight ${guests ? "on" : "off"}`, reply: "", did: [`guests tonight ${guests ? "on" : "off"}`], ms: 0, ok: true });
    return Response.json({ ok: true, guests });
  }
  if (!id || (value !== "fine" && value !== "not_fine")) return Response.json({ error: "id and grade" }, { status: 400 });
  await grade(id, value, o.name);
  return Response.json({ ok: true });
}
