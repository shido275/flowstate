-- Flowstate cloud sync — phase 6: one rule for each sharing pair.
--
-- Phase 5 left two pairs split down the middle: an editor could publish a song
-- (publish_song asked can_edit_song) but only the owner could take the page down,
-- and an editor could mint an invite link but only the owner could revoke one.
-- That let an editor do something irreversible with somebody else's song, and
-- nobody but the owner could undo it.
--
-- Both pairs now use the same test on both sides: may this account edit the
-- song? That is already the test for changing the lyrics, so sharing follows the
-- same trust line. Removing a collaborator stays owner-only on purpose — the
-- member list is the account's own choice, not part of a pair.
--
-- Listing a song's links is tightened to the same rule: a token is a key to the
-- song, so a read-only viewer should not be able to read the keys out and pass
-- them on.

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

  delete from public.song_publications p where p.song_id = p_song;

  return found;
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
   where i.token = p_token
     and public.can_edit_song(i.song_id);

  return found;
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
  if not public.can_edit_song(p_song) then
    return;
  end if;

  return query
    select i.token, i.role, i.created_at, i.expires_at
      from public.song_invites i
     where i.song_id = p_song
     order by i.created_at desc;
end;
$$;

revoke all on function public.unpublish_song(text) from public;
revoke all on function public.revoke_song_invite(uuid) from public;
revoke all on function public.list_song_invites(text) from public;

grant execute on function public.unpublish_song(text) to authenticated;
grant execute on function public.revoke_song_invite(uuid) to authenticated;
grant execute on function public.list_song_invites(text) to authenticated;
