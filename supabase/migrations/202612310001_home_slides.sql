create table if not exists public.home_slides (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  body text not null check (char_length(btrim(body)) between 1 and 300),
  sort_order integer not null default 0,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.home_slides enable row level security;
revoke all on table public.home_slides from anon, authenticated;
grant select, insert, update, delete on table public.home_slides to authenticated;

drop policy if exists "home slides read signed in" on public.home_slides;
create policy "home slides read signed in" on public.home_slides for select to authenticated
using (true);
drop policy if exists "home slides admin insert" on public.home_slides;
create policy "home slides admin insert" on public.home_slides for insert to authenticated
with check ((select private.is_ronish_admin()) and created_by = (select auth.uid()));
drop policy if exists "home slides admin update" on public.home_slides;
create policy "home slides admin update" on public.home_slides for update to authenticated
using ((select private.is_ronish_admin()))
with check ((select private.is_ronish_admin()));
drop policy if exists "home slides admin delete" on public.home_slides;
create policy "home slides admin delete" on public.home_slides for delete to authenticated
using ((select private.is_ronish_admin()));

insert into public.home_slides (title, body, sort_order, created_by)
select seed.title, seed.body, seed.sort_order, p.id
from (values
  ('A good place to be', 'I feel better when I’m with you.', 0),
  ('The little things', 'A shared laugh and an ordinary day can become a favorite memory.', 1)
) as seed(title, body, sort_order)
cross join lateral (
  select id from public.profiles where role = 'admin' order by created_at limit 1
) p
where not exists (select 1 from public.home_slides);
