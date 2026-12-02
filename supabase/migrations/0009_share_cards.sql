-- Flowstate cloud sync — phase 6: a link preview card for every published song.
--
-- A crawler cannot run the app's canvas, so the card is drawn on the publishing
-- device — the same 1080px square the export sheet makes — and uploaded to this
-- public bucket at `<slug>.png`. The `song-page` function points `og:image` at
-- that address and keeps the site-wide `og.png` for a song whose card is absent.
--
-- The bucket is public because a chat client fetches the image with no session,
-- exactly like the page itself. Writes are not: the publication row is what
-- proves the caller may edit the song, which is the same rule that lets them
-- publish or take the page down.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('share', 'share', true, 5242880, array['image/png'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists share_cards_insert on storage.objects;
create policy share_cards_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'share'
    and exists (
      select 1
        from public.song_publications p
       where p.slug = split_part(name, '.', 1)
         and public.can_edit_song(p.song_id)
    )
  );

-- Publishing a song that is already out returns its existing slug, so its card
-- is re-uploaded (upsert) rather than duplicated.
drop policy if exists share_cards_update on storage.objects;
create policy share_cards_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'share'
    and exists (
      select 1
        from public.song_publications p
       where p.slug = split_part(name, '.', 1)
         and public.can_edit_song(p.song_id)
    )
  )
  with check (
    bucket_id = 'share'
    and exists (
      select 1
        from public.song_publications p
       where p.slug = split_part(name, '.', 1)
         and public.can_edit_song(p.song_id)
    )
  );

-- Taking a page down deletes its card first, while the publication row is still
-- there to authorize it.
drop policy if exists share_cards_delete on storage.objects;
create policy share_cards_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'share'
    and exists (
      select 1
        from public.song_publications p
       where p.slug = split_part(name, '.', 1)
         and public.can_edit_song(p.song_id)
    )
  );

-- "Erase my cloud copy" drops publications directly, so it has to clear their
-- cards too — otherwise a retired link would keep serving the lyrics as an
-- image. As with covers, a SQL delete removes Storage's object record but not
-- the underlying file, which only the Storage API can reclaim.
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

  delete from storage.objects o
   using public.song_publications p
    join public.songs s on s.id = p.song_id
   where o.bucket_id = 'share'
     and o.name = p.slug || '.png'
     and (s.owner = v_user or p.created_by = v_user);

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
