create table if not exists public.nivi_state (
  folder text not null,
  name text not null,
  data text not null,
  primary key (folder, name)
);

alter table public.nivi_state enable row level security;
revoke all on public.nivi_state from public, anon, authenticated;
grant select, insert, update, delete on public.nivi_state to service_role;
