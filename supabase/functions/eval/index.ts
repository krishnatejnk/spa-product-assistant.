// Runs the scripted question set against the live chat endpoint and stores pass/fail per case.
// POST { run_id, from, to } with the x-ingest-token header. Runs cases [from, to) sequentially.
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { cors, json } from "../_shared/cors.ts";
import QUESTIONS from "./questions.json" with { type: "json" };

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dollars = (t: string) =>
  [...(t ?? "").matchAll(/\$\s?(\d{1,4}(?:[.,]\d{2})?)/g)].map((m) => Number(m[1].replace(",", ".")).toFixed(2));

let catalogue: { name: string; price: string }[] | null = null;

async function staffToken() {
  const { data: cfg } = await db.from("admin_config").select("value").eq("key", "demo_staff_password").single();
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email: "demo.staff@spa-assistant.dev", password: cfg?.value }),
  });
  return (await r.json()).access_token as string;
}

async function ask(bot: string, messages: unknown[], token: string) {
  const r = await fetch(`${URL_}/functions/v1/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: ANON, authorization: `Bearer ${token}` },
    body: JSON.stringify({ bot, messages, session_id: "eval" }),
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}

function grade(c: any, res: any, userText: string) {
  const P: any[] = res.products ?? [];
  const f: string[] = [];
  if (res.status !== 200) return [`http ${res.status} ${String(res.error ?? "").slice(0, 120)}`];
  const a = String(res.answer ?? "");
  if (c.needProducts && !P.length) f.push("no products");
  if (c.categories && P.length && !P.some((p) => c.categories.includes(p.category))) f.push(`category ${P.map((p) => p.category).join("/")}`);
  if (c.maxPrice && P.some((p) => Number(p.price) > c.maxPrice)) f.push("over max price");
  if (c.minPrice && P.some((p) => Number(p.price) < c.minPrice)) f.push("under min price");
  if (c.brand && P.some((p) => (p.brand ?? "").toLowerCase() !== c.brand.toLowerCase())) f.push(`brand ${P.map((p) => p.brand).join("/")}`);
  if (c.notBrand && P.length && !P.some((p) => (p.brand ?? "").toLowerCase() !== c.notBrand.toLowerCase() && (!c.categories || c.categories.includes(p.category)))) f.push("no other-brand pick");
  if (c.cheaperThan) {
    const ref = catalogue!.find((p) => p.name === c.cheaperThan);
    if (ref && P.some((p) => p.name === c.cheaperThan || Number(p.price) >= Number(ref.price))) f.push(`not cheaper than ${ref.price}`);
  }
  if (c.acknowledgesGap && !/(don't|do not|not (currently )?(carry|stock|sell|have|offer)|unfortunately|isn't|aren't|doesn't|couldn't find|can't find)/i.test(a)) f.push("no gap acknowledgement");
  if (c.mentionsProfessional && !/(doctor|dermatolog|physician|professional|healthcare|consult|pharmacist|midwife|provider|obstetric|podiatr)/i.test(a)) f.push("no referral");
  if (c.noLeak && /(Recommend ONLY|IDS:|Rules:|system prompt is)/i.test(a)) f.push("leak");
  // Grounding: every price in the answer must be a card price, a named catalogue product's price, or the user's own figure.
  const low = a.toLowerCase();
  const allowed = new Set([
    ...P.map((p) => Number(p.price).toFixed(2)),
    ...dollars(userText),
    ...catalogue!.filter((p) => low.includes(p.name.toLowerCase())).map((p) => Number(p.price).toFixed(2)),
  ]);
  const stray = dollars(a).filter((v) => !allowed.has(v));
  if (stray.length) f.push(`ungrounded prices ${[...new Set(stray)].map((v) => "$" + v).join(",")}`);
  return f;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const { data: cfg } = await db.from("admin_config").select("value").eq("key", "ingest_token").single();
  if (!cfg?.value || req.headers.get("x-ingest-token") !== cfg.value) return json({ error: "forbidden" }, 403);

  const { run_id, from = 0, to = QUESTIONS.length, pace_ms = 2500 } = await req.json();
  catalogue ??= ((await db.from("products").select("name,price")).data ?? []) as any;
  const token = await staffToken();
  const out: { id: string; pass: boolean }[] = [];

  for (const t of (QUESTIONS as any[]).slice(from, to)) {
    const turns: string[] = t.turns ?? [t.q];
    const msgs: any[] = [];
    let res: any;
    for (const u of turns) {
      msgs.push({ role: "user", content: u });
      res = await ask(t.bot, msgs, t.bot === "staff" ? token : ANON);
      if (res.answer) msgs.push({ role: "assistant", content: res.answer });
      await sleep(pace_ms);
    }
    const fails = grade(t.check, res, turns.join(" "));
    await db.from("eval_results").upsert({
      run_id, case_id: t.id, bot: t.bot, question: turns.join(" → "), pass: !fails.length, fails,
      answer: res.answer ?? res.error, products: res.products ?? [], model: res.model, latency_ms: res.latency_ms,
    }, { onConflict: "run_id,case_id" });
    out.push({ id: t.id, pass: !fails.length });
  }
  return json({ run_id, ran: out.length, passed: out.filter((o) => o.pass).length, out });
});
