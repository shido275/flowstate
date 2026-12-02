import { useEffect, useState } from 'react'
import { Check, Copy, ExternalLink, Globe, Link2, RefreshCw, Share2, UserMinus, X } from 'lucide-react'
import type { Song } from '../types'
import type { CloudControl } from '../lib/cloud/useCloudSync'
import {
  inviteUrl,
  publicUrl,
  shareOrCopy,
  type ShareRole,
  type SongInvite,
  type SongMember,
} from '../lib/cloud/sharing'
import { IconButton, Segmented, Sheet } from './ui'

interface Props {
  open: boolean
  song: Song
  cloud: CloudControl
  onClose: () => void
  onNotify: (message: string) => void
}

const ROLE_LABEL: Record<SongMember['role'], string> = {
  owner: 'Owner',
  editor: 'Editor',
  viewer: 'Viewer',
}

const INVITE_ROLE_LABEL: Record<ShareRole, string> = {
  editor: 'Can edit',
  viewer: 'Read only',
}

type PendingAction = 'invite' | 'publish' | 'update' | 'takeDown'

function when(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'recently'
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export default function ShareSheet({ open, song, cloud, onClose, onNotify }: Props) {
  const [role, setRole] = useState<ShareRole>('editor')
  const [link, setLink] = useState<string | null>(null)
  const [slug, setSlug] = useState<string | null>(null)
  const [stale, setStale] = useState(false)
  const [members, setMembers] = useState<SongMember[]>([])
  const [invites, setInvites] = useState<SongInvite[]>([])
  // One mutating action at a time: the label and the disabled state both read
  // this, so they cannot disagree about which request is in flight.
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [copied, setCopied] = useState(false)
  const [publicCopied, setPublicCopied] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [publicNote, setPublicNote] = useState<string | null>(null)

  const signedIn = cloud.stage === 'signed-in' && !cloud.otherAccount
  // The list is the only place the sheet learns a role; the session owns the
  // address that identifies this account in it.
  const self = members.find(
    (member) =>
      member.email.trim() !== '' &&
      member.email.trim().toLowerCase() === (cloud.email ?? '').trim().toLowerCase(),
  )
  const isOwner = self?.role === 'owner'
  // The same rule the database applies to publishing, updating and taking a page
  // down (`can_edit_song`). Until the member list names this account, the sheet
  // offers no edit action rather than one that will be refused.
  const canEdit = self?.role === 'owner' || self?.role === 'editor'

  // The sheet is keyed by song id where it is rendered; this repeats the reset
  // inside it so a future caller cannot show another song's slug, members or
  // links even if the key is dropped.
  useEffect(() => {
    setSlug(null)
    setStale(false)
    setMembers([])
    setInvites([])
    setLink(null)
  }, [song.id])

  useEffect(() => {
    if (!open) return
    setLink(null)
    setCopied(false)
    setPublicCopied(false)
    setStale(false)
    setNote(null)
    setPublicNote(null)
    if (!signedIn) return
    let alive = true
    void cloud.sharing
      .members(song.id)
      .then((list) => {
        if (alive) setMembers(list)
      })
      .catch((err: unknown) => {
        if (alive) setNote(err instanceof Error ? err.message : 'Could not read who has access.')
      })
    void cloud.sharing
      .status(song.id)
      .then((page) => {
        if (!alive) return
        setSlug(page?.slug ?? null)
        setStale(page?.stale ?? false)
      })
      .catch(() => {
        // The sheet still works; publishing reports its own error.
      })
    void cloud.sharing
      .invites(song.id)
      .then((list) => {
        if (alive) setInvites(list)
      })
      .catch(() => {
        // Older projects without phase 5 simply show no links.
      })
    return () => {
      alive = false
    }
  }, [open, signedIn, song.id, cloud.sharing])

  const createLink = async () => {
    if (pending) return
    setPending('invite')
    setNote(null)
    try {
      const token = await cloud.sharing.createInvite(song.id, role)
      const url = inviteUrl(token)
      setLink(url)
      setInvites((list) => [
        { token, role, createdAt: new Date().toISOString(), expiresAt: null },
        ...list,
      ])
      try {
        await navigator.clipboard.writeText(url)
        setCopied(true)
      } catch {
        // No clipboard permission: the field below is selectable instead.
      }
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'The invite link could not be created.')
    } finally {
      setPending(null)
    }
  }

  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      onNotify('Invite link copied')
    } catch {
      onNotify('Select the link and copy it by hand')
    }
  }

  const publish = async () => {
    if (pending) return
    setPending('publish')
    setPublicNote(null)
    try {
      const value = await cloud.sharing.publish(song.id)
      setSlug(value)
      setStale(false)
      onNotify('Public page shared')
      try {
        await cloud.sharing.card(value, song)
      } catch {
        // The page is already live; a missing card only means a paste falls back
        // to the site's own preview instead of this song's.
        setPublicNote('The link is live, but this device could not draw its preview card.')
      }
    } catch (err) {
      setPublicNote(err instanceof Error ? err.message : 'The public page could not be shared.')
    } finally {
      setPending(null)
    }
  }

  const unpublish = async () => {
    if (!slug || pending) return
    setPending('takeDown')
    setPublicNote(null)
    try {
      const retired = await cloud.sharing.takeDown(song.id)
      if (!retired) {
        setPublicNote('Only someone who can edit this song can take its public page down.')
        return
      }
      setSlug(null)
      setStale(false)
      setPublicCopied(false)
      onNotify('Public page taken down')
    } catch (err) {
      setPublicNote(err instanceof Error ? err.message : 'The page could not be taken down.')
    } finally {
      setPending(null)
    }
  }

  const updateShared = async () => {
    if (!slug || pending) return
    setPending('update')
    setPublicNote(null)
    try {
      const value = await cloud.sharing.updateShared(song.id)
      setSlug(value)
      setStale(false)
      setPublicCopied(false)
      onNotify('Shared page updated')
      try {
        // The card is drawn from the lyric text, so it has to follow the copy.
        await cloud.sharing.card(value, song)
      } catch {
        setPublicNote('The page is updated, but this device could not redraw its preview card.')
      }
    } catch (err) {
      setPublicNote(err instanceof Error ? err.message : 'The shared page could not be updated.')
    } finally {
      setPending(null)
    }
  }

  const copyPublic = async () => {
    if (!slug) return
    try {
      await navigator.clipboard.writeText(publicUrl(slug))
      setPublicCopied(true)
      onNotify('Public link copied')
    } catch {
      onNotify('Select the link and copy it by hand')
    }
  }

  const sharePublic = async () => {
    if (!slug) return
    const result = await shareOrCopy(publicUrl(slug), song.title || 'Untitled song')
    if (result === 'copied') {
      setPublicCopied(true)
      onNotify('Public link copied')
    } else if (result === 'failed') {
      onNotify('Sharing is not available here — copy the link instead')
    }
  }

  const remove = async (member: SongMember) => {
    try {
      const done = await cloud.sharing.remove(song.id, member.userId)
      if (!done) {
        setNote('Only the song’s owner can remove a collaborator.')
        return
      }
      setMembers((list) => list.filter((item) => item.userId !== member.userId))
      onNotify('Removed from this song')
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not remove that collaborator.')
    }
  }

  const revoke = async (invite: SongInvite) => {
    try {
      const done = await cloud.sharing.revokeInvite(invite.token)
      if (!done) {
        setNote('Only the link’s creator or someone who can edit this song can revoke it.')
        return
      }
      setInvites((list) => list.filter((item) => item.token !== invite.token))
      onNotify('Link revoked')
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not revoke that link.')
    }
  }

  return (
    <Sheet open={open} onClose={onClose} className="dialog-sm" label="Share this song">
      <div className="dialog">
        <div className="dialog-heading">
          <div>
            <span className="eyebrow">Share</span>
            <h2>Share “{song.title || 'Untitled song'}”</h2>
          </div>
          <IconButton onClick={onClose} aria-label="Close">
            <X size={17} />
          </IconButton>
        </div>

        {!cloud.configured ? (
          <p className="auth-note">
            This build has no cloud project, so songs cannot be shared from it.
          </p>
        ) : !signedIn ? (
          <>
            <p className="auth-note">
              Sign in from the home screen first. A shared song lives in your account, and this one
              has not been uploaded yet.
            </p>
            <div className="dialog-actions">
              <button className="ghost-btn" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="share-block">
              <span className="field-label">Public page</span>
              {slug ? (
                <>
                  <div className="share-link">
                    <input
                      className="text-input"
                      readOnly
                      value={publicUrl(slug)}
                      aria-label="Public link"
                      onFocus={(event) => event.target.select()}
                    />
                    <button className="ghost-btn sm" onClick={() => void copyPublic()}>
                      {publicCopied ? <Check size={14} /> : <Copy size={14} />}{' '}
                      {publicCopied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="share-actions">
                    <a
                      className="link-btn"
                      href={publicUrl(slug)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <ExternalLink size={13} /> Open page
                    </a>
                    <button className="ghost-btn sm" onClick={() => void sharePublic()}>
                      <Share2 size={13} /> Share…
                    </button>
                    {canEdit && stale && (
                      <button
                        className="ghost-btn sm"
                        onClick={() => void updateShared()}
                        disabled={pending !== null}
                      >
                        <RefreshCw size={13} />{' '}
                        {pending === 'update' ? 'Updating…' : 'Update shared copy'}
                      </button>
                    )}
                    {canEdit && (
                      <button
                        className="ghost-btn sm danger"
                        onClick={() => void unpublish()}
                        disabled={pending !== null}
                      >
                        {pending === 'takeDown' ? 'Taking down…' : 'Take it down'}
                      </button>
                    )}
                  </div>
                  {canEdit && stale && (
                    <p className="auth-note">
                      This song has changed since you shared it. The page still shows the copy you
                      froze — update it when you want people to see the new version.
                    </p>
                  )}
                  <p className="auth-note">
                    Anyone with this link reads the lyrics — no account, no editing — and a paste
                    shows the song’s title and its own card. The page is a copy frozen when you share
                    it, so later edits stay private until you update it. Anyone who can edit the song
                    can share the page, update it or take it down, and taking it down retires the
                    link for good.
                  </p>
                </>
              ) : (
                <>
                  <p className="auth-note">
                    A read-only page with the title, structure and lyrics. No account needed; voice
                    takes and the beat stay out of it. It is a copy of the song as it is now — later
                    edits stay private until you update it.
                  </p>
                  {canEdit ? (
                    <button
                      className="primary-btn"
                      onClick={() => void publish()}
                      disabled={pending !== null}
                    >
                      <Globe size={15} /> {pending === 'publish' ? 'Sharing…' : 'Share page'}
                    </button>
                  ) : (
                    <p className="auth-note">
                      Only someone who can edit this song can share a public page.
                    </p>
                  )}
                </>
              )}
              {publicNote && <p className="auth-note is-error">{publicNote}</p>}
            </div>

            <div className="share-block">
              <span className="field-label">Writer invite</span>
              {canEdit && (
                <>
                  <Segmented
                    value={role}
                    onChange={setRole}
                    options={[
                      { value: 'editor', label: 'Edit' },
                      { value: 'viewer', label: 'Read only' },
                    ]}
                    ariaLabel="Invite role"
                  />
                  <button
                    className="ghost-btn"
                    onClick={() => void createLink()}
                    disabled={pending !== null}
                  >
                    <Link2 size={15} /> {pending === 'invite' ? 'Creating…' : 'Create an invite link'}
                  </button>
                </>
              )}
              {link && (
                <div className="share-link">
                  <input
                    className="text-input"
                    readOnly
                    value={link}
                    aria-label="Invite link"
                    onFocus={(event) => event.target.select()}
                  />
                  <button className="ghost-btn sm" onClick={() => void copy()}>
                    {copied ? <Check size={14} /> : <Copy size={14} />}{' '}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              )}
              <p className="auth-note">
                These links don’t expire. Anyone with one joins the song under that role after
                signing in. Anyone who can edit the song can create a link; the link’s creator or
                anyone who can edit the song can revoke it. Once someone joins, only the song’s
                owner can remove them.
              </p>
            </div>
            {note && <p className="auth-note is-error">{note}</p>}

            {invites.length > 0 && (
              <div className="share-members">
                <span className="field-label">Links you’ve made</span>
                {invites.map((invite) => (
                  <div className="member-row" key={invite.token}>
                    <span className="member-email">{INVITE_ROLE_LABEL[invite.role]}</span>
                    <span className="member-role">{when(invite.createdAt)}</span>
                    <button
                      className="ghost-btn sm danger"
                      onClick={() => void revoke(invite)}
                      aria-label={`Revoke ${INVITE_ROLE_LABEL[invite.role]} link`}
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="share-members">
              <span className="field-label">Who has access</span>
              {members.length === 0 ? (
                <p className="auth-note">Just you, so far.</p>
              ) : (
                members.map((member) => (
                  <div className="member-row" key={member.userId}>
                    <span className="member-email">
                      {member.email || 'Signed-in writer'}
                      {member.email === cloud.email ? ' (you)' : ''}
                    </span>
                    <span className={`member-role is-${member.role}`}>{ROLE_LABEL[member.role]}</span>
                    {isOwner && member.role !== 'owner' && (
                      <button
                        className="icon-mini danger"
                        aria-label={`Remove ${member.email || 'collaborator'}`}
                        onClick={() => void remove(member)}
                      >
                        <UserMinus size={13} />
                      </button>
                    )}
                  </div>
                ))
              )}
              {self && (
                <p className="auth-note">
                  {isOwner
                    ? 'As the owner, you can remove anyone from this song.'
                    : 'Only the song’s owner can remove a collaborator.'}
                </p>
              )}
            </div>
            <p className="auth-note">
              Lyrics sync between everyone on the song. Voice takes stay with the people on it.
            </p>
          </>
        )}
      </div>
    </Sheet>
  )
}
