-- Flowstate cloud sync — an invite names the access it grants.
--
-- The preview and the landing page said "invited to write" for every invite,
-- including a read-only one. The page can only be accurate if the public token
-- read carries the role, so add it to the smallest answer that already names the
-- song. Title, artist and role; still no slug, lyrics, section names,
-- collaborator emails, or anything a reader does not need.
--
-- `public_invite` stays readable by anon: it is the capability the link carries,
-- and the role is part of what the reader is accepting.

create or replace function public.public_invite(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', s.title,
    'artist', s.doc ->> 'artist',
    'role', i.role
  )
  from public.song_invites i
  join public.songs s on s.id = i.song_id
 where i.token = p_token
   and (i.expires_at is null or i.expires_at > now())
   and s.deleted = false;
$$;

revoke all on function public.public_invite(uuid) from public;
grant execute on function public.public_invite(uuid) to anon, authenticated;
