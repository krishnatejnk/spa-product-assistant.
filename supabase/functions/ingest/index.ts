// Admin-only pipeline: load raw catalogue rows, enrich them with Gemini, embed them, create staff accounts.
// Every call needs the x-ingest-token header to match admin_config.ingest_token (readable only by the service role).
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { cors, json } from "../_shared/cors.ts";
import { embed, FAST_MODELS, generate, textOf } from "../_shared/gemini.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

export const CATEGORIES = [
  "cleanser", "toner", "serum", "moisturizer", "eye care", "mask", "exfoliant", "sunscreen", "lip care",
  "face makeup", "eye makeup", "lip makeup", "body care", "foot care", "hand & nail", "hair care",
  "supplement", "tools & devices", "home & fragrance", "gift set", "other",
];
const SKIN_TYPES = ["dry", "oily", "combination", "normal", "sensitive", "mature", "acne-prone", "all"];

const ENRICH_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "INTEGER" },
      category: { type: "STRING", enum: CATEGORIES },
      summary: { type: "STRING", description: "2-3 plain sentences: what it is, what it does, who it suits. No marketing fluff." },
      skin_types: { type: "ARRAY", items: { type: "STRING", enum: SKIN_TYPES } },
      concerns: { type: "ARRAY", items: { type: "STRING" }, description: "2-6 short lowercase concerns it addresses, e.g. 'redness', 'fine lines', 'dry heels'" },
    },
    required: ["id", "category", "summary", "skin_types", "concerns"],
  },
};

const ENRICH_PROMPT = `You catalogue products for a skincare and laser spa boutique.
For each product, classify it and write a factual summary using ONLY the name, brand and description given.
If the description is thin, infer cautiously from the product name and brand, and keep claims general.
Never invent clinical results, percentages or ingredients that are not in the text.`;

function embedText(p: any) {
  return [
    `${p.name} by ${p.brand ?? "unknown brand"}`,
    `Category: ${p.category}`,
    p.summary,
    p.concerns?.length ? `Addresses: ${p.concerns.join(", ")}` : "",
    p.skin_types?.length ? `Skin types: ${p.skin_types.join(", ")}` : "",
    (p.description ?? "").slice(0, 1500),
  ].filter(Boolean).join("\n");
}

async function load(products: any[]) {
  const rows = products
    .filter((p) => p?.name && p?.source_url)
    .map((p) => ({
      source_url: p.source_url,
      name: String(p.name).trim(),
      brand: p.brand ? String(p.brand).trim() : null,
      price: typeof p.price === "number" ? p.price : null,
      in_stock: p.in_stock !== false,
      description: p.description ? String(p.description).trim() : null,
    }));
  const { error } = await db.from("products").upsert(rows, { onConflict: "source_url" });
  if (error) throw error;
  return { loaded: rows.length };
}

async function enrich(limit: number) {
  const { data: batch, error } = await db
    .from("products").select("id,name,brand,price,description")
    .is("enriched_at", null).order("id").limit(limit);
  if (error) throw error;
  if (!batch?.length) return { enriched: 0, remaining: 0 };

  const input = batch.map((p) => ({ id: p.id, name: p.name, brand: p.brand, description: (p.description ?? "").slice(0, 1800) }));
  const { content } = await generate({
    models: FAST_MODELS,
    system: ENRICH_PROMPT,
    contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
    json: { schema: ENRICH_SCHEMA },
    temperature: 0.1,
  });
  const results: any[] = JSON.parse(textOf(content));
  const byId = new Map(results.map((r) => [r.id, r]));

  const merged = batch.map((p) => ({ ...p, ...(byId.get(p.id) ?? { category: "other", summary: p.name, skin_types: [], concerns: [] }) }));
  const vectors = await embed(merged.map(embedText), "RETRIEVAL_DOCUMENT");

  await Promise.all(merged.map((p, i) =>
    db.from("products").update({
      category: p.category, summary: p.summary, skin_types: p.skin_types, concerns: p.concerns,
      embedding: JSON.stringify(vectors[i]), enriched_at: new Date().toISOString(),
    }).eq("id", p.id)
  ));

  const { count } = await db.from("products").select("id", { count: "exact", head: true }).is("enriched_at", null);
  return { enriched: merged.length, remaining: count ?? 0 };
}

async function createStaff(email: string, password: string) {
  const { data, error } = await db.auth.admin.createUser({
    email, password, email_confirm: true, app_metadata: { role: "staff" },
  });
  if (error) throw error;
  return { id: data.user?.id, email };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const { data: cfg } = await db.from("admin_config").select("value").eq("key", "ingest_token").single();
  if (!cfg?.value || req.headers.get("x-ingest-token") !== cfg.value) return json({ error: "forbidden" }, 403);
  try {
    const body = await req.json();
    if (body.action === "load") return json(await load(body.products ?? []));
    if (body.action === "enrich") return json(await enrich(Math.min(body.limit ?? 12, 25)));
    if (body.action === "create_staff") return json(await createStaff(body.email, body.password));
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
