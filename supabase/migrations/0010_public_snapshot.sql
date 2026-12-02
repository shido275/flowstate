-- Flowstate cloud sync — phase 7: the public page is a copy, not a window.
--
-- Until now `public_song` read the live row, so a half-written verse was on the
-- shared page the moment it synced, and a link already sent out quietly changed
-- under the people reading it. Publishing now freezes the whitelisted document
-- into the publication row, and `public_song` returns that copy.
--
-- A link keeps its slug and its content until someone who can edit the song asks
-- for the copy to be updated; `published_status` tells the Share sheet whether
-- the copy is behind the song, and `update_public_song` replaces it.

alter table public.song_publications
  add column if not exists snapshot jsonb,
  add column if not exists snapshot_at timestamptz;

-- The one place the public document is built. `public_song_doc` is internal: it
-- reads the song row itself, so it is never granted to a client. Formatting the
-- sections here keeps the live row and the stored copy identical in shape.
create or replace function public.public_song_doc(p_song text)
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
  from public.songs s
 where s.id = p_song;
$$;

revoke all on function public.public_song_doc(text) from public;

-- Pages that were already out freeze at whatever they were showing when this
-- migration ran: their readers see no change, and their links stay put.
update public.song_publications p
   set snapshot = public.public_song_doc(p.song_id),
       snapshot_at = p.created_at
 where p.snapshot is null;

alter table public.song_publications
  alter column snapshot set not null,
  alter column snapshot_at set not null,
  alter column snapshot_at set default now();

-- Publishing freezes the song as it is now. A song that is already published
-- keeps the slug it was given, and its copy is left alone: updating is explicit.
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

  insert into public.song_publications (song_id, slug, created_by, snapshot)
  values (p_song, v_slug, auth.uid(), public.public_song_doc(p_song));

  return v_slug;
end;
$$;

-- The public page reads the stored copy. The join to `songs` is only the
-- deleted check, so a song in the trash takes its page down with it.
create or replace function public.public_song(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', p.snapshot ->> 'title',
    'artist', p.snapshot ->> 'artist',
    'producer', p.snapshot ->> 'producer',
    'genre', p.snapshot ->> 'genre',
    'bpm', p.snapshot -> 'bpm',
    'key', p.snapshot ->> 'key',
    'publishedAt', p.snapshot_at,
    'sections', coalesce(p.snapshot -> 'sections', '[]'::jsonb)
  )
  from public.song_publications p
  join public.songs s on s.id = p.song_id
 where p.slug = p_slug
   and s.deleted = false;
$$;

-- Is this song's page out, and is its copy behind the song? Compared field by
-- field through the same builder that made the copy, so only changes a reader
-- could see count: a renamed beat or a new take does not ask for an update.
create or replace function public.published_status(p_song text)
returns table (slug text, stale boolean)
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
    select p.slug,
           p.snapshot is distinct from public.public_song_doc(p_song)
      from public.song_publications p
     where p.song_id = p_song;
end;
$$;

-- Replace the copy with the song as it is now. The slug is kept, so the link
-- people already have starts showing the new version instead of a new address.
create or replace function public.update_public_song(p_song text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to change a shared song';
  end if;
  if not public.can_edit_song(p_song) then
    raise exception 'You cannot update this public page';
  end if;

  update public.song_publications p
     set snapshot = public.public_song_doc(p_song),
         snapshot_at = now()
   where p.song_id = p_song
  returning p.slug into v_slug;

  if v_slug is null then
    raise exception 'That song has no public page';
  end if;

  return v_slug;
end;
$$;

revoke all on function public.publish_song(text) from public;
revoke all on function public.public_song(text) from public;
revoke all on function public.published_status(text) from public;
revoke all on function public.update_public_song(text) from public;

grant execute on function public.publish_song(text) to authenticated;
grant execute on function public.published_status(text) to authenticated;
grant execute on function public.update_public_song(text) to authenticated;
grant execute on function public.public_song(text) to anon, authenticated;
