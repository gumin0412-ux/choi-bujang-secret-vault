-- Run once as the project database administrator.
begin;

create table public.stage11_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  identity_scope text not null check (
    identity_scope = 'student' or identity_scope ~ '^judge:[0-9a-f-]{36}:[ab]$'
  ),
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{122}$'),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'denied', 'revoked', 'expired')),
  requested_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '15 minutes'),
  unique (owner_id, identity_scope, public_key)
);

create table public.stage11_used_proofs (
  device_id uuid not null references public.stage11_devices(id) on delete cascade,
  proof_id uuid not null,
  primary key (device_id, proof_id)
);

alter table public.stage11_devices enable row level security;
alter table public.stage11_used_proofs enable row level security;
revoke all on table public.stage11_devices, public.stage11_used_proofs
  from public, anon, authenticated, service_role;
grant select, insert (owner_id, identity_scope, public_key)
  on table public.stage11_devices to service_role;

-- Called by the server only after it verifies the signature against p_public_key.
-- The row lock orders authorization with administrator updates. The unique insert
-- chooses one winner across processes, including concurrent status/data requests.
create function public.stage11_consume_proof(
  p_device_id uuid, p_owner_id uuid, p_scope text, p_public_key text,
  p_proof_id uuid, p_issued_at bigint
) returns jsonb
language plpgsql volatile strict security definer set search_path = ''
as $$
declare
  device public.stage11_devices%rowtype;
  checked_at timestamptz;
begin
  select * into device from public.stage11_devices
    where id = p_device_id and owner_id = p_owner_id
      and identity_scope = p_scope and public_key = p_public_key
    for share;
  if not found then return null; end if;

  checked_at := clock_timestamp();
  if abs(extract(epoch from checked_at) - p_issued_at) > 60 then return null; end if;

  insert into public.stage11_used_proofs (device_id, proof_id)
    values (p_device_id, p_proof_id) on conflict (device_id, proof_id) do nothing;
  if not found then return null; end if;

  if device.status in ('pending', 'approved') and device.expires_at <= checked_at then
    device.status := 'expired';
  end if;
  return jsonb_build_object('status', device.status, 'expiresAt', device.expires_at);
end;
$$;

revoke all on function public.stage11_consume_proof(uuid, uuid, text, text, uuid, bigint)
  from public, anon, authenticated, service_role;
grant execute on function public.stage11_consume_proof(uuid, uuid, text, text, uuid, bigint)
  to service_role;

commit;
