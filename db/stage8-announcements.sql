-- One-time setup in the project's Supabase SQL Editor.
begin;

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  audience text not null check (audience in ('class', 'instructor')),
  title text not null,
  body text not null
);

alter table public.announcements enable row level security;
revoke all on table public.announcements from public, anon, authenticated, service_role;
grant select on table public.announcements to service_role;
grant update (title, body) on table public.announcements to service_role;

commit;
