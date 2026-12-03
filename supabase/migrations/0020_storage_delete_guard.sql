-- Flowstate cloud sync — a takedown can delete its card again.
--
-- Supabase's Storage now refuses direct deletes on `storage.objects`: a
-- BEFORE DELETE statement trigger (`storage.protect_delete`) raises 42501
-- "Direct deletion from storage tables is not allowed" unless the transaction
-- has set `storage.allow_delete_query` to 'true'. Two functions delete object
-- rows of their own — `unpublish_song` removes a published song's card,
-- `delete_my_data` removes cards, covers, takes and beats — so both aborted at
-- their first such delete: a page could never be taken down, and an account's
-- cloud copy could never be erased.
--
-- The flag belongs on the function rather than in its body:
--
--   alter function public.unpublish_song(text) set storage.allow_delete_query = 'true';
--
-- Postgres would then apply it on entry and restore it on return, and neither
-- body would move. This project refuses that: its `postgres` role is not a
-- superuser and the parameter is only settable by one, so ALTER FUNCTION ...
-- SET answers 42501. `set_config(..., is_local => true)` from inside a
-- security definer function is allowed and spans the same call, so the flag is
-- a line in each body. Both bodies are otherwise exactly what 0018 and 0009
-- wrote them as; only the flagged line is new.
--
-- The guard itself stays in force for every other statement: nothing else in
-- this schema deletes storage rows directly, and the client removes cards,
-- covers, takes and beats through the Storage API, which carries its own
-- permission.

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
  if not public.can_edit_song(p_song) then
    return false;
  end if;

  -- Storage's own guard exists to stop stray deletes; this is the transaction
  -- that means to remove a card.
  perform set_config('storage.allow_delete_query', 'true', true);

  delete from storage.objects o
   using public.song_publications p
   where p.song_id = p_song
     and o.bucket_id = 'share'
     and o.name = p.slug || '.png';

  delete from public.song_publications p where p.song_id = p_song;

  return found;
end;
$$;

revoke all on function public.unpublish_song(text) from public;
grant execute on function public.unpublish_song(text) to authenticated;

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

  perform set_config('storage.allow_delete_query', 'true', true);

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
