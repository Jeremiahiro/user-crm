import { z } from 'zod'

export const AWARD_TYPES = [
  'member_of_the_year',
  'volunteer_of_the_year',
  'mentor_of_the_year',
  'rising_star',
  'community_impact',
  'leadership_excellence',
  'special_recognition',
] as const

export type AwardType = (typeof AWARD_TYPES)[number]

export const AWARD_TYPE_LABELS: Record<AwardType, string> = {
  member_of_the_year: 'Member of the Year',
  volunteer_of_the_year: 'Volunteer of the Year',
  mentor_of_the_year: 'Mentor of the Year',
  rising_star: 'Rising Star',
  community_impact: 'Community Impact',
  leadership_excellence: 'Leadership Excellence',
  special_recognition: 'Special Recognition',
}

export const PRAISE_VISIBILITIES = ['public', 'admin_only'] as const
export type PraiseVisibility = (typeof PRAISE_VISIBILITIES)[number]

/**
 * Editable award fields. `awarded_by` stays as the original giver.
 * A blank citation is stored as null.
 */
export const UpdateAwardSchema = z.object({
  person_id: z.string().uuid('Member is required'),
  type: z.enum(AWARD_TYPES, { message: 'Invalid award type' }),
  year: z.number().int().min(2000).max(2100),
  citation: z
    .string()
    .trim()
    .nullable()
    .transform((value) => (value ? value : null)),
})

/** Editable praise fields. `given_by` stays as the original giver. */
export const UpdatePraiseSchema = z.object({
  recipient_id: z.string().uuid('Recipient is required'),
  message: z.string().trim().min(1, 'Message is required').max(1000),
  visibility: z.enum(PRAISE_VISIBILITIES).optional(),
})
