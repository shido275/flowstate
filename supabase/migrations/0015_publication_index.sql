-- Flowstate cloud sync — the library can see which songs have a live page.
--
-- Until now the only place a page was visible was its Share sheet, so a writer
-- could not tell which songs were public without opening each one. This returns
-- every live page the caller can see in one call — owned songs and songs shared
-- with them — which is what the library's live markers read.
--
-- Only the pair the client needs: the song id it already has, and the slug the
-- link is built from. A trashed song has no page (public_song joins the same
-- deleted check), so it is left out rather than shown as live but dead.

create or replace function public.my_publications()
returns table (song_id text, slug text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.song_id, p.slug
    from public.song_publications p
    join public.songs s on s.id = p.song_id
   where s.deleted = false
     and public.is_song_member(p.song_id)
   order by p.created_at desc;
$$;

revoke all on function public.my_publications() from public;
grant execute on function public.my_publications() to authenticated;
