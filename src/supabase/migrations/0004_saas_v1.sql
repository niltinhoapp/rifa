-- ==============================================================================
-- MIGRATION: 0004_saas_v1.sql
-- OBJETIVO: MVP Multi-Organizador do SaaS de Rifas (Pix manual e Privacidade Estrita)
-- ESCOPO:
--   1. Colunas de chave Pix por rifa (pix_key), idempotência (creation_key) e payments.paid_at.
--   2. Correção de ambiguidade PL/pgSQL em confirm_order_manual.
--   3. Trigger seed_raffle_numbers (SECURITY DEFINER + generate_series 1..N).
--   4. RPCs transacionais: create_workspace, create_raffle_saas e get_public_raffle_numbers.
--   5. Privacidade estrita: grade pública entrega SOMENTE (number, status); nome, telefone
--      e vínculo com pedido (order_id / orders) ficam exclusivos do painel privado da rifa.
-- ==============================================================================

-- 1. NOVAS COLUNAS EM PUBLIC.RAFFLES E CORREÇÃO DE SCHEMA EM PUBLIC.PAYMENTS
alter table public.raffles add column if not exists pix_key text null;
alter table public.raffles add column if not exists creation_key text null;
alter table public.payments add column if not exists paid_at timestamptz null;

create unique index if not exists uq_raffles_workspace_creation_key
  on public.raffles(workspace_id, creation_key)
  where creation_key is not null;

-- 2. CONFIRMAÇÃO MANUAL ATÔMICA DE PEDIDO (INCLUINDO PÓS-VENCIMENTO COM VALIDAÇÃO INTEGRAL)
drop function if exists public.confirm_order_manual(uuid, uuid);
drop function if exists public.confirm_order_manual(uuid, uuid, boolean);

create or replace function public.confirm_order_manual(
  p_order_id uuid,
  p_admin_id uuid default null,
  p_allow_expired boolean default false
)
returns table(
  order_id uuid,
  numbers_confirmed int,
  status text,
  already_confirmed boolean
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
declare
  v_order public.orders%rowtype;
  v_payment public.payments%rowtype;
  v_confirmed_by uuid;
  v_admin_role text;
  v_expected_numbers int[];
  v_actual_order_numbers_count int;
  v_locked_count int := 0;
  v_payment_count int;
  v_num record;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_order
  from public.orders o
  where o.id = p_order_id
  for update;

  if not found then
    raise exception 'Pedido não encontrado: %', p_order_id;
  end if;

  if auth.uid() is not null then
    v_confirmed_by := auth.uid();

    select wm.role into v_admin_role
    from public.workspace_members wm
    where wm.workspace_id = v_order.workspace_id
      and wm.user_id = auth.uid();

    if not found or v_admin_role not in ('owner', 'admin') then
      raise exception 'Acesso não autorizado: usuário não possui papel administrativo neste workspace';
    end if;
  else
    if current_setting('request.jwt.claim.role', true) <> 'service_role' and current_user <> 'service_role' then
      raise exception 'Acesso não autorizado: operação requer autenticação de administrador ou service_role';
    end if;
    v_confirmed_by := p_admin_id;
  end if;

  -- Idempotência estrita: se o pedido já foi confirmado, retorna sem duplicar baixa
  if v_order.status = 'paid' then
    select count(*) into v_locked_count
    from public.raffle_numbers rn
    where rn.order_id = v_order.id
      and rn.status = 'paid';

    return query select v_order.id, v_locked_count, 'paid'::text, true;
    return;
  end if;

  if v_order.status = 'cancelled' then
    raise exception 'Pedido cancelado não pode ser confirmado';
  end if;

  if not p_allow_expired and v_order.expires_at <= v_now then
    raise exception 'Confirmação recusada: O prazo de 24 horas deste pedido expirou em % (horário atual: %).', v_order.expires_at, v_now;
  end if;

  -- Carrega todos os números originais do pedido
  select array_agg(oi.number order by oi.number asc) into v_expected_numbers
  from public.order_items oi
  where oi.order_id = v_order.id;

  if v_expected_numbers is null or array_length(v_expected_numbers, 1) is null or array_length(v_expected_numbers, 1) = 0 then
    raise exception 'Inconsistência estrutural: nenhum item encontrado para o pedido %', v_order.id;
  end if;

  -- Trava todas as cotas originais em ordem crescente (prevenção de deadlock) e valida propriedade integral
  v_locked_count := 0;
  for v_num in
    select rn.id, rn.number, rn.status, rn.locked_until, rn.order_id
    from public.raffle_numbers rn
    where rn.raffle_id = v_order.raffle_id
      and rn.number = any(v_expected_numbers)
    order by rn.number asc
    for update
  loop
    if v_num.order_id is distinct from v_order.id then
      raise exception 'Confirmação recusada: cota % foi liberada ou reatribuída a outro pedido', v_num.number;
    end if;

    if v_num.status <> 'reserved' then
      raise exception 'Confirmação recusada: cota % está com status % (esperado: reserved)', v_num.number, v_num.status;
    end if;

    if not p_allow_expired and (v_num.locked_until is null or v_num.locked_until <= v_now) then
      raise exception 'Confirmação recusada: a reserva da cota % expirou em %', v_num.number, v_num.locked_until;
    end if;

    v_locked_count := v_locked_count + 1;
  end loop;

  if v_locked_count <> array_length(v_expected_numbers, 1) then
    raise exception 'Confirmação recusada: nem todas as cotas originais estão disponíveis para este pedido (esperado: %, válidas: %)', array_length(v_expected_numbers, 1), v_locked_count;
  end if;

  select count(*) into v_actual_order_numbers_count
  from public.raffle_numbers rn
  where rn.order_id = v_order.id;

  if v_actual_order_numbers_count <> array_length(v_expected_numbers, 1) then
    raise exception 'Confirmação recusada: divergência na quantidade de cotas vinculadas ao pedido (vinculadas: %, itens esperados: %)', v_actual_order_numbers_count, array_length(v_expected_numbers, 1);
  end if;

  select count(*) into v_payment_count
  from public.payments p
  where p.order_id = v_order.id;

  if v_payment_count = 0 then
    raise exception 'Inconsistência financeira: nenhum registro de pagamento encontrado para o pedido %', v_order.id;
  end if;

  if v_payment_count > 1 then
    raise exception 'Inconsistência financeira: múltiplos registros de pagamento encontrados para o pedido % (total: %)', v_order.id, v_payment_count;
  end if;

  select * into v_payment
  from public.payments p
  where p.order_id = v_order.id
  for update;

  if v_payment.status = 'rejected' then
    raise exception 'Confirmação recusada: o pagamento associado ao pedido % está rejeitado', v_order.id;
  end if;

  if v_payment.status <> 'pending' then
    raise exception 'Confirmação recusada: status de pagamento inválido para confirmação manual: % (esperado: pending)', v_payment.status;
  end if;

  -- Atualização atômica conjunta: pagamento, pedido e todos os números vinculados
  update public.payments p
  set status = 'confirmed',
      paid_at = v_now,
      confirmed_at = v_now,
      confirmed_by = v_confirmed_by,
      updated_at = v_now
  where p.id = v_payment.id;

  update public.orders o
  set status = 'paid',
      updated_at = v_now
  where o.id = v_order.id;

  update public.raffle_numbers rn
  set status = 'paid',
      locked_until = null,
      confirmed_at = v_now,
      updated_at = v_now
  where rn.raffle_id = v_order.raffle_id
    and rn.number = any(v_expected_numbers)
    and rn.order_id = v_order.id
    and rn.status = 'reserved';

  return query select v_order.id, v_locked_count, 'paid'::text, false;
end;
$$;

revoke all on function public.confirm_order_manual(uuid, uuid, boolean) from public;
revoke all on function public.confirm_order_manual(uuid, uuid, boolean) from anon;
grant execute on function public.confirm_order_manual(uuid, uuid, boolean) to authenticated, service_role;

-- 3. HELPER DE PAPEL ADMINISTRATIVO NO WORKSPACE
create or replace function public.is_workspace_admin(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.workspace_members wm
    where wm.workspace_id = p_workspace_id
      and wm.user_id = auth.uid()
      and wm.role in ('owner', 'admin')
  );
$$;

revoke all on function public.is_workspace_admin(uuid) from public;
grant execute on function public.is_workspace_admin(uuid) to authenticated, service_role;

-- 4. TRIGGER DE GERAÇÃO EXATA DE NÚMEROS (1..total_numbers)
create or replace function public.seed_raffle_numbers()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if (select count(*) from public.raffle_numbers where raffle_id = new.id) > 0 then
    return new;
  end if;

  insert into public.raffle_numbers (raffle_id, number, status)
  select new.id, g, 'free'::public.number_status
  from generate_series(1, new.total_numbers) as g
  on conflict (raffle_id, number) do nothing;

  return new;
end;
$$;

drop trigger if exists trg_seed_raffle_numbers on public.raffles;
create trigger trg_seed_raffle_numbers
after insert on public.raffles
for each row execute function public.seed_raffle_numbers();

-- 5. RPC: CRIAÇÃO IDEMPOTENTE DE WORKSPACE (ORGANIZAÇÃO DO ORGANIZADOR)
create or replace function public.create_workspace(
  p_name text default 'Minha Organização'
)
returns table(
  workspace_id uuid,
  name text,
  slug text,
  already_existed boolean
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_existing record;
  v_clean_name text;
  v_base_slug text;
  v_slug text;
  v_ws_id uuid;
begin
  if v_uid is null then
    raise exception 'Não autenticado';
  end if;

  select w.id, w.name, w.slug
    into v_existing
  from public.workspace_members wm
  join public.workspaces w on w.id = wm.workspace_id
  where wm.user_id = v_uid
  order by wm.created_at asc
  limit 1;

  if found then
    return query select v_existing.id, v_existing.name, v_existing.slug, true;
    return;
  end if;

  v_clean_name := coalesce(nullif(trim(p_name), ''), 'Minha Organização');
  if length(v_clean_name) < 2 then
    raise exception 'Informe um nome válido para sua organização (mínimo 2 caracteres)';
  end if;

  v_base_slug := trim(both '-' from regexp_replace(lower(v_clean_name), '[^a-z0-9]+', '-', 'g'));
  if v_base_slug = '' then
    v_base_slug := 'org';
  end if;

  v_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  insert into public.workspaces (name, slug)
  values (v_clean_name, v_slug)
  returning id into v_ws_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (v_ws_id, v_uid, 'owner');

  return query select v_ws_id, v_clean_name, v_slug, false;
end;
$$;

revoke all on function public.create_workspace(text) from public;
revoke all on function public.create_workspace(text) from anon;
grant execute on function public.create_workspace(text) to authenticated, service_role;

-- 6. RPC: CRIAÇÃO TRANSACIONAL E IDEMPOTENTE DE RIFA SAAS
create or replace function public.create_raffle_saas(
  p_workspace_id uuid,
  p_title text,
  p_prize_title text,
  p_price_cents int,
  p_total_numbers int,
  p_pix_key text,
  p_description text default null,
  p_payment_instructions text default null,
  p_creation_key text default null
)
returns table(
  raffle_id uuid,
  slug text,
  total_numbers int,
  already_existed boolean
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_clean_title text;
  v_clean_prize text;
  v_clean_pix text;
  v_clean_desc text;
  v_clean_inst text;
  v_clean_key text;
  v_existing record;
  v_base_slug text;
  v_slug text;
  v_raffle_id uuid;
  v_gen_count int;
  v_min_num int;
  v_max_num int;
begin
  if v_uid is null then
    raise exception 'Não autenticado';
  end if;

  if p_workspace_id is null then
    raise exception 'Organização inválida';
  end if;

  select wm.role into v_role
  from public.workspace_members wm
  where wm.workspace_id = p_workspace_id
    and wm.user_id = v_uid;

  if not found or v_role not in ('owner', 'admin') then
    raise exception 'Acesso não autorizado para criar rifas nesta organização';
  end if;

  v_clean_key := nullif(trim(coalesce(p_creation_key, '')), '');

  if v_clean_key is not null then
    select r.id, r.slug, r.total_numbers
      into v_existing
    from public.raffles r
    where r.workspace_id = p_workspace_id
      and r.creation_key = v_clean_key
    limit 1;

    if found then
      return query select v_existing.id, v_existing.slug, v_existing.total_numbers, true;
      return;
    end if;
  end if;

  v_clean_title := trim(coalesce(p_title, ''));
  v_clean_prize := coalesce(nullif(trim(coalesce(p_prize_title, '')), ''), v_clean_title);
  v_clean_pix := trim(coalesce(p_pix_key, ''));
  v_clean_desc := nullif(trim(coalesce(p_description, '')), '');
  v_clean_inst := nullif(trim(coalesce(p_payment_instructions, '')), '');

  if length(v_clean_title) < 2 then
    raise exception 'Título ou prêmio deve ter pelo menos 2 caracteres';
  end if;

  if p_price_cents is null or p_price_cents <= 0 then
    raise exception 'Valor por número deve ser maior que zero';
  end if;

  if p_total_numbers is null or p_total_numbers < 1 or p_total_numbers > 10000 then
    raise exception 'Quantidade de números inválida (permitido entre 1 e 10.000)';
  end if;

  if length(v_clean_pix) < 3 then
    raise exception 'Informe uma chave Pix válida para recebimento';
  end if;

  v_base_slug := trim(both '-' from regexp_replace(lower(v_clean_title), '[^a-z0-9]+', '-', 'g'));
  if v_base_slug = '' then
    v_base_slug := 'rifa';
  end if;

  v_slug := v_base_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);

  insert into public.raffles (
    workspace_id,
    title,
    description,
    prize_title,
    price_cents,
    total_numbers,
    slug,
    status,
    reserve_minutes,
    reserve_unit,
    reserve_value,
    payment_mode,
    payment_instructions,
    pix_key,
    creation_key
  )
  values (
    p_workspace_id,
    v_clean_title,
    v_clean_desc,
    v_clean_prize,
    p_price_cents,
    p_total_numbers,
    v_slug,
    'active',
    15,
    'hours',
    24,
    'pix_manual',
    v_clean_inst,
    v_clean_pix,
    v_clean_key
  )
  returning id into v_raffle_id;

  select count(*), min(rn.number), max(rn.number)
    into v_gen_count, v_min_num, v_max_num
  from public.raffle_numbers rn
  where rn.raffle_id = v_raffle_id;

  if v_gen_count <> p_total_numbers or v_min_num <> 1 or v_max_num <> p_total_numbers then
    raise exception 'Falha na geração das cotas: esperado 1..% (% cotas), obtido %..% (% cotas)',
      p_total_numbers, p_total_numbers, v_min_num, v_max_num, v_gen_count;
  end if;

  return query select v_raffle_id, v_slug, p_total_numbers, false;
end;
$$;

revoke all on function public.create_raffle_saas(uuid, text, text, int, int, text, text, text, text) from public;
revoke all on function public.create_raffle_saas(uuid, text, text, int, int, text, text, text, text) from anon;
grant execute on function public.create_raffle_saas(uuid, text, text, int, int, text, text, text, text) to authenticated, service_role;

-- 7. RPC PÚBLICA DA GRADE: ENTREGA EXCLUSIVAMENTE (number, status)
-- Avalia expiração de 24h internamente no banco sem jamais expor locked_until, order_id,
-- buyer_name ou buyer_phone para visitantes ou outros organizadores.
create or replace function public.get_public_raffle_numbers(
  p_raffle_slug text
)
returns table(
  number int,
  status public.number_status
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    rn.number,
    case
      when rn.status = 'reserved'
           and rn.locked_until is not null
           and rn.locked_until <= clock_timestamp()
        then 'free'::public.number_status
      else rn.status
    end as status
  from public.raffle_numbers rn
  join public.raffles r on r.id = rn.raffle_id
  where r.slug = p_raffle_slug
    and r.status = 'active'
    and rn.status in ('free', 'reserved', 'paid')
  order by rn.number asc;
$$;

revoke all on function public.get_public_raffle_numbers(text) from public;
grant execute on function public.get_public_raffle_numbers(text) to anon, authenticated, service_role;

-- 8. RLS COMPLETO E ISOLAMENTO ESTRITO ENTRE ORGANIZADORES
drop policy if exists "order_items_select_member" on public.order_items;
create policy "order_items_select_member"
on public.order_items for select
to authenticated
using (
  exists (
    select 1
    from public.orders o
    where o.id = order_id
      and public.is_workspace_member(o.workspace_id)
  )
);

drop policy if exists "raffles_rw_member" on public.raffles;
drop policy if exists "raffles_select_member" on public.raffles;
drop policy if exists "raffles_write_admin" on public.raffles;

create policy "raffles_select_member"
on public.raffles for select
to authenticated
using (public.is_workspace_member(workspace_id));

create policy "raffles_write_admin"
on public.raffles for all
to authenticated
using (public.is_workspace_admin(workspace_id))
with check (public.is_workspace_admin(workspace_id));

drop policy if exists "numbers_update_member" on public.raffle_numbers;
create policy "numbers_update_member"
on public.raffle_numbers for update
to authenticated
using (
  exists (
    select 1
    from public.raffles r
    where r.id = raffle_id
      and public.is_workspace_admin(r.workspace_id)
  )
)
with check (
  exists (
    select 1
    from public.raffles r
    where r.id = raffle_id
      and public.is_workspace_admin(r.workspace_id)
  )
);

-- 9. BLOQUEIO TOTAL DE LEITURA DIRETA DE TABELAS PRIVADAS E DE RAFFLE_NUMBERS PARA ANON
-- A grade pública lê números SOMENTE via get_public_raffle_numbers(slug) -> (number, status).
drop policy if exists "numbers_select_public_active" on public.raffle_numbers;

revoke all on table public.workspaces from anon;
revoke all on table public.workspace_members from anon;
revoke all on table public.raffle_numbers from anon;
revoke all on table public.orders from anon;
revoke all on table public.order_items from anon;
revoke all on table public.payments from anon;

revoke all on table public.raffles from anon;
grant select (
  title,
  description,
  prize_title,
  prize_description,
  price_cents,
  total_numbers,
  slug,
  status,
  payment_mode,
  payment_instructions,
  pix_key,
  draw_date
) on table public.raffles to anon;

grant select, insert, update, delete on table public.raffles to authenticated;
grant select, update on table public.raffle_numbers to authenticated;
grant select on table public.workspaces, public.workspace_members, public.orders, public.order_items, public.payments to authenticated;

do $$
begin
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'expire_order_reservations'
  ) then
    revoke execute on function public.expire_order_reservations(uuid) from anon;
  end if;
end $$;

-- Preserve the version on payment so that a repeated confirmation stays idempotent.
alter table public.raffle_numbers add column if not exists reservation_version uuid not null default gen_random_uuid();
create or replace function public.refresh_reservation_version()
returns trigger language plpgsql as $$
begin
  new.reservation_version := gen_random_uuid();
  return new;
end;
$$;
drop trigger if exists refresh_reservation_version on public.raffle_numbers;
create trigger refresh_reservation_version before update on public.raffle_numbers
for each row when (new.status <> 'paid')
execute function public.refresh_reservation_version();
