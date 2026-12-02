-- Flowstate cloud sync — the sharing verb is "share a page".
--
-- The editor already has a Publish: timed lyrics go to LRCLIB. Two buttons
-- called Publish in one app, doing unrelated things, is a wording collision, so
-- the public-page side is now "Share page" everywhere it is spoken — the button,
-- the notes, the README, and these refusals, which the Share sheet shows as-is.
--
-- The functions themselves keep their names: `publish_song` is an internal
-- contract with the client and with the frozen-copy migration, not a label.

create or replace function public.publish_song(p_song text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slug text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to share a public page';
  end if;
  if not public.can_edit_song(p_song) then
    raise exception 'You cannot share a page for this song';
  end if;

  select p.slug into v_slug from public.song_publications p where p.song_id = p_song;
  if v_slug is not null then
    return v_slug;
  end if;

  v_slug := substr(replace(gen_random_uuid()::text, '-', ''), 1, 16);

  insert into public.song_publications (song_id, slug, created_by, snapshot)
  values (p_song, v_slug, auth.uid(), public.public_song_doc(p_song));

  return v_slug;
end;
$$;

revoke all on function public.publish_song(text) from public;
grant execute on function public.publish_song(text) to authenticated;
