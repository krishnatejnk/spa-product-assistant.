-- v2 adds price sorting for "cheapest" / "most expensive" questions.
create or replace function public.catalogue_search_v2(
  query_embedding extensions.vector(768),
  query_text text,
  match_count int default 8,
  max_price numeric default null,
  min_price numeric default null,
  brand_filter text default null,
  exclude_brand text default null,
  category_filter text[] default null,
  in_stock_only boolean default false,
  exclude_ids bigint[] default '{}',
  sort_by text default 'relevance'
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
  ), scored as (
    select *, (sim * 0.8 + least(kw, 1) * 0.2)::float as s from candidates
  )
  select id, name, brand, price, in_stock, source_url, category, summary, skin_types, concerns,
         left(description, 1200), s
  from scored
  order by
    case when sort_by = 'price_asc' then price end asc nulls last,
    case when sort_by = 'price_desc' then price end desc nulls last,
    s desc
  limit match_count;
$$;
revoke execute on function public.catalogue_search_v2 from public, anon, authenticated;
