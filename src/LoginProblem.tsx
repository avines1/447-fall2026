import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { fetchMe } from './admin/client/api'
import { ApiError } from './inspections/client/api'
import './loginProblem.css'

interface Action {
  label: string
  onClick: () => void
}

/**
 * A full-page message on the login screen's black background, for when
 * signing in did not get the person into the app.
 */
export function LoginProblem({ title, children, actions }: {
  title: string
  children: ReactNode
  actions: Action[]
}) {
  return (
    <div className="login-screen">
      <div className="login-content login-problem" role="alert">
        <h1>{title}</h1>
        <div className="login-problem-text">{children}</div>
        <div className="login-problem-actions">
          {actions.map((a, i) => (
            <button
              key={a.label}
              type="button"
              className={i === 0 ? 'login-problem-primary' : 'login-problem-secondary'}
              onClick={a.onClick}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

type Access = 'checking' | 'allowed' | 'not-added' | 'deactivated'

/**
 * After Auth0 signs someone in, asks the server whether that account may use
 * the app (GET /api/me), and shows why not instead of an empty map:
 * - 401: the email was never added (or the token carried no email);
 * - 403: an administrator removed the account.
 * Any other failure (offline, server down) lets the page open, so an inspector
 * in a dead zone can still work from what is saved on the device.
 */
export function AccessGate({ email, onLogout, children }: {
  email?: string
  onLogout: () => void
  children: ReactNode
}) {
  const [access, setAccess] = useState<Access>('checking')

  useEffect(() => {
    let current = true
    fetchMe().then(
      () => { if (current) setAccess('allowed') },
      (err) => {
        if (!current) return
        if (err instanceof ApiError && err.status === 401) setAccess('not-added')
        else if (err instanceof ApiError && err.status === 403) setAccess('deactivated')
        else setAccess('allowed')
      },
    )
    return () => { current = false }
  }, [])

  if (access === 'checking') {
    return (
      <div className="login-screen">
        <div className="login-content"><p className="login-problem-text">Checking your access…</p></div>
      </div>
    )
  }

  const who = email ? <b>{email}</b> : 'this account'
  const logOut = { label: 'Log out', onClick: onLogout }

  if (access === 'not-added') {
    return (
      <LoginProblem title="This account doesn’t have access" actions={[logOut]}>
        <p>You signed in as {who}, but it hasn’t been added to the UMBC Stormwater Map.</p>
        <p>Ask an administrator to invite this email, or log out and sign in with the account you were invited with.</p>
      </LoginProblem>
    )
  }

  if (access === 'deactivated') {
    return (
      <LoginProblem title="This account has been deactivated" actions={[logOut]}>
        <p>An administrator removed access for {who}. Past inspections are kept.</p>
        <p>If you still need access, ask an administrator to invite you again.</p>
      </LoginProblem>
    )
  }

  return <>{children}</>
}
