// Decides what an error card says. Kept free of React so unit tests can check the wording directly.
// The staff-session wording is shared by ErrorState, FormAlert and the Users page (adminUserChange.js),
// so there is one version of the "admin session ended" message.

export const STAFF_REAUTH_CODE = 'STAFF_REAUTH'
export const STAFF_REAUTH_TITLE = 'Your admin session has ended'
export const STAFF_REAUTH_MESSAGE = 'Sign in again with your Authenticator code to continue.'
export const SIGN_IN_AGAIN = 'Sign in again'
export const FORBIDDEN_TITLE = 'You don’t have access to this page'

type ApiLikeError = { status?: number; code?: string; message?: string } | null | undefined

/** The Marketplace Admin staff session (30-minute idle limit) has ended; ordinary sign-in may still be valid. */
export const isStaffReauth = (error: ApiLikeError) => error?.status === 401 && error?.code === STAFF_REAUTH_CODE

/** The existing sign-in page; it asks for the Authenticator code for staff accounts, then returns to `current`. */
export const staffSignInPath = (current?: string | null) => '/login?next=' + encodeURIComponent(current || '/admin')

/** The API client's fallback text; showing it under the "Something went wrong" title would say the same thing twice. */
export const CLIENT_FALLBACK_MESSAGE = 'Something went wrong. Please try again.'
const RETRY_MESSAGE = 'We couldn’t load this right now. Please try again in a moment.'

/** Where a "not found" card sends people back to: the dashboard they are in, otherwise the marketplace. */
export function backLinkFor(pathname?: string | null): { label: string; href: string } {
  if (pathname === '/admin' || pathname?.startsWith('/admin/')) return { label: 'Back to Marketplace Admin', href: '/admin' }
  if (pathname === '/studio' || pathname?.startsWith('/studio/')) return { label: 'Back to My Shop Dashboard', href: '/studio' }
  return { label: 'Browse the marketplace', href: '/products' }
}

export type ErrorView =
  | { kind: 'staff-reauth'; title: string; message: string; action: 'sign-in' }
  | { kind: 'forbidden'; title: string; message: string; action: null }
  | { kind: 'offline'; title: string; message: string; action: 'retry' }
  | { kind: 'not-found'; title: string; message: string; action: 'back'; back: { label: string; href: string } }
  | { kind: 'generic'; title: string; message: string; action: 'retry' }

/**
 * `pageTitle` is the page's own wording for "you can't have this": it replaces the title only for 404 ("This item
 * isn’t available") and 403 ("Sign in to see this order"). A server or network failure, an ended admin session and
 * anything else keep their own title, so a page never says an item is gone when the API is down.
 */
export function describeError(error: ApiLikeError, pageTitle?: string, pathname?: string | null): ErrorView {
  const raw = error?.message
  const message = !raw || raw === CLIENT_FALLBACK_MESSAGE ? RETRY_MESSAGE : raw
  if (isStaffReauth(error)) return { kind: 'staff-reauth', title: STAFF_REAUTH_TITLE, message: STAFF_REAUTH_MESSAGE, action: 'sign-in' }
  if (error?.status === 403) return { kind: 'forbidden', title: pageTitle || FORBIDDEN_TITLE, message, action: null }
  if (error?.code === 'NETWORK_ERROR') return { kind: 'offline', title: 'You appear to be offline', message, action: 'retry' }
  if (error?.status === 404) return { kind: 'not-found', title: pageTitle || 'We couldn’t find that', message, action: 'back', back: backLinkFor(pathname) }
  return { kind: 'generic', title: 'Something went wrong', message, action: 'retry' }
}
