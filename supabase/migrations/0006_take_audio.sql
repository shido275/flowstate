-- Flowstate cloud sync — phase 4: full-song audio in Storage.
--
-- A take's audio is far larger than a cover, so the song doc keeps only the
-- take's metadata (name, length, when it was made). The file lives at
-- `<song id>/<take id>` in a private bucket, which lets these policies reuse the
-- membership helpers from phase 1: a collaborator who may read the song may play
-- its takes, and only an owner or editor may add or replace one. Each device
-- keeps whatever it has played in IndexedDB and fetches the rest on demand.
--
-- The bucket's 60 MiB limit matches the app's own cap on an uploaded full song.

insert into storage.buckets (id, name, public, file_size_limit)
values ('takes', 'takes', false, 62914560)
on conflict (id) do update set public = false, file_size_limit = 62914560;

drop policy if exists takes_read on storage.objects;
create policy takes_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'takes'
    and public.is_song_member((storage.foldername(name))[1])
  );

drop policy if exists takes_insert on storage.objects;
create policy takes_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'takes'
    and public.can_edit_song((storage.foldername(name))[1])
  );

-- Re-sending the same take id (a retry after a dropped connection) uses
-- Supabase's upsert, which the insert policy alone does not allow.
drop policy if exists takes_update on storage.objects;
create policy takes_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'takes'
    and public.can_edit_song((storage.foldername(name))[1])
  )
  with check (
    bucket_id = 'takes'
    and public.can_edit_song((storage.foldername(name))[1])
  );

drop policy if exists takes_delete on storage.objects;
create policy takes_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'takes'
    and public.can_edit_song((storage.foldername(name))[1])
  );

-- "Erase my cloud copy" now clears take audio as well as cover art. Only objects
-- under songs this account owns are removed; audio on a shared song belongs to
-- that song and stays with its owner. As with art, this removes Storage's object
-- record, so the file stops being readable here.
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
