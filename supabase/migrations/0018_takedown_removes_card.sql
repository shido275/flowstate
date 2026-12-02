-- Flowstate cloud sync — a page and its card leave together.
--
-- The client used to call Storage to remove the card, then retire the page. Two
-- requests cannot be atomic: a tab that closed, lost its connection or was
-- refused between them left the lyrics image readable at a slug that no longer
-- opened. Both rows live in Postgres, so one transaction deletes both, and a
-- takedown either removes the page and the card or changes nothing.
--
-- The SQL delete removes Storage's object record, which is what the public URL
-- serves; the underlying file is reclaimed by Storage's own cleanup, as with
-- `delete_my_data` in 0009. The card is cached for a minute now, so a reader
-- holding a cached copy sees it expire shortly after the takedown.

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
