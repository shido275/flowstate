-- Flowstate cloud sync — a card has to be visible before it can be deleted.
--
-- 0009 gave the public `share` bucket insert, update and delete policies, and
-- nothing else: a public bucket serves its files through the public URL, which
-- never asks RLS. But a SQL delete only removes rows the command can see, and
-- with RLS enabled and no SELECT policy on the bucket, `storage.remove()` matched
-- no rows at all — so taking a page down left its preview card serving the
-- lyrics from a retired link.
--
-- This policy is for the account, not for readers: only someone who can edit the
-- song behind the slug may read the object through the Storage API. Public
-- previews keep going through the public URL, which is not affected.

drop policy if exists share_cards_read on storage.objects;
create policy share_cards_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'share'
    and exists (
      select 1
        from public.song_publications p
       where p.slug = split_part(name, '.', 1)
         and public.can_edit_song(p.song_id)
    )
  );
