import type { APIRoute } from 'astro'
import { supabaseAdmin } from '@/lib/supabase'
import { isAdmin } from '@/lib/rbac'
import { isChapterMember } from '@/lib/people'
import { dbErrorMessage } from '@/lib/http'
import { notifyMultiple } from '@/lib/notify'
import { writeAuditLog } from '@/lib/audit'
import { DuesMonthSchema, duesMonthName, duesWithdrawDecision } from '@/lib/dues'

// POST — member submits a dues payment claim
export const POST: APIRoute = async ({ request, locals }) => {
  const user = locals.user
  if (!user?.person_id) {
    return new Response(JSON.stringify({ error: 'Unauthorised' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    })
  }
  if (isAdmin(user)) {
    return new Response(JSON.stringify({ error: 'Admins use the direct dues entry.' }), {
      status: 403, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { data: person } = await supabaseAdmin
    .from('people')
    .select('person_types')
    .eq('id', user.person_id)
    .single()
  if (!isChapterMember(person?.person_types as string[] | null)) {
    return new Response(JSON.stringify({ error: 'Dues are only available to members.' }), {
      status: 403, headers: { 'Content-Type': 'application/json' },
    })
  }

  let body: unknown
  try { body = await request.json() } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })
  }

  const parsed = DuesMonthSchema.safeParse(body)
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: 'Validation failed', issues: parsed.error.flatten() }), {
      status: 422, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { year, month } = parsed.data

  // Check not already confirmed paid
  const { data: alreadyPaid } = await supabaseAdmin
    .from('dues')
    .select('id')
    .eq('person_id', user.person_id)
    .eq('year', year)
    .eq('month', month)
    .maybeSingle()

  if (alreadyPaid) {
    return new Response(JSON.stringify({ error: 'This month is already marked as paid.' }), {
      status: 409, headers: { 'Content-Type': 'application/json' },
    })
  }

  // Upsert: allow re-submission if previously rejected
  const { data: submission, error } = await supabaseAdmin
    .from('dues_submissions')
    .upsert({
      person_id: user.person_id,
      year,
      month,
      status: 'pending',
      submitted_at: new Date().toISOString(),
      reviewed_by: null,
      reviewed_at: null,
      rejection_reason: null,
    }, { onConflict: 'person_id,year,month' })
    .select()
    .single()

  if (error) {
    console.error('[POST /api/dues/submit]', error)
    return new Response(JSON.stringify({ error: dbErrorMessage('Failed to submit.', error) }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }

  // Notify all admins
  const ADMIN_ROLES = ['Super Admin', 'Admin', 'Chapter Leadership']

  const { data: memberData } = await supabaseAdmin
    .from('people')
    .select('full_name')
    .eq('id', user.person_id)
    .single()

  const { data: adminPeople } = await supabaseAdmin
    .from('people')
    .select('id, person_roles(roles(name))')
    .eq('is_archived', false)
    .eq('status', 'active')

  type PersonWithRoles = { id: string; person_roles: { roles: { name: string } | null }[] }
  const adminIds = ((adminPeople ?? []) as PersonWithRoles[])
    .filter(p => p.person_roles?.some(pr => pr.roles && ADMIN_ROLES.includes(pr.roles.name)))
    .map(p => p.id)
    .filter(id => id !== user.person_id)

  if (adminIds.length > 0) {
    const monthName = duesMonthName(month)
    const memberName = (memberData as { full_name: string } | null)?.full_name ?? 'A member'
    await notifyMultiple(adminIds, {
      type: 'dues_submitted',
      title: `💰 Dues submission — ${memberName}`,
      body: `${memberName} submitted ${monthName} ${year} dues for approval.`,
      link: '/admin/dues',
    })
  }

  return new Response(JSON.stringify({ data: submission }), {
    status: 201, headers: { 'Content-Type': 'application/json' },
  })
}

// DELETE — member retracts a pending submission
export const DELETE: APIRoute = async ({ request, locals }) => {
  const user = locals.user
  if (!user?.person_id) {
    return new Response(JSON.stringify({ error: 'Unauthorised' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    })
  }

  let body: unknown
  try { body = await request.json() } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })
  }

  const parsed = DuesMonthSchema.safeParse(body)
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: 'Validation failed' }), {
      status: 422, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { year, month } = parsed.data

  const { data: person } = await supabaseAdmin
    .from('people')
    .select('person_types')
    .eq('id', user.person_id)
    .single()
  if (!isChapterMember(person?.person_types as string[] | null)) {
    return new Response(JSON.stringify({ error: 'Dues are only available to members.' }), {
      status: 403, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { data: existing, error: fetchError } = await supabaseAdmin
    .from('dues_submissions')
    .select('id, person_id, year, month, status')
    .eq('person_id', user.person_id)
    .eq('year', year)
    .eq('month', month)
    .maybeSingle()

  if (fetchError) {
    console.error('[DELETE /api/dues/submit]', fetchError)
    return new Response(JSON.stringify({ error: 'Failed to retract.' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }

  if (!existing) {
    return new Response(JSON.stringify({ error: 'Submission not found.' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  type Submission = { id: string; person_id: string; year: number; month: number; status: string }
  const row = existing as Submission
  const decision = duesWithdrawDecision({
    actorPersonId: user.person_id,
    ownerPersonId: row.person_id,
    status: row.status,
  })
  if (!decision.ok) {
    return new Response(JSON.stringify({ error: decision.error }), {
      status: decision.status, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { data: deleted, error } = await supabaseAdmin
    .from('dues_submissions')
    .delete()
    .eq('id', row.id)
    .eq('person_id', user.person_id)
    .eq('status', 'pending')
    .select('id')

  if (error) {
    console.error('[DELETE /api/dues/submit]', error)
    return new Response(JSON.stringify({ error: 'Failed to retract.' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }

  if (!deleted || deleted.length === 0) {
    return new Response(JSON.stringify({ error: 'Only a pending submission can be withdrawn.' }), {
      status: 409, headers: { 'Content-Type': 'application/json' },
    })
  }

  await writeAuditLog({
    actorId: user.person_id,
    action: 'delete',
    targetTable: 'dues_submissions',
    targetId: row.id,
    beforeValue: {
      person_id: row.person_id,
      year: row.year,
      month: row.month,
      status: row.status,
    },
    afterValue: { status: 'withdrawn' },
  })

  return new Response(JSON.stringify({ ok: true }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })
}
