import type { SessionUser } from '@/types/domain'

export const ADMIN_ROLES = ['Super Admin', 'Admin', 'Chapter Leadership']

export function isAdmin(user: SessionUser | undefined | null): boolean {
  return user?.roles?.some(r => ADMIN_ROLES.includes(r)) ?? false
}

/** Settings page and settings API. Admin and Chapter Leadership are not enough. */
export function isSuperAdmin(user: SessionUser | undefined | null): boolean {
  return user?.roles?.includes('Super Admin') ?? false
}

/**
 * Middleware sends non-admins away from these sidebar targets.
 * Kept in lockstep with the /admin allow-list in src/middleware.ts.
 */
const ADMIN_ONLY_NAV_HREFS = new Set(['/admin/committees', '/admin/trainings'])

/** Organisation settings redirects anyone below Super Admin. */
const SUPER_ADMIN_NAV_HREFS = new Set(['/admin/settings'])

/**
 * Whether a sidebar or mobile-nav link should render.
 * Other hrefs stay visible to whichever role section already includes them.
 */
export function canSeeNavHref(href: string, user: SessionUser | undefined | null): boolean {
  if (ADMIN_ONLY_NAV_HREFS.has(href)) return isAdmin(user)
  if (SUPER_ADMIN_NAV_HREFS.has(href)) return isSuperAdmin(user)
  return true
}

/**
 * Email compose and document upload are admin pages. Middleware redirects
 * everyone else, including team leads.
 */
export function canOpenAdminOnlyPage(user: SessionUser | undefined | null): boolean {
  return isAdmin(user)
}

export function isMentor(user: SessionUser | undefined | null): boolean {
  return user?.roles?.some(r => r === 'Mentor') ?? false
}

/**
 * CMP programme access: admins, the Mentor system role, or a person whose
 * membership types include mentor (the role is not in the original seed).
 */
export function canManageCmp(user: SessionUser | undefined | null): boolean {
  if (!user) return false
  if (isAdmin(user) || isMentor(user)) return true
  return user.person_types?.includes('mentor') ?? false
}
