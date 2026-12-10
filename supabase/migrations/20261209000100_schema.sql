create table public.profiles (
  id uuid primary key references auth.users,
  role text not null check (role in ('admin','seller'))
);

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  document text, phone text, email text, address text, notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique check (btrim(sku) <> ''),
  name text not null check (btrim(name) <> ''),
  category text, supplier_id uuid references public.suppliers, description text,
  photo_url text check (photo_url ~* '^https://[^[:space:]]+$'),
  cost numeric(14,2) not null check (cost >= 0 and cost <> 'NaN'::numeric),
  price numeric(14,2) not null check (price >= 0 and price <> 'NaN'::numeric),
  commission numeric(5,2) not null check (commission between 0 and 100),
  minimum integer not null default 0 check (minimum >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.sellers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles,
  name text not null check (btrim(name) <> ''),
  document text, phone text, address text, notes text,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (email)
);

create table public.inventory (
  product_id uuid primary key references public.products,
  quantity integer not null check (quantity >= 0)
);

create table public.seller_inventory (
  seller_id uuid references public.sellers,
  product_id uuid references public.products,
  quantity integer not null check (quantity >= 0),
  primary key (seller_id, product_id)
);

create table public.stock_operations (
  id uuid primary key,
  kind text not null check (kind in ('ENTRADA','DISTRIBUICAO','DEVOLUCAO','AJUSTE_POSITIVO','AJUSTE_NEGATIVO','VENDA','ESTORNO_VENDA')),
  seller_id uuid references public.sellers,
  notes text,
  created_by uuid not null references public.profiles,
  created_at timestamptz not null default now()
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null references public.stock_operations,
  product_id uuid not null references public.products,
  quantity integer not null check (quantity > 0),
  general_before integer check (general_before >= 0),
  general_after integer check (general_after >= 0),
  seller_before integer check (seller_before >= 0),
  seller_after integer check (seller_after >= 0),
  unique (operation_id, product_id)
);

create table public.sales (
  id uuid primary key references public.stock_operations,
  seller_id uuid not null references public.sellers,
  product_id uuid not null references public.products,
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  commission_rate numeric(5,2) not null check (commission_rate between 0 and 100),
  gross numeric(24,2) not null check (gross >= 0),
  fee numeric(24,2) not null check (fee between 0 and gross),
  net numeric(24,2) generated always as (gross-fee) stored,
  sold_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles,
  reversal_id uuid unique references public.stock_operations
);

create table public.monthly_settlements (
  id uuid primary key,
  seller_id uuid not null references public.sellers,
  period date not null check (extract(day from period) = 1),
  units bigint not null check (units > 0),
  returned bigint not null check (returned >= 0),
  gross numeric(26,2) not null check (gross >= 0),
  fee numeric(26,2) not null check (fee between 0 and gross),
  net numeric(26,2) generated always as (gross-fee) stored,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles,
  reversed_at timestamptz,
  reversed_by uuid references public.profiles,
  reversal_reason text
);
create unique index active_settlement_period on public.monthly_settlements(seller_id,period) where reversed_at is null;

create table public.settlement_items (
  settlement_id uuid references public.monthly_settlements,
  sale_id uuid references public.sales,
  released_at timestamptz,
  primary key (settlement_id, sale_id)
);
create unique index active_sale_settlement on public.settlement_items(sale_id) where released_at is null;

create table public.settlement_payments (
  id uuid primary key,
  settlement_id uuid not null references public.monthly_settlements,
  amount numeric(26,2) not null check (amount > 0),
  paid_on date not null,
  created_at timestamptz not null default now(),
  created_by uuid not null references public.profiles,
  reversed_at timestamptz,
  reversed_by uuid references public.profiles,
  reversal_reason text
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references public.profiles,
  entity text not null,
  entity_id uuid not null,
  action text not null,
  created_at timestamptz not null default now()
);

create index products_supplier on public.products(supplier_id);
create index seller_inventory_product on public.seller_inventory(product_id);
create index stock_operations_seller on public.stock_operations(seller_id, created_at);
create index inventory_movements_product on public.inventory_movements(product_id);
create index sales_seller_date on public.sales(seller_id,sold_at);
create index sales_product on public.sales(product_id);
create index settlements_seller on public.monthly_settlements(seller_id,period);
create index payments_settlement on public.settlement_payments(settlement_id);

create schema app_private;
revoke all on schema app_private from public;

create function public.is_admin() returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;

create function public.current_seller() returns uuid language sql stable security definer set search_path = ''
as $$ select s.id from public.sellers s join public.profiles p on p.id=s.user_id where p.id=auth.uid() and p.role='seller' and s.active $$;

do $$
declare tab text;
begin
  foreach tab in array array['profiles','suppliers','products','sellers','inventory','seller_inventory','stock_operations',
    'inventory_movements','sales','monthly_settlements','settlement_items','settlement_payments','audit_log'] loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('revoke all on public.%I from public, anon, authenticated',tab);
    execute format('grant select on public.%I to authenticated',tab);
    execute format('create policy admin_read on public.%I for select to authenticated using ((select public.is_admin()))',tab);
  end loop;
end $$;

create policy own_profile on public.profiles for select to authenticated using (id=auth.uid() and (select public.current_seller()) is not null);
create policy own_seller on public.sellers for select to authenticated using (id=(select public.current_seller()));
create policy own_inventory on public.seller_inventory for select to authenticated using (seller_id=(select public.current_seller()));
create policy own_stock_operations on public.stock_operations for select to authenticated using (seller_id=(select public.current_seller()));
-- Paired transfer rows also contain warehouse balances. Sellers read a projected RPC instead.
create policy own_sales on public.sales for select to authenticated using (seller_id=(select public.current_seller()));
create policy own_settlements on public.monthly_settlements for select to authenticated using (seller_id=(select public.current_seller()));
create policy own_items on public.settlement_items for select to authenticated using (
  exists(select 1 from public.monthly_settlements s where s.id=settlement_id and s.seller_id=(select public.current_seller()))
);
create policy own_payments on public.settlement_payments for select to authenticated using (
  exists(select 1 from public.monthly_settlements s where s.id=settlement_id and s.seller_id=(select public.current_seller()))
);
grant select on public.profiles, public.sellers to service_role;

create function public.seller_catalog() returns table(id uuid, sku text, name text, photo_url text, price numeric, commission numeric)
language sql stable security definer set search_path = '' as $$
  select p.id,p.sku,p.name,p.photo_url,p.price,p.commission from public.products p
  join public.seller_inventory i on i.product_id=p.id where i.seller_id=(select public.current_seller())
$$;

create function public.seller_movements() returns table(id uuid, operation_id uuid, product_id uuid, quantity integer, seller_before integer, seller_after integer)
language sql stable security definer set search_path = '' as $$
  select m.id,m.operation_id,m.product_id,m.quantity,m.seller_before,m.seller_after from public.inventory_movements m
  join public.stock_operations o on o.id=m.operation_id where o.seller_id=(select public.current_seller())
$$;

revoke execute on function public.is_admin(),public.current_seller(),public.seller_catalog(),public.seller_movements() from public, anon;
grant execute on function public.is_admin(),public.current_seller(),public.seller_catalog(),public.seller_movements() to authenticated;

grant insert(name,document,phone,email,address,notes,active),
  update(name,document,phone,email,address,notes,active) on public.suppliers to authenticated;
grant insert(sku,name,category,supplier_id,description,photo_url,cost,price,commission,minimum,active),
  update(sku,name,category,supplier_id,description,photo_url,cost,price,commission,minimum,active) on public.products to authenticated;
grant insert(name,document,phone,email,address,notes,active),
  update(name,document,phone,email,address,notes,active) on public.sellers to authenticated;

do $$
declare tab text;
begin
  foreach tab in array array['suppliers','products','sellers'] loop
    execute format('create policy admin_insert on public.%I for insert to authenticated with check ((select public.is_admin()))',tab);
    execute format('create policy admin_update on public.%I for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))',tab);
  end loop;
end $$;

create function app_private.log_catalog() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    insert into public.audit_log(actor,entity,entity_id,action) values(auth.uid(),tg_table_name,new.id,tg_op);
  end if;
  return new;
end $$;

create trigger audit_products after insert or update on public.products for each row execute function app_private.log_catalog();
create trigger audit_suppliers after insert or update on public.suppliers for each row execute function app_private.log_catalog();
create trigger audit_sellers after insert or update on public.sellers for each row execute function app_private.log_catalog();

create function app_private.keep_seller_login() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.user_id is not null and new.email is distinct from old.email then
    raise exception 'O e-mail vinculado ao acesso deve ser alterado pelo suporte.';
  end if;
  return new;
end $$;
create trigger seller_login_email before update on public.sellers for each row execute function app_private.keep_seller_login();
