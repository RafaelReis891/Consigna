create function app_private.begin_admin_operation() returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Operação reservada ao administrador.' using errcode='42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(846208,1);
end $$;

create function app_private.move_stock(p_id uuid, p_kind text, p_seller uuid, p_items jsonb, p_notes text)
returns void language plpgsql set search_path = '' as $$
declare
  item record;
  general_delta integer;
  seller_delta integer;
  g_before integer;
  s_before integer;
  g_after integer;
  s_after integer;
  product_active boolean;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'Informe entre 1 e 100 produtos.';
  end if;
  if p_kind in ('DISTRIBUICAO','VENDA','DEVOLUCAO','ESTORNO_VENDA') and p_seller is null
    or p_kind='ENTRADA' and p_seller is not null then
    raise exception 'Selecione o local de estoque correto.';
  end if;
  if p_seller is not null then
    perform 1 from public.sellers where id=p_seller and (active or p_kind in ('DEVOLUCAO','ESTORNO_VENDA','AJUSTE_POSITIVO','AJUSTE_NEGATIVO')) for share;
    if not found then raise exception 'Vendedor indisponível.'; end if;
  end if;
  insert into public.stock_operations(id,kind,seller_id,notes,created_by)
    values(p_id,p_kind,p_seller,nullif(btrim(p_notes),''),auth.uid());
  for item in select * from jsonb_to_recordset(p_items) as line(product_id uuid, quantity integer) order by product_id loop
    if item.quantity is null or item.quantity <= 0 then raise exception 'Informe quantidades inteiras positivas.'; end if;
    select active into product_active from public.products where id=item.product_id for share;
    if not found or (not product_active and p_kind in ('ENTRADA','DISTRIBUICAO')) then
      raise exception 'Produto indisponível para esta operação.';
    end if;

    general_delta := case
      when p_kind in ('ENTRADA','DEVOLUCAO') or (p_kind='AJUSTE_POSITIVO' and p_seller is null) then item.quantity
      when p_kind='DISTRIBUICAO' or (p_kind='AJUSTE_NEGATIVO' and p_seller is null) then -item.quantity
    end;
    seller_delta := case
      when p_kind in ('DISTRIBUICAO','ESTORNO_VENDA') or (p_kind='AJUSTE_POSITIVO' and p_seller is not null) then item.quantity
      when p_kind in ('DEVOLUCAO','VENDA') or (p_kind='AJUSTE_NEGATIVO' and p_seller is not null) then -item.quantity
    end;
    g_before:=null; g_after:=null; s_before:=null; s_after:=null;
    if general_delta is not null then
      insert into public.inventory values(item.product_id,0) on conflict do nothing;
      select quantity into g_before from public.inventory where product_id=item.product_id for update;
      g_after:=g_before+general_delta;
      if g_after<0 then raise exception 'Saldo insuficiente no estoque geral.'; end if;
      update public.inventory set quantity=g_after where product_id=item.product_id;
    end if;
    if seller_delta is not null then
      insert into public.seller_inventory values(p_seller,item.product_id,0) on conflict do nothing;
      select quantity into s_before from public.seller_inventory where seller_id=p_seller and product_id=item.product_id for update;
      s_after:=s_before+seller_delta;
      if s_after<0 then raise exception 'Saldo insuficiente no estoque do vendedor.'; end if;
      update public.seller_inventory set quantity=s_after where seller_id=p_seller and product_id=item.product_id;
    end if;
    insert into public.inventory_movements(operation_id,product_id,quantity,general_before,general_after,seller_before,seller_after)
      values(p_id,item.product_id,item.quantity,g_before,g_after,s_before,s_after);
  end loop;
end $$;

create function public.record_stock(p_id uuid,p_kind text,p_seller uuid,p_items jsonb,p_notes text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.begin_admin_operation();
  if p_kind is null or p_kind not in ('ENTRADA','DISTRIBUICAO','DEVOLUCAO','AJUSTE_POSITIVO','AJUSTE_NEGATIVO') then
    raise exception 'Movimentação inválida.';
  end if;
  if exists(select 1 from public.stock_operations where id=p_id and kind=p_kind and seller_id is not distinct from p_seller) then return p_id; end if;
  if p_kind like 'AJUSTE%' and coalesce(btrim(p_notes),'')='' then raise exception 'Informe o motivo do ajuste.'; end if;
  perform app_private.move_stock(p_id,p_kind,p_seller,p_items,p_notes);
  return p_id;
end $$;

create function public.record_sale(p_id uuid,p_seller uuid,p_product uuid,p_quantity integer,p_sold_at timestamptz,
  p_unit_price numeric,p_commission_rate numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  product public.products%rowtype;
  sale_gross numeric;
begin
  perform app_private.begin_admin_operation();
  if exists(select 1 from public.sales where id=p_id and seller_id=p_seller and product_id=p_product
    and quantity=p_quantity and sold_at=p_sold_at) then return p_id; end if;
  if p_sold_at is null or not isfinite(p_sold_at) or p_sold_at>clock_timestamp() then raise exception 'Informe uma data de venda válida.'; end if;
  if exists(select 1 from public.monthly_settlements where seller_id=p_seller and reversed_at is null
    and period=date_trunc('month',p_sold_at at time zone 'America/Sao_Paulo')::date) then
    raise exception 'Este mês já foi fechado para o vendedor. Estorne o fechamento para corrigir o período.';
  end if;
  select * into strict product from public.products where id=p_product for share;
  if product.price is distinct from p_unit_price or product.commission is distinct from p_commission_rate then
    raise exception 'O preço ou a comissão mudou. Atualize os dados antes de confirmar.';
  end if;
  perform app_private.move_stock(p_id,'VENDA',p_seller,jsonb_build_array(jsonb_build_object('product_id',p_product,'quantity',p_quantity)),null);
  sale_gross:=product.price*p_quantity;
  insert into public.sales(id,seller_id,product_id,quantity,unit_price,commission_rate,gross,fee,sold_at,created_by)
    values(p_id,p_seller,p_product,p_quantity,product.price,product.commission,sale_gross,round(sale_gross*product.commission/100,2),p_sold_at,auth.uid());
  return p_id;
end $$;

create function public.reverse_sale(p_id uuid,p_sale uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare sale public.sales%rowtype;
begin
  perform app_private.begin_admin_operation();
  select * into strict sale from public.sales where id=p_sale;
  if sale.reversal_id=p_id then return; end if;
  if sale.reversal_id is not null then raise exception 'Venda já estornada.'; end if;
  if coalesce(btrim(p_reason),'')='' then raise exception 'Informe o motivo do estorno.'; end if;
  if exists(select 1 from public.settlement_items where sale_id=p_sale and released_at is null) then
    raise exception 'Estorne o fechamento que contém esta venda antes de cancelá-la.';
  end if;
  perform app_private.move_stock(p_id,'ESTORNO_VENDA',sale.seller_id,
    jsonb_build_array(jsonb_build_object('product_id',sale.product_id,'quantity',sale.quantity)),p_reason);
  update public.sales set reversal_id=p_id where id=p_sale;
end $$;

revoke execute on function public.record_stock(uuid,text,uuid,jsonb,text),public.record_sale(uuid,uuid,uuid,integer,timestamptz,numeric,numeric),
  public.reverse_sale(uuid,uuid,text) from public,anon;
grant execute on function public.record_stock(uuid,text,uuid,jsonb,text),public.record_sale(uuid,uuid,uuid,integer,timestamptz,numeric,numeric),
  public.reverse_sale(uuid,uuid,text) to authenticated;
