-- Flowstate cloud sync — sharing is one rule on both sides, and a link belongs
-- to the person who made it.
--
-- Publishing and taking a page down already ask the same question since 0008:
-- can this account edit the song? That is deliberate. The right to edit the
-- lyrics is the right to share them, and because the same test opens both
-- actions, whoever can put a page up can also take it down — any editor or the
-- owner can undo a page another editor shared. `unpublish_song` is restated here
-- so the newest schema carries that rule as well as 0008 does; it is the same
-- test on the same function, not a new power.
--
-- Invites were the remaining gap. 0008 let anyone who can edit revoke any link,
-- which covers the owner and every current editor, but not the person who made
-- a link after they were demoted to read-only or removed from the song: their
-- own token was out of reach. Revoking now succeeds for the link's creator too.
-- Listing a song's links shows a viewer only the links they made, so nobody
-- reads out someone else's keys, and the owner still sees and revokes every link
-- on the song. Removing a collaborator stays owner-only.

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
     and (i.created_by = auth.uid() or public.can_edit_song(i.song_id));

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
  if not public.is_song_member(p_song) then
    return;
  end if;

  return query
    select i.token, i.role, i.created_at, i.expires_at
      from public.song_invites i
     where i.song_id = p_song
       and (public.can_edit_song(p_song) or i.created_by = auth.uid())
     order by i.created_at desc;
end;
$$;

revoke all on function public.unpublish_song(text) from public;
revoke all on function public.revoke_song_invite(uuid) from public;
revoke all on function public.list_song_invites(text) from public;

grant execute on function public.unpublish_song(text) to authenticated;
grant execute on function public.revoke_song_invite(uuid) to authenticated;
grant execute on function public.list_song_invites(text) to authenticated;
