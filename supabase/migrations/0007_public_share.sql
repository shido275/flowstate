-- Flowstate cloud sync — phase 5: public read-only links, and invites that last.
--
-- A public page is a slug in its own table rather than a column on songs, so
-- publishing never touches the song row: no revision bump, no sync conflict, and
-- the whole feature can be dropped without reshaping the synced document.
--
-- Readers are anonymous. `public_song` is SECURITY DEFINER and returns a
-- whitelisted jsonb — title, liner notes, structure and lyric text — never the
-- document itself, which carries device ids, take metadata and beat file keys.

create table if not exists public.song_publications (
  song_id    text primary key references public.songs (id) on delete cascade,
  slug       text not null unique,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.song_publications enable row level security;

-- Members can see whether a song is published (the Share sheet shows the link).
-- Writes go through the functions below, so there is no write policy.
drop policy if exists publications_read on public.song_publications;
create policy publications_read on public.song_publications
  for select to authenticated
  using (public.is_song_member(song_id));

-- Publish a song, or return the link it already has. The slug is 16 hex
-- characters from a v4 uuid: 64 bits, unwalkable, and stable across republishing
-- so a link already sent out keeps working.
create or replace function public.publish_song(p_song text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to share a song publicly';
  end if;
  if not public.can_edit_song(p_song) then
    raise exception 'You cannot publish this song';
  end if;

  select p.slug into v_slug from public.song_publications p where p.song_id = p_song;
  if v_slug is not null then
    return v_slug;
  end if;

  v_slug := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);

  insert into public.song_publications (song_id, slug, created_by)
  values (p_song, v_slug, auth.uid());

  return v_slug;
end;
$$;

-- Take the page down. The slug is retired, so a link already out there stops
-- working and publishing again mints a new one.
create or replace function public.unpublish_song(p_song text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to change a shared song';
  end if;

  delete from public.song_publications p
   using public.songs s
   where p.song_id = p_song
     and s.id = p.song_id
     and s.owner = auth.uid();

  return found;
end;
$$;

-- The public page. Anonymous callers are allowed; the returned object is built
-- field by field on purpose.
create or replace function public.public_song(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', s.title,
    'artist', s.doc ->> 'artist',
    'producer', s.doc ->> 'producer',
    'genre', s.doc ->> 'genre',
    'bpm', s.doc -> 'bpm',
    'key', s.doc ->> 'key',
    'publishedAt', p.created_at,
    'sections', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'kind', sec.value ->> 'kind',
          'title', sec.value ->> 'title',
          'lines', coalesce((
            select jsonb_agg(jsonb_build_object('text', line.value ->> 'text') order by line.ord)
              from jsonb_array_elements(coalesce(sec.value -> 'lines', '[]'::jsonb))
                   with ordinality as line(value, ord)
             where btrim(coalesce(line.value ->> 'text', '')) <> ''
          ), '[]'::jsonb)
        )
        order by sec.ord
      )
      from jsonb_array_elements(coalesce(s.doc -> 'sections', '[]'::jsonb))
           with ordinality as sec(value, ord)
    ), '[]'::jsonb)
  )
  from public.song_publications p
  join public.songs s on s.id = p.song_id
 where p.slug = p_slug
   and s.deleted = false;
$$;

revoke all on function public.publish_song(text) from public;
revoke all on function public.unpublish_song(text) from public;
revoke all on function public.public_song(text) from public;

grant execute on function public.publish_song(text) to authenticated;
grant execute on function public.unpublish_song(text) to authenticated;
grant usage on schema public to anon;
grant execute on function public.public_song(text) to anon, authenticated;

-- Invites used to die after fourteen days. A link you cannot see is worse than
-- an expiry nobody asked for, so they now last until somebody revokes them and
-- the Share sheet lists them.
alter table public.song_invites alter column expires_at drop not null;
alter table public.song_invites alter column expires_at drop default;

create or replace function public.create_song_invite(p_song text, p_role text default 'editor')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := case when p_role in ('editor', 'viewer') then p_role else 'editor' end;
  v_token uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to share a song';
  end if;
  if not public.can_edit_song(p_song) then
    raise exception 'You cannot share this song';
  end if;

  insert into public.song_invites (song_id, role, created_by, expires_at)
  values (p_song, v_role, auth.uid(), null)
  returning token into v_token;

  return v_token;
end;
$$;

create or replace function public.accept_song_invite(p_token uuid)
returns table (song_id text, title text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_invite public.song_invites;
begin
  select * into v_invite
    from public.song_invites
   where token = p_token
     and (expires_at is null or expires_at > now());
  if not found then
    return;
  end if;
  if auth.uid() is null then
    raise exception 'Sign in to open that invite';
  end if;

  if not exists (select 1 from public.songs s where s.id = v_invite.song_id and s.owner = auth.uid()) then
    insert into public.song_members (song_id, user_id, role, email)
    values (
      v_invite.song_id,
      auth.uid(),
      v_invite.role,
      (select u.email::text from auth.users u where u.id = auth.uid())
    )
    on conflict (song_id, user_id) do update set role = excluded.role;
  end if;

  return query select s.id, s.title from public.songs s where s.id = v_invite.song_id;
end;
$$;

create or replace function public.list_song_invites(p_song text)
returns table (token uuid, role text, created_at timestamptz, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_song_member(p_song) then
    return;
  end if;

  return query
    select i.token, i.role, i.created_at, i.expires_at
      from public.song_invites i
     where i.song_id = p_song
     order by i.created_at desc;
end;
$$;

create or replace function public.revoke_song_invite(p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to change a shared song';
  end if;

  delete from public.song_invites i
   using public.songs s
   where i.token = p_token
     and s.id = i.song_id
     and s.owner = auth.uid();

  return found;
end;
$$;

revoke all on function public.create_song_invite(text, text) from public;
revoke all on function public.accept_song_invite(uuid) from public;
revoke all on function public.list_song_invites(text) from public;
revoke all on function public.revoke_song_invite(uuid) from public;

grant execute on function public.create_song_invite(text, text) to authenticated;
grant execute on function public.accept_song_invite(uuid) to authenticated;
grant execute on function public.list_song_invites(text) to authenticated;
grant execute on function public.revoke_song_invite(uuid) to authenticated;

-- Erase my cloud copy: drop this account's publications too.
create or replace function public.delete_my_data()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'delete_my_data needs a signed-in user';
  end if;

  delete from public.song_invites where created_by = v_user;
  delete from public.song_publications where created_by = v_user;

  delete from storage.objects o
   using public.songs s
   where o.bucket_id = 'covers'
     and (storage.foldername(o.name))[1] = s.id
     and s.owner = v_user;

  delete from storage.objects o
   using public.songs s
   where o.bucket_id = 'takes'
     and (storage.foldername(o.name))[1] = s.id
     and s.owner = v_user;

  delete from public.song_members m
   using public.songs s
   where m.song_id = s.id and s.owner = v_user;

  delete from public.song_members where user_id = v_user;

  delete from public.songs where owner = v_user;
  delete from public.user_prefs where user_id = v_user;
end;
$$;

revoke all on function public.delete_my_data() from public;
grant execute on function public.delete_my_data() to authenticated;
