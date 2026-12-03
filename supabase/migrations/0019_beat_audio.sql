-- Flowstate cloud sync — phase 9: beat audio in Storage.
--
-- A beat chosen as an audio file used to stay in the browser that picked it: the
-- song doc carried the file's name and id, so another device saw the beat and
-- could not play it. The file now lives at `<song id>/<beat id>` in its own
-- private bucket, so a collaborator who may read the song may hear its beat and
-- only an owner or editor may add or replace one.
--
-- The song doc still keeps only the file's name, type and id; the audio itself
-- travels through Storage once, and a device that does not have it fetches it
-- when someone presses play rather than during a lyrics sync.
--
-- The bucket's 40 MiB limit matches the app's own cap on a beat file.

insert into storage.buckets (id, name, public, file_size_limit)
values ('beats', 'beats', false, 41943040)
on conflict (id) do update set public = false, file_size_limit = 41943040;

drop policy if exists beats_read on storage.objects;
create policy beats_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'beats'
    and public.is_song_member((storage.foldername(name))[1])
  );

drop policy if exists beats_insert on storage.objects;
create policy beats_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'beats'
    and public.can_edit_song((storage.foldername(name))[1])
  );

-- Re-sending the same beat file (a retry after a dropped connection, or a device
-- re-picking the same audio) uses Supabase's upsert, which the insert policy
-- alone does not allow.
drop policy if exists beats_update on storage.objects;
create policy beats_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'beats'
    and public.can_edit_song((storage.foldername(name))[1])
  )
  with check (
    bucket_id = 'beats'
    and public.can_edit_song((storage.foldername(name))[1])
  );

drop policy if exists beats_delete on storage.objects;
create policy beats_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'beats'
    and public.can_edit_song((storage.foldername(name))[1])
  );

-- "Erase my cloud copy" now clears beat audio as well as takes, covers and
-- preview cards. Only objects under songs this account owns are removed; a shared
-- song's beat belongs to that song and stays with its owner. As elsewhere, this
-- removes Storage's object record, so the file stops being readable here.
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

  delete from storage.objects o
   using public.songs s
   where o.bucket_id = 'beats'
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
