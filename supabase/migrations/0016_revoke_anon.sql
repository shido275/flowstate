-- Flowstate cloud sync — anon keeps only what a reader needs.
--
-- Supabase's default privileges grant EXECUTE on every new function in `public`
-- to `anon`, `authenticated` and `service_role`. The `revoke ... from public`
-- lines in the migrations above remove the PUBLIC pseudo-role grant but not that
-- direct `anon` grant, so an anonymous caller holding the publishable key could
-- still call these RPCs.
--
-- Most of them refuse a caller with no session. `public_song_doc` does not: it is
-- SECURITY DEFINER, builds the public document for any song id, and has no
-- publication check — anon could read the lyrics of an unpublished song. The
-- membership helpers take an explicit user id, so anon could use them as an
-- oracle for who is on a song.
--
-- Readers need exactly two functions: `public_song` and `public_invite`. Every
-- policy that calls the helpers is granted to `authenticated`, and the definer
-- functions call them as their owner, so the anonymous grants can all go.

revoke all on function public.public_song_doc(text) from anon;
revoke all on function public.my_publications() from anon;
revoke all on function public.publish_song(text) from anon;
revoke all on function public.unpublish_song(text) from anon;
revoke all on function public.published_status(text) from anon;
revoke all on function public.update_public_song(text) from anon;
revoke all on function public.create_song_invite(text, text) from anon;
revoke all on function public.accept_song_invite(uuid) from anon;
revoke all on function public.list_song_invites(text) from anon;
revoke all on function public.revoke_song_invite(uuid) from anon;
revoke all on function public.list_song_members(text) from anon;
revoke all on function public.remove_song_member(text, uuid) from anon;
revoke all on function public.delete_my_data() from anon;
revoke all on function public.is_song_member(text, uuid) from anon;
revoke all on function public.can_edit_song(text, uuid) from anon;
revoke all on function public.push_song(jsonb, bigint) from anon;
