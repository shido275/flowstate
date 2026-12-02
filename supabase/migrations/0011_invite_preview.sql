-- Flowstate cloud sync — phase 8: an invite link that names its song.
--
-- An invite used to be `?invite=<token>` on the site itself, and a static host
-- cannot vary its meta tags for a query string, so every paste showed the site's
-- own card. Invites now point at `song-page/invite/<token>`, which reads the
-- song's name through this function and answers with preview tags.
--
-- The token is the capability, so this is the smallest answer that can name the
-- song: title and artist, nothing else. No slug, no lyrics, no section names,
-- no collaborator emails, and nothing for a token that expired or was revoked.
-- The preview page keeps the token out of its metadata and hands it to the app
-- only in the redirect.

create or replace function public.public_invite(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', s.title,
    'artist', s.doc ->> 'artist'
  )
  from public.song_invites i
  join public.songs s on s.id = i.song_id
 where i.token = p_token
   and (i.expires_at is null or i.expires_at > now())
   and s.deleted = false;
$$;

revoke all on function public.public_invite(uuid) from public;
grant execute on function public.public_invite(uuid) to anon, authenticated;
