import { request } from '../../inspections/client/api'

/**
 * The calls the Manage inspectors screen makes (server: routes/admin.ts). Each
 * route checks that the signed-in user is an active administrator.
 *
 *   GET  /api/admin/users                    → { users: ManagedUser[] }
 *   POST /api/admin/invitations              body { name, email, role }
 *                                            → 201 { user: ManagedUser, emailed, emailError? }
 *                                              (status 'invited'; emailed false if the email failed)
 *                                            409 if the email already has access
 *   POST /api/admin/users/:userId/deactivate → { user: ManagedUser } (status 'removed')
 *                                            409 for your own account
 *
 * Errors use the app's usual body, { error: "message" }, which the screen shows as is.
 * "Remove" deactivates (app_user.is_active = false); it never deletes the row, so
 * the person's past inspections keep their inspector.
 */

export type Role = 'inspector' | 'admin'

/** How the screen shows a person: invited but not signed in yet, active, or removed. */
export type UserStatus = 'invited' | 'active' | 'removed'

export interface ManagedUser {
  user_id: number
  name: string
  email: string
  role: Role
  status: UserStatus
  /** ISO time of their last sign-in, or null if they never signed in. */
  last_login_at: string | null
}

export interface Invitation {
  name: string
  email: string
  role: Role
}

/** The signed-in user, from GET /api/me. */
export interface CurrentUser {
  user_id: number
  name: string
  email: string
  role: Role
}

export async function fetchMe(): Promise<CurrentUser> {
  return (await request<{ user: CurrentUser }>('/api/me', undefined, 6000)).user
}

export async function fetchUsers(): Promise<ManagedUser[]> {
  return (await request<{ users: ManagedUser[] }>('/api/admin/users', undefined, 6000)).users
}

export interface InviteResult {
  user: ManagedUser
  /** Whether the invitation email went out. The person is added either way. */
  emailed: boolean
  emailError?: string
}

export async function inviteUser(invitation: Invitation): Promise<InviteResult> {
  return request<InviteResult>('/api/admin/invitations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(invitation),
  }, 40_000)
}

export async function removeUser(userId: number): Promise<ManagedUser> {
  return (await request<{ user: ManagedUser }>(`/api/admin/users/${userId}/deactivate`, { method: 'POST' }, 6000)).user
}
