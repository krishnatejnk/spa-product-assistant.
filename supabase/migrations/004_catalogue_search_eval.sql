-- Brand matching that ignores case and punctuation ("Yon-Ka" == "YONKA"), prefix-aware ("Jane Iredale" matches "Jane Iredale Mineral Makeup").
create or replace function public.brand_key(t text) returns text
language sql immutable as $$ select regexp_replace(lower(coalesce(t,'')), '[^a-z0-9]', '', 'g') $$;

-- Hybrid search with exact category, brand, brand-exclusion, price and id filters. Used by the chat agent.
create or replace function public.catalogue_search(
  query_embedding extensions.vector(768),
  query_text text,
  match_count int default 8,
  max_price numeric default null,
  min_price numeric default null,
  brand_filter text default null,
  exclude_brand text default null,
  category_filter text[] default null,
  in_stock_only boolean default false,
  exclude_ids bigint[] default '{}'
) returns table (
  id bigint, name text, brand text, price numeric, in_stock boolean, source_url text,
  category text, summary text, skin_types text[], concerns text[], description text, score float
)
language sql stable
set search_path = public, extensions
as $$
  with candidates as (
    select p.*,
      1 - (p.embedding <=> query_embedding) as sim,
      ts_rank_cd(p.fts, websearch_to_tsquery('english', coalesce(query_text,''))) as kw
    from public.products p
    where p.embedding is not null
      and (max_price is null or p.price <= max_price)
      and (min_price is null or p.price >= min_price)
      and (brand_filter is null or public.brand_key(p.brand) like public.brand_key(brand_filter) || '%')
      and (exclude_brand is null or public.brand_key(p.brand) not like public.brand_key(exclude_brand) || '%')
      and (category_filter is null or p.category = any(category_filter))
      and (not in_stock_only or p.in_stock)
      and not (p.id = any(exclude_ids))
  )
  select id, name, brand, price, in_stock, source_url, category, summary, skin_types, concerns,
         left(description, 1200), (sim * 0.8 + least(kw, 1) * 0.2)::float as score
  from candidates
  order by score desc
  limit match_count;
$$;
revoke execute on function public.catalogue_search from public, anon, authenticated;

-- Evaluation results written by the eval Edge Function.
create table public.eval_results (
  id bigint generated always as identity primary key,
  run_id text not null,
  case_id text not null,
  bot text not null,
  question text not null,
  pass boolean not null,
  fails text[] default '{}',
  answer text,
  products jsonb,
  model text,
  latency_ms int,
  created_at timestamptz default now(),
  unique (run_id, case_id)
);
alter table public.eval_results enable row level security;
create policy "eval results are public" on public.eval_results for select using (true);
