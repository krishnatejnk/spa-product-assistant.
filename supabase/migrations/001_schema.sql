create extension if not exists vector with schema extensions;

create table public.products (
  id bigint generated always as identity primary key,
  source_url text unique not null,
  name text not null,
  brand text,
  price numeric(10,2),
  in_stock boolean default true,
  description text,
  category text,
  summary text,
  skin_types text[] default '{}',
  concerns text[] default '{}',
  enriched_at timestamptz,
  embedding extensions.vector(768),
  fts tsvector generated always as (
    to_tsvector('english', coalesce(name,'') || ' ' || coalesce(brand,'') || ' ' || coalesce(category,'') || ' ' || coalesce(summary,'') || ' ' || coalesce(description,''))
  ) stored,
  created_at timestamptz default now()
);
create index products_fts_idx on public.products using gin (fts);
create index products_embedding_idx on public.products using hnsw (embedding extensions.vector_cosine_ops);
create index products_brand_idx on public.products (lower(brand));

create table public.chat_logs (
  id bigint generated always as identity primary key,
  bot text not null check (bot in ('staff','customer')),
  session_id text,
  question text not null,
  answer text,
  product_ids bigint[],
  latency_ms int,
  created_at timestamptz default now()
);

alter table public.products enable row level security;
alter table public.chat_logs enable row level security;
create policy "catalogue is public" on public.products for select using (true);
