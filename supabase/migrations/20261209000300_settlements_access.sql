create function public.settlement_preview(p_seller uuid,p_period date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  start_at timestamptz;
  end_at timestamptz;
  summary jsonb;
  returned bigint;
begin
  if not public.is_admin() then raise exception 'Operação reservada ao administrador.' using errcode='42501'; end if;
  if p_period is null or not isfinite(p_period) or extract(day from p_period) <> 1 then raise exception 'Período inválido.'; end if;
  start_at:=p_period::timestamp at time zone 'America/Sao_Paulo';
  end_at:=(p_period+interval '1 month') at time zone 'America/Sao_Paulo';
  select coalesce(sum(m.quantity),0) into returned
    from public.stock_operations o join public.inventory_movements m on m.operation_id=o.id
    where o.kind='DEVOLUCAO' and o.seller_id=p_seller and o.created_at>=start_at and o.created_at<end_at;
  select jsonb_build_object('sales',coalesce(jsonb_agg(s.id order by s.id),'[]'::jsonb),
    'units',coalesce(sum(s.quantity),0),'gross',coalesce(sum(s.gross),0)::text,'fee',coalesce(sum(s.fee),0)::text,
    'net',coalesce(sum(s.net),0)::text,'returned',returned) into summary
    from public.sales s where s.seller_id=p_seller and s.sold_at>=start_at and s.sold_at<end_at and s.reversal_id is null
    and not exists(select 1 from public.settlement_items i where i.sale_id=s.id and i.released_at is null);
  return summary;
end $$;

create function public.close_settlement(p_id uuid,p_seller uuid,p_period date,p_preview jsonb,
  p_initial_payment numeric default null,p_paid_on date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare summary jsonb;
begin
  perform app_private.begin_admin_operation();
  if exists(select 1 from public.monthly_settlements where id=p_id and seller_id=p_seller and period=p_period) then return p_id; end if;
  if p_period>=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'O fechamento está disponível após o fim do mês.';
  end if;
  summary:=public.settlement_preview(p_seller,p_period);
  if summary is distinct from p_preview then raise exception 'Os dados mudaram. Consulte o resumo novamente.'; end if;
  if (summary->>'units')::bigint=0 then raise exception 'Nenhuma venda elegível para o fechamento.'; end if;
  insert into public.monthly_settlements(id,seller_id,period,units,returned,gross,fee,created_by)
    values(p_id,p_seller,p_period,(summary->>'units')::bigint,(summary->>'returned')::bigint,
      (summary->>'gross')::numeric,(summary->>'fee')::numeric,auth.uid());
  insert into public.settlement_items(settlement_id,sale_id)
    select p_id,value::uuid from jsonb_array_elements_text(summary->'sales');
  if p_initial_payment is not null or p_paid_on is not null then
    perform public.record_payment(p_id,p_id,p_initial_payment,p_paid_on);
  end if;
  return p_id;
end $$;

create function public.record_payment(p_id uuid,p_settlement uuid,p_amount numeric,p_paid_on date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare due numeric;
begin
  perform app_private.begin_admin_operation();
  if exists(select 1 from public.settlement_payments where id=p_id and settlement_id=p_settlement
    and amount=p_amount and paid_on=p_paid_on) then return p_id; end if;
  select s.net-coalesce((select sum(p.amount) from public.settlement_payments p where p.settlement_id=s.id and p.reversed_at is null),0)
    into due from public.monthly_settlements s where s.id=p_settlement and s.reversed_at is null;
  if due is null then raise exception 'Fechamento indisponível.'; end if;
  if p_amount is null or p_amount<=0 or p_amount>due or p_amount<>round(p_amount,2) then
    raise exception 'Informe um valor válido até o saldo pendente.';
  end if;
  if p_paid_on is null or not isfinite(p_paid_on) or p_paid_on>(now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'Informe uma data de pagamento válida.';
  end if;
  insert into public.settlement_payments(id,settlement_id,amount,paid_on,created_by)
    values(p_id,p_settlement,p_amount,p_paid_on,auth.uid());
  return p_id;
end $$;

create function public.reverse_finance(p_type text,p_id uuid,p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.begin_admin_operation();
  if coalesce(btrim(p_reason),'')='' then raise exception 'Informe o motivo do estorno.'; end if;
  if p_type='payment' then
    update public.settlement_payments set reversed_at=now(),reversed_by=auth.uid(),reversal_reason=btrim(p_reason)
      where id=p_id and reversed_at is null;
  elsif p_type='settlement' then
    if exists(select 1 from public.settlement_payments where settlement_id=p_id and reversed_at is null) then
      raise exception 'Estorne os pagamentos ativos antes de estornar o fechamento.';
    end if;
    update public.monthly_settlements set reversed_at=now(),reversed_by=auth.uid(),reversal_reason=btrim(p_reason)
      where id=p_id and reversed_at is null;
    if found then update public.settlement_items set released_at=now() where settlement_id=p_id and released_at is null; end if;
  else
    raise exception 'Tipo de estorno inválido.';
  end if;
end $$;

revoke execute on function public.settlement_preview(uuid,date),public.close_settlement(uuid,uuid,date,jsonb,numeric,date),
  public.record_payment(uuid,uuid,numeric,date),public.reverse_finance(text,uuid,text) from public,anon;
grant execute on function public.settlement_preview(uuid,date),public.close_settlement(uuid,uuid,date,jsonb,numeric,date),
  public.record_payment(uuid,uuid,numeric,date),public.reverse_finance(text,uuid,text) to authenticated;

-- Only the Edge Function can link an Auth account, after verifying the administrator.
create function public.link_seller_account(p_admin uuid,p_seller uuid,p_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  target public.sellers%rowtype;
  account uuid;
begin
  if not exists(select 1 from public.profiles where id=p_admin and role='admin') then
    raise exception 'Operação reservada ao administrador.' using errcode='42501';
  end if;
  select * into strict target from public.sellers where id=p_seller and active and email=p_email for update;
  if target.user_id is not null then return true; end if;
  select id into account from auth.users where lower(email)=target.email and invited_at is not null;
  if account is null then return false; end if;
  insert into public.profiles(id,role) values(account,'seller') on conflict do nothing;
  if not exists(select 1 from public.profiles where id=account and role='seller') then
    raise exception 'O acesso existente pertence a outro perfil.';
  end if;
  update public.sellers set user_id=account where id=p_seller;
  insert into public.audit_log(actor,entity,entity_id,action) values(p_admin,'sellers',p_seller,'LINK_ACCOUNT');
  return true;
end $$;
revoke execute on function public.link_seller_account(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.link_seller_account(uuid,uuid,text) to service_role;
