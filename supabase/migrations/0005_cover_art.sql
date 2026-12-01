-- Flowstate cloud sync — phase 3: cover art in Storage.
--
-- The song row carries only the cover's id, so the image itself moves to a
-- private bucket at `<song id>/<cover id>`. Putting the song id in the path is
-- what lets these policies reuse the membership helpers from phase 1: a
-- collaborator who may read the song may read its art, and only an owner or an
-- editor may add or replace it. Every device caches the image in IndexedDB, so
-- each picture is downloaded once.

insert into storage.buckets (id, name, public)
values ('covers', 'covers', false)
on conflict (id) do update set public = false;

drop policy if exists covers_read on storage.objects;
create policy covers_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'covers'
    and public.is_song_member((storage.foldername(name))[1])
  );

drop policy if exists covers_insert on storage.objects;
create policy covers_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'covers'
    and public.can_edit_song((storage.foldername(name))[1])
  );

-- A re-upload of the same cover id (a retry, or the same image picked twice)
-- uses Supabase's upsert, which the insert policy alone does not allow.
drop policy if exists covers_update on storage.objects;
create policy covers_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'covers'
    and public.can_edit_song((storage.foldername(name))[1])
  )
  with check (
    bucket_id = 'covers'
    and public.can_edit_song((storage.foldername(name))[1])
  );

drop policy if exists covers_delete on storage.objects;
create policy covers_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'covers'
    and public.can_edit_song((storage.foldername(name))[1])
  );

-- "Erase my cloud copy" now also clears the images, which sit outside the
-- songs' cascade. Only the objects under songs this account owns are removed;
-- art on a shared song belongs to that song and stays with its owner. A SQL
-- delete removes Storage's object record but not the underlying file, which only
-- the Storage API can reclaim — so the images stop being readable here rather
-- than being promised gone from the bucket's file store.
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

  delete from storage.objects o
   using public.songs s
   where o.bucket_id = 'covers'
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
