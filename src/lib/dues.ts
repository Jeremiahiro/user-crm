import { z } from 'zod'

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const

export function duesMonthName(month: number): string {
  return MONTHS[month - 1] ?? 'Unknown'
}

const optionalReason = z
  .string()
  .trim()
  .max(500, 'Reason must be 500 characters or fewer')
  .nullable()
  .optional()
  .transform((value) => (value ? value : null))

/** Admin approve/reject body. Reason is optional and only stored on reject. */
export const DuesReviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  reason: optionalReason,
})

export const DuesMonthSchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
})

export type DuesAuthDecision =
  | { ok: true }
  | { ok: false; status: 403 | 409; error: string }

/** Only an admin may approve or reject, and only while the submission is pending. */
export function duesReviewDecision(input: {
  actorIsAdmin: boolean
  status: string
}): DuesAuthDecision {
  if (!input.actorIsAdmin) {
    return { ok: false, status: 403, error: 'Forbidden' }
  }
  if (input.status !== 'pending') {
    return { ok: false, status: 409, error: 'Submission is no longer pending.' }
  }
  return { ok: true }
}

/** Only the member who submitted may withdraw, and only while it is pending. */
export function duesWithdrawDecision(input: {
  actorPersonId: string
  ownerPersonId: string
  status: string
}): DuesAuthDecision {
  if (!input.actorPersonId || input.actorPersonId !== input.ownerPersonId) {
    return { ok: false, status: 403, error: 'You can only withdraw your own submission.' }
  }
  if (input.status !== 'pending') {
    return { ok: false, status: 409, error: 'Only a pending submission can be withdrawn.' }
  }
  return { ok: true }
}

export function duesRejectionNotice(reason: string | null | undefined): string {
  if (reason) {
    return `Your dues submission was not approved: ${reason}`
  }
  return 'Your dues submission was not approved. Please contact an admin if you believe this is an error.'
}
