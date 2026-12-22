-- Products the assistant already suggested, looked up by the exact text of its earlier replies.
create or replace function public.shown_products(p_bot text, p_answers text[])
returns table (turn int, id bigint, name text, brand text, price numeric, in_stock boolean, category text, source_url text)
language sql stable
set search_path = public
as $$
  select distinct a.ord::int, p.id, p.name, p.brand, p.price, p.in_stock, p.category, p.source_url
  from unnest(p_answers) with ordinality as a(txt, ord)
  join public.chat_logs l on l.bot = p_bot and l.answer = a.txt
  join public.products p on p.id = any(l.product_ids)
  order by 1, 2;
$$;
revoke execute on function public.shown_products from public, anon, authenticated;
grant execute on function public.shown_products to service_role;
