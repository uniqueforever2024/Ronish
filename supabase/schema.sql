-- RONISH DATABASE SETUP
-- Run this entire file in Supabase Dashboard > SQL Editor.
-- Supabase password sign-in requires an email. Set the member user metadata display_name to Ronish;
-- Create two Auth users first (one member and one admin), then set the admin role
-- using the final UPDATE statement below.

create extension if not exists pgcrypto;

-- Keep security-definer helpers outside the exposed Data API schema.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, supabase_auth_admin;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('member','admin')),
  display_name text not null default 'Member',
  created_at timestamptz not null default now()
);

-- Login IDs stay behind RLS; only the server-side login function can read them.
create table if not exists public.login_aliases (
  login_id text primary key check (login_id = lower(login_id) and login_id ~ '^[a-z0-9][a-z0-9_-]{1,31}$'),
  user_id uuid not null unique references auth.users(id) on delete cascade
);
alter table public.login_aliases enable row level security;
revoke all on table public.login_aliases from anon, authenticated, service_role;
grant select on table public.login_aliases to service_role;

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;
grant execute on function private.handle_new_user() to supabase_auth_admin;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure private.handle_new_user();

create table if not exists public.albums (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  url text not null,
  description text default '',
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint albums_url_https check (url ~ '^https://')
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.media (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  media_type text not null check (media_type in ('image','video')),
  storage_path text not null,
  url text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.home_slides (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  body text not null check (char_length(btrim(body)) between 1 and 300),
  sort_order integer not null default 0,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists albums_created_by_idx on public.albums(created_by);
create index if not exists messages_recipient_user_id_idx on public.messages(recipient_user_id);
create index if not exists messages_created_by_idx on public.messages(created_by);
create index if not exists media_created_by_idx on public.media(created_by);
alter table public.profiles enable row level security;
alter table public.albums enable row level security;
alter table public.messages enable row level security;
alter table public.media enable row level security;
alter table public.home_slides enable row level security;

-- Client roles receive only the operations used by this app; RLS narrows rows.
revoke all on table public.profiles, public.albums, public.messages, public.media from anon, authenticated;
grant select on table public.profiles to authenticated;
grant select, insert, delete on table public.albums to authenticated;
grant select, insert, delete on table public.messages to authenticated;
grant select, insert, delete on table public.media to authenticated;
revoke all on table public.home_slides from anon, authenticated;
grant select, insert, update, delete on table public.home_slides to authenticated;

-- This project has one member account. Give it the requested member login ID.
insert into public.login_aliases (login_id, user_id)
select 'ronish', p.id from public.profiles p where p.role = 'member'
order by p.created_at limit 1
on conflict (user_id) do update set login_id = excluded.login_id;
update public.profiles p set display_name = 'Ronish'
from public.login_aliases l where l.login_id = 'ronish' and p.id = l.user_id;

-- Helper avoids recursive profile policies. It reads the caller's role.
create or replace function private.is_ronish_admin()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select exists(
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;
revoke all on function private.is_ronish_admin() from public, anon;
grant execute on function private.is_ronish_admin() to authenticated;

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

drop policy if exists "profile read self or admin" on public.profiles;
create policy "profile read self or admin" on public.profiles for select to authenticated
using (id = (select auth.uid()) or (select private.is_ronish_admin()));

drop policy if exists "albums read signed in" on public.albums;
create policy "albums read signed in" on public.albums for select to authenticated using (true);
drop policy if exists "albums admin insert" on public.albums;
create policy "albums admin insert" on public.albums for insert to authenticated
with check ((select private.is_ronish_admin()) and created_by = (select auth.uid()));
drop policy if exists "albums admin delete" on public.albums;
create policy "albums admin delete" on public.albums for delete to authenticated using ((select private.is_ronish_admin()));

drop policy if exists "messages read recipient or admin" on public.messages;
create policy "messages read recipient or admin" on public.messages for select to authenticated
using (recipient_user_id = (select auth.uid()) or (select private.is_ronish_admin()));
drop policy if exists "messages admin insert" on public.messages;
create policy "messages admin insert" on public.messages for insert to authenticated
with check ((select private.is_ronish_admin()) and created_by = (select auth.uid()));
drop policy if exists "messages admin delete" on public.messages;
create policy "messages admin delete" on public.messages for delete to authenticated
using ((select private.is_ronish_admin()));

drop policy if exists "media read signed in" on public.media;
create policy "media read signed in" on public.media for select to authenticated using (true);
drop policy if exists "media admin insert" on public.media;
create policy "media admin insert" on public.media for insert to authenticated
with check ((select private.is_ronish_admin()) and created_by = (select auth.uid()));
drop policy if exists "media admin delete" on public.media;
create policy "media admin delete" on public.media for delete to authenticated
using ((select private.is_ronish_admin()));

-- Private storage bucket. Media access requires an authenticated user.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ronish-media', 'ronish-media', false, 52428800,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = false;

drop policy if exists "ronish media read signed in" on storage.objects;
create policy "ronish media read signed in" on storage.objects for select to authenticated
using (bucket_id = 'ronish-media');
drop policy if exists "ronish media admin upload" on storage.objects;
create policy "ronish media admin upload" on storage.objects for insert to authenticated
with check (bucket_id = 'ronish-media' and (select private.is_ronish_admin()));
drop policy if exists "ronish media admin delete" on storage.objects;
create policy "ronish media admin delete" on storage.objects for delete to authenticated
using (bucket_id = 'ronish-media' and (select private.is_ronish_admin()));

-- After creating the separate admin Auth account, replace the email below and run:
-- insert into public.login_aliases (login_id, user_id)
-- select 'admin', u.id from auth.users u where u.email = 'YOUR-ADMIN-EMAIL'
-- on conflict (user_id) do update set login_id = excluded.login_id;
-- update public.profiles p set role = 'admin', display_name = 'Administrator'
-- from auth.users u where p.id = u.id and u.email = 'YOUR-ADMIN-EMAIL';
--
-- Keep the member account role as 'member'. Never expose a service_role key in the frontend.
