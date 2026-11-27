# Spa Product Assistant

**Live demo:** https://spa-product-assistant.vercel.app · [How it works](https://spa-product-assistant.vercel.app/about) · [Staff app](https://spa-product-assistant.vercel.app/staff) (demo login `demo.staff@spa-assistant.dev` / `SpaDemo2026!`)

**Eval:** 46/46 scripted cases passing ([results](evals/results.md))

Two Gemini-powered product-recommendation chatbots for a spa boutique, built on a real 456-product catalogue:

- **Customer advisor:** an embeddable chat widget (one `<script>` tag, shadow DOM) that recommends products and nudges toward a sale.
- **Staff assistant:** a mobile web app behind Supabase Auth that gives staff ingredient-level detail, usage, contraindications and comparisons.

Both answer only from products the retrieval tools return, enforced in code rather than only by the prompt:

- The first model step is forced to call a search tool (`tool_config` mode `ANY`), so no answer is written from the model's memory.
- Every dollar amount in an answer is checked against the prices of the products actually retrieved. A mismatch triggers one corrective regeneration, then a safe fallback.
- Product cards only render for IDs the tools returned.

## Architecture

```
Browser (Vercel static)                   Supabase
┌───────────────────┐   POST /chat     ┌──────────────────────────────┐
│ widget.js         │ ───────────────▶ │ Edge Function: chat          │
│ staff.html (Auth) │                  │  ├─ persona + staff role check│
└───────────────────┘                  │  ├─ Gemini tool-calling loop  │──▶ Gemini API
                                       │  │   search_products          │
                                       │  │   get_product              │
                                       │  ├─ price-grounding check     │
                                       │  └─ chat_logs                 │
                                       │ Postgres + pgvector           │
                                       │  products (768-d, HNSW, FTS)  │
                                       │  catalogue_search_v2() hybrid │
                                       │ Edge Function: ingest (admin) │
                                       │  load → enrich → embed        │
                                       │ Edge Function: eval (admin)   │
                                       │  scripted cases → eval_results│
                                       └──────────────────────────────┘
```

- **Retrieval:** `catalogue_search_v2()` blends cosine similarity (0.8) with `ts_rank_cd` full-text rank (0.2) and applies exact filters: price range, category, brand, brand exclusion, stock, excluded IDs, plus optional price sorting for "cheapest". Brand matching ignores case and punctuation ("Yon-Ka" finds "YONKA"). These filters make "cheaper than X", "same brand, different type" and "an alternative to brand B" reliable.
- **Enrichment:** Gemini Flash-Lite with a JSON schema assigns one of 21 categories, a factual summary, skin types and concerns per product, using only the product's own text. Then `gemini-embedding-001` embeds it at 768 dimensions.
- **Agent loop:** up to 5 tool-calling steps with low thinking effort, a 20 s per-call timeout, and fallback across models (Gemini 3.5 Flash-Lite, 3.1 Flash-Lite, 3.6 Flash) on 429/503/timeout. Typical response: 1.5–3 s.
- **Security:** RLS on all tables; the search RPC isn't callable by anon or authenticated roles; the staff bot requires `app_metadata.role = "staff"`, which only the service role can set; the admin pipeline needs a token stored in a service-role-only table.

## Layout

```
supabase/
  functions/chat/index.ts      agent + personas + tools
  functions/ingest/index.ts    load / enrich / embed / create_staff
  functions/eval/index.ts      runs evals/questions.json against the live API, grades, stores results
  functions/_shared/gemini.ts  REST client: generate (tools, JSON, fallback) + embeddings
  migrations/                  schema, search function, admin config
web/
  index.html    demo storefront (reads catalogue via REST + RLS)
  widget.js     embeddable customer advisor
  staff.html    staff login + chat
  about.html    how it works + live eval stats
evals/
  questions.json   46 scripted cases with automatic checks
  results.md       latest run, case by case
```

## Running it

1. Create a Supabase project and apply `supabase/migrations/*.sql`.
2. Set the `GEMINI_API_KEY` Edge Function secret. Insert an admin token into `admin_config` (`key = 'ingest_token'`).
3. Deploy the functions: `supabase functions deploy chat ingest eval`.
4. Load products: `POST /functions/v1/ingest {"action":"load","products":[...]}` with the `x-ingest-token` header. Then call `{"action":"enrich"}` until `remaining` is 0.
5. Create a staff user: `{"action":"create_staff","email":"...","password":"..."}`.
6. Put your project URL and publishable key in `web/config.js` and deploy `web/` as a static site (`npx vercel web/`, or import the repo in Vercel with root directory `web`).
7. Run the evals: `POST /functions/v1/eval {"run_id":"r1","from":0,"to":10}` in batches of about 10.

## Evaluation

`evals/questions.json` holds 46 cases: 31 customer and 15 staff, including multi-turn follow-ups, price limits, brand filters, "cheaper than X", brand alternatives, products the store doesn't carry, medical and pregnancy questions, and a prompt-injection attempt. The `eval` function runs them against the deployed chat endpoint and grades each one on product presence, category, price bounds, brand, cheaper-than, gap acknowledgement, professional referral, no prompt leak, and price grounding (every dollar figure must belong to a real catalogue product). Results land in `eval_results`.

What the evals caught along the way:
- An answer that invented three products and prices without searching. Fixed by forcing a search on step 0 and adding the price-grounding check.
- "Cheaper alternative to Yon-Ka" returning only Yon-Ka body lotions. Fixed with category and brand-exclusion filters.
- Pregnancy and diabetes questions missing a doctor referral. Fixed with an explicit rule.
- "Cheapest moisturizer?" returning an $82 product when a $19.90 one exists. Fixed by adding price sorting to the search tool.

## Embedding on Shopify

Add to `theme.liquid` before `</body>`:

```html
<script src="https://<your-host>/widget.js"
        data-supabase-url="https://<project>.supabase.co"
        data-key="<publishable key>"
        data-store="Your Store" defer></script>
```

## Data note

This is an unofficial portfolio demo. Product data came from the public online shop of a Halifax skincare boutique. The demo isn't affiliated with that business, uses no logos or branding, and every product card links back to the original store.
