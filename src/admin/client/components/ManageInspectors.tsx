import { useCallback, useEffect, useState } from 'react'
import { ApiError } from '../../../inspections/client/api'
import { fetchUsers, inviteUser, removeUser } from '../api'
import type { ManagedUser, Role } from '../api'
import '../admin.css'

type Users =
  | { state: 'loading' }
  | { state: 'ready'; list: ManagedUser[] }
  | { state: 'missing' }
  | { state: 'error'; message: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ROLE_LABEL: Record<Role, string> = { inspector: 'Inspector', admin: 'Administrator' }
const STATUS_LABEL = { invited: 'Invited', active: 'Active', removed: 'Removed' } as const
const ORDER = { active: 0, invited: 1, removed: 2 } as const

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * The administrator's screen for adding and removing inspectors (and other
 * administrators). A header button opens it as a panel over the map. Adding
 * someone emails them how to sign in; they get access when they first
 * sign in with that Google account. Removing someone deactivates them: they can
 * no longer sign in, and their past inspections are kept.
 */
export default function ManageInspectors({ currentUserId }: { currentUserId?: number }) {
  const [open, setOpen] = useState(false)
  const [users, setUsers] = useState<Users>({ state: 'loading' })

  const load = useCallback(() => {
    setUsers({ state: 'loading' })
    fetchUsers().then(
      (list) => setUsers({ state: 'ready', list }),
      (e) => setUsers(e instanceof ApiError && e.status === 404 ? { state: 'missing' } : { state: 'error', message: message(e) }),
    )
  }, [])

  const toggle = () => {
    if (!open) load()
    setOpen(!open)
  }

  // Closing with Escape, like the other panels people expect to dismiss.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const replace = (user: ManagedUser) => setUsers((u) => u.state !== 'ready' ? u : {
    state: 'ready',
    list: u.list.some((x) => x.user_id === user.user_id)
      ? u.list.map((x) => (x.user_id === user.user_id ? user : x))
      : [...u.list, user],
  })

  return (
    <div className="admin-menu">
      <button
        type="button"
        className="admin-button"
        aria-expanded={open}
        aria-controls="admin-panel"
        onClick={toggle}
      >
        Inspectors
      </button>
      {open && (
        <section id="admin-panel" className="admin-panel" aria-labelledby="admin-title">
          <header className="admin-head">
            <h2 id="admin-title">Inspectors &amp; administrators</h2>
            <button type="button" className="admin-close" onClick={() => setOpen(false)}>Close</button>
          </header>
          <InviteForm
            existing={users.state === 'ready' ? users.list : []}
            disabled={users.state === 'missing'}
            onInvited={replace}
          />
          <UserList users={users} currentUserId={currentUserId} onRetry={load} onRemoved={replace} />
        </section>
      )}
    </div>
  )
}

function InviteForm({ existing, disabled, onInvited }: {
  existing: ManagedUser[]
  disabled: boolean
  onInvited: (user: ManagedUser) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('inspector')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = { name: name.trim(), email: email.trim().toLowerCase(), role }
    if (!trimmed.name) return setResult({ ok: false, text: 'Enter the person’s name.' })
    if (!EMAIL.test(trimmed.email)) return setResult({ ok: false, text: 'Enter a valid email address.' })
    const taken = existing.find((u) => u.email.toLowerCase() === trimmed.email && u.status !== 'removed')
    if (taken) return setResult({ ok: false, text: `${taken.email} already has access (${STATUS_LABEL[taken.status].toLowerCase()}).` })

    setBusy(true)
    setResult(null)
    try {
      const { user, emailed } = await inviteUser(trimmed)
      onInvited(user)
      setResult(emailed
        ? { ok: true, text: `Added ${user.email} and emailed them how to sign in.` }
        : { ok: false, text: `Added ${user.email}, but the email to them couldn’t be sent. Let them know to sign in with Google using this address.` })
      setName('')
      setEmail('')
      setRole('inspector')
    } catch (err) {
      setResult({ ok: false, text: message(err) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="admin-invite" onSubmit={submit} noValidate>
      <h3>Add a person</h3>
      <p className="admin-help">
        They’ll get an email telling them to sign in with Google using this address. UMBC staff use their UMBC
        address; contractors can use their own Google account.
      </p>
      <div className="admin-fields">
        <label className="admin-field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" disabled={disabled || busy} />
        </label>
        <label className="admin-field">
          <span>Email</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" disabled={disabled || busy} />
        </label>
        <label className="admin-field admin-field--role">
          <span>Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={disabled || busy}>
            <option value="inspector">Inspector</option>
            <option value="admin">Administrator</option>
          </select>
        </label>
      </div>
      <div className="admin-actions">
        <button type="submit" className="admin-primary" disabled={disabled || busy}>
          {busy ? 'Adding…' : 'Add person'}
        </button>
        {result && (
          <span className={result.ok ? 'admin-ok' : 'admin-error'} role={result.ok ? 'status' : 'alert'}>{result.text}</span>
        )}
      </div>
    </form>
  )
}

function UserList({ users, currentUserId, onRetry, onRemoved }: {
  users: Users
  currentUserId?: number
  onRetry: () => void
  onRemoved: (user: ManagedUser) => void
}) {
  if (users.state === 'loading') return <p className="admin-empty">Loading people…</p>
  if (users.state === 'missing') {
    return (
      <p className="admin-empty admin-error" role="alert">
        This screen’s server part is not connected yet (no /api/admin/users route), so nobody can be listed, added or removed.
      </p>
    )
  }
  if (users.state === 'error') {
    return (
      <div className="admin-empty" role="alert">
        <p className="admin-error">{users.message}</p>
        <button type="button" className="admin-secondary" onClick={onRetry}>Try again</button>
      </div>
    )
  }

  const list = [...users.list].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name))
  return (
    <div className="admin-people">
      <h3>People with access</h3>
      {list.length === 0 ? (
        <p className="admin-empty">Nobody has been added yet.</p>
      ) : (
        <ul className="admin-list">
          {list.map((u) => <UserRow key={u.user_id} user={u} isYou={u.user_id === currentUserId} onRemoved={onRemoved} />)}
        </ul>
      )}
    </div>
  )
}

function UserRow({ user, isYou, onRemoved }: { user: ManagedUser; isYou: boolean; onRemoved: (user: ManagedUser) => void }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const remove = async () => {
    setBusy(true)
    setError(null)
    try {
      onRemoved(await removeUser(user.user_id))
      setConfirming(false)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className={`admin-row admin-row--${user.status}`}>
      <div className="admin-who">
        <span className="admin-name">{user.name}{isYou && <span className="admin-you"> (you)</span>}</span>
        <span className="admin-email">{user.email}</span>
      </div>
      <span className={`admin-role admin-role--${user.role}`}>{ROLE_LABEL[user.role]}</span>
      <span className={`admin-status admin-status--${user.status}`}>{STATUS_LABEL[user.status]}</span>
      {user.status !== 'removed' && !isYou && !confirming && (
        <button type="button" className="admin-remove" onClick={() => setConfirming(true)}>Remove</button>
      )}
      {confirming && (
        <div className="admin-confirm" role="alertdialog" aria-label={`Remove ${user.name}`}>
          <p>
            Remove access for <b>{user.name}</b>? They will no longer be able to sign in. Their past
            inspections are kept.
          </p>
          <div className="admin-actions">
            <button type="button" className="admin-danger" onClick={remove} disabled={busy}>
              {busy ? 'Removing…' : 'Remove access'}
            </button>
            <button type="button" className="admin-secondary" onClick={() => setConfirming(false)} disabled={busy}>Keep</button>
          </div>
          {error && <p className="admin-error" role="alert">{error}</p>}
        </div>
      )}
    </li>
  )
}
