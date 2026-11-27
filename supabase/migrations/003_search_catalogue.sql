-- Hybrid search: vector similarity blended with full-text rank, with exact filters.
create or replace function public.search_catalogue(
  query_embedding extensions.vector(768),
  query_text text,
  match_count int default 8,
  max_price numeric default null,
  min_price numeric default null,
  brand_filter text default null,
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
      and (brand_filter is null or lower(p.brand) = lower(brand_filter))
      and (not in_stock_only or p.in_stock)
      and not (p.id = any(exclude_ids))
  )
  select id, name, brand, price, in_stock, source_url, category, summary, skin_types, concerns,
         left(description, 1200), (sim * 0.8 + least(kw, 1) * 0.2)::float as score
  from candidates
  order by score desc
  limit match_count;
$$;
revoke execute on function public.search_catalogue from public, anon, authenticated;
