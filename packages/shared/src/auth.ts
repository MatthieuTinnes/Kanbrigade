import { z } from 'zod'

/** `admin`: member of the SSO's admin group (`OIDC_ADMIN_GROUP`). */
export const UserRole = z.enum(['admin', 'user'])
export type UserRole = z.infer<typeof UserRole>

/** Id of the implicit user of the single-user mode (`MULTI_USER` unset). */
export const DEFAULT_USER_ID = 'default'

export const User = z.object({
  id: z.string(),
  /** `preferred_username` of the SSO, else the email, else the subject. */
  login: z.string(),
  name: z.string(),
  email: z.string(),
  role: UserRole,
  createdAt: z.string(),
  lastLoginAt: z.string().nullable(),
  lastSeenAt: z.string().nullable(),
})
export type User = z.infer<typeof User>

/** A user as the administrators see them. */
export const UserSummary = User.extend({
  /** Refused at login, sessions closed, agents stopped and no longer started; projects kept. */
  disabled: z.boolean(),
  projectCount: z.number().int(),
})
export type UserSummary = z.infer<typeof UserSummary>

export const UpdateUserBody = z.object({ disabled: z.boolean() })
export type UpdateUserBody = z.infer<typeof UpdateUserBody>

/** Who is using the interface. `user` is null when a login is needed. */
export const AuthSession = z.object({
  /** `MULTI_USER` is set: every user logs in through the SSO. */
  multiUser: z.boolean(),
  user: User.nullable(),
})
export type AuthSession = z.infer<typeof AuthSession>

/** Where the browser goes after logging out: the SSO's logout page, or the interface. */
export const LogoutResult = z.object({
  redirect: z.string(),
})
export type LogoutResult = z.infer<typeof LogoutResult>

/** Why the SSO login failed, passed back to the interface as `?authError=`. */
export const AuthError = z.enum(['denied', 'forbidden', 'disabled', 'expired', 'failed'])
export type AuthError = z.infer<typeof AuthError>
