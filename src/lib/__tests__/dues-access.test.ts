import { describe, it, expect } from 'vitest'
import {
  DuesReviewSchema,
  duesRejectionNotice,
  duesReviewDecision,
  duesWithdrawDecision,
} from '../dues'
import { pickSelfUpdateFields, SELF_UPDATE_FIELDS } from '../people'
import { canOpenAdminOnlyPage, canSeeNavHref, isSuperAdmin } from '../access'
import type { SessionUser } from '@/types/domain'

function user(partial: Partial<SessionUser>): SessionUser {
  return {
    id: '1',
    email: 'a@example.com',
    name: 'Account Name',
    person_id: 'p1',
    roles: [],
    ...partial,
  }
}

describe('DuesReviewSchema', () => {
  it('accepts approve and reject, and treats a blank reason as none', () => {
    const approved = DuesReviewSchema.safeParse({ action: 'approve' })
    const rejected = DuesReviewSchema.safeParse({ action: 'reject', reason: '  ' })
    const noted = DuesReviewSchema.safeParse({ action: 'reject', reason: '  Paid the wrong month  ' })
    expect(approved.success && approved.data).toEqual({ action: 'approve', reason: null })
    expect(rejected.success && rejected.data.reason).toBeNull()
    expect(noted.success && noted.data.reason).toBe('Paid the wrong month')
  })

  it('rejects an unknown action and a reason over 500 characters', () => {
    expect(DuesReviewSchema.safeParse({ action: 'withdraw' }).success).toBe(false)
    expect(DuesReviewSchema.safeParse({ action: 'reject', reason: 'x'.repeat(501) }).success).toBe(false)
    expect(DuesReviewSchema.safeParse({ action: 'reject', reason: 'x'.repeat(500) }).success).toBe(true)
  })
})

describe('dues review and withdraw decisions', () => {
  it('lets only an admin review, and only while the submission is pending', () => {
    expect(duesReviewDecision({ actorIsAdmin: false, status: 'pending' })).toEqual({
      ok: false, status: 403, error: 'Forbidden',
    })
    expect(duesReviewDecision({ actorIsAdmin: true, status: 'approved' }).ok).toBe(false)
    expect(duesReviewDecision({ actorIsAdmin: true, status: 'rejected' })).toMatchObject({ status: 409 })
    expect(duesReviewDecision({ actorIsAdmin: true, status: 'pending' })).toEqual({ ok: true })
  })

  it('lets only the owner withdraw, and only while the submission is pending', () => {
    expect(duesWithdrawDecision({
      actorPersonId: 'member-a',
      ownerPersonId: 'member-b',
      status: 'pending',
    })).toEqual({
      ok: false,
      status: 403,
      error: 'You can only withdraw your own submission.',
    })
    expect(duesWithdrawDecision({
      actorPersonId: '',
      ownerPersonId: 'member-a',
      status: 'pending',
    }).ok).toBe(false)
    expect(duesWithdrawDecision({
      actorPersonId: 'member-a',
      ownerPersonId: 'member-a',
      status: 'approved',
    })).toMatchObject({ status: 409 })
    expect(duesWithdrawDecision({
      actorPersonId: 'member-a',
      ownerPersonId: 'member-a',
      status: 'rejected',
    }).ok).toBe(false)
    expect(duesWithdrawDecision({
      actorPersonId: 'member-a',
      ownerPersonId: 'member-a',
      status: 'pending',
    })).toEqual({ ok: true })
  })

  it('includes an optional rejection reason in the member notice', () => {
    expect(duesRejectionNotice(null)).toContain('not approved')
    expect(duesRejectionNotice('Receipt missing')).toContain('Receipt missing')
  })
})

describe('member self-edit fields', () => {
  it('keeps preferred name and drops fields the update handler ignores', () => {
    const picked = pickSelfUpdateFields({
      first_name: 'Ada',
      middle_name: null,
      last_name: 'Lovelace',
      preferred_name: 'Addy',
      phone: '07000',
      email_secondary: 'ada@home.test',
      address: '1 Street',
      gender: 'female',
      email: 'ada@chapter.test',
      date_of_birth: '1990-01-01',
      status: 'active',
      person_types: ['member'],
      date_joined: '2020-01-01',
      notes: 'private',
      profile_photo_url: 'https://example.test/photo.jpg',
    })

    expect(SELF_UPDATE_FIELDS).toContain('preferred_name')
    expect(picked).toEqual({
      first_name: 'Ada',
      middle_name: null,
      last_name: 'Lovelace',
      preferred_name: 'Addy',
      phone: '07000',
      email_secondary: 'ada@home.test',
      address: '1 Street',
      gender: 'female',
    })
    expect(picked).not.toHaveProperty('email')
    expect(picked).not.toHaveProperty('date_of_birth')
    expect(picked).not.toHaveProperty('status')
    expect(picked).not.toHaveProperty('notes')
  })
})

describe('nav visibility', () => {
  const member = user({ roles: ['Member'], person_types: ['member'] })
  const mentor = user({ roles: ['Mentor'], person_types: ['mentor'] })
  const admin = user({ roles: ['Admin'] })
  const leadership = user({ roles: ['Chapter Leadership'] })
  const superAdmin = user({ roles: ['Super Admin'] })

  it('hides committees and trainings from anyone the middleware would redirect', () => {
    for (const href of ['/admin/committees', '/admin/trainings']) {
      expect(canSeeNavHref(href, member)).toBe(false)
      expect(canSeeNavHref(href, mentor)).toBe(false)
      expect(canSeeNavHref(href, null)).toBe(false)
      expect(canSeeNavHref(href, admin)).toBe(true)
      expect(canSeeNavHref(href, leadership)).toBe(true)
      expect(canSeeNavHref(href, superAdmin)).toBe(true)
    }
  })

  it('shows settings only to a Super Admin', () => {
    expect(isSuperAdmin(superAdmin)).toBe(true)
    expect(isSuperAdmin(admin)).toBe(false)
    expect(isSuperAdmin(leadership)).toBe(false)
    expect(canSeeNavHref('/admin/settings', superAdmin)).toBe(true)
    expect(canSeeNavHref('/admin/settings', admin)).toBe(false)
    expect(canSeeNavHref('/admin/settings', leadership)).toBe(false)
    expect(canSeeNavHref('/admin/settings', member)).toBe(false)
  })

  it('leaves pages the role section already allows, including My Dues', () => {
    expect(canSeeNavHref('/dashboard', member)).toBe(true)
    expect(canSeeNavHref('/admin/teams', member)).toBe(true)
    expect(canSeeNavHref('/admin/awards', member)).toBe(true)
    expect(canSeeNavHref('/dues', member)).toBe(true)
    expect(canSeeNavHref('/admin/cmp', mentor)).toBe(true)
  })

  it('hides email compose and document upload from team leads who are not admins', () => {
    expect(canOpenAdminOnlyPage(member)).toBe(false)
    expect(canOpenAdminOnlyPage(mentor)).toBe(false)
    expect(canOpenAdminOnlyPage(user({ roles: [] }))).toBe(false)
    expect(canOpenAdminOnlyPage(admin)).toBe(true)
    expect(canOpenAdminOnlyPage(leadership)).toBe(true)
    expect(canOpenAdminOnlyPage(superAdmin)).toBe(true)
  })
})
