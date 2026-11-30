import type { APIRoute } from 'astro'
import { supabaseAdmin } from '@/lib/supabase'
import { isAdmin } from '@/lib/rbac'
import { createNotification } from '@/lib/notify'
import { writeAuditLog } from '@/lib/audit'
import { DuesReviewSchema, duesMonthName, duesRejectionNotice, duesReviewDecision } from '@/lib/dues'

export const POST: APIRoute = async ({ params, request, locals }) => {
  const user = locals.user
  if (!user?.person_id) {
    return new Response(JSON.stringify({ error: 'Unauthorised' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    })
  }
  if (!isAdmin(user)) {
    return new Response(JSON.stringify({ error: 'Forbidden' }), {
      status: 403, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { id } = params

  let body: unknown
  try { body = await request.json() } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })
  }

  const parsed = DuesReviewSchema.safeParse(body)
  if (!parsed.success) {
    const flat = parsed.error.flatten()
    const message = flat.fieldErrors.reason?.[0]
      ?? flat.fieldErrors.action?.[0]
      ?? 'action must be "approve" or "reject"'
    return new Response(JSON.stringify({ error: message, issues: flat }), {
      status: 422, headers: { 'Content-Type': 'application/json' },
    })
  }

  // Fetch the submission
  const { data: submission, error: fetchError } = await supabaseAdmin
    .from('dues_submissions')
    .select('id, person_id, year, month, status')
    .eq('id', id ?? '')
    .maybeSingle()

  if (fetchError || !submission) {
    return new Response(JSON.stringify({ error: 'Submission not found.' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  type Submission = { id: string; person_id: string; year: number; month: number; status: string }
  const sub = submission as Submission

  const decision = duesReviewDecision({ actorIsAdmin: isAdmin(user), status: sub.status })
  if (!decision.ok) {
    return new Response(JSON.stringify({ error: decision.error }), {
      status: decision.status, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { action, reason } = parsed.data
  const monthName = duesMonthName(sub.month)
  const nextStatus = action === 'approve' ? 'approved' : 'rejected'
  const rejectionReason = action === 'reject' ? reason : null

  if (action === 'approve') {
    // Insert confirmed dues row
    const { error: duesError } = await supabaseAdmin
      .from('dues')
      .upsert({
        person_id: sub.person_id,
        year: sub.year,
        month: sub.month,
        paid_at: new Date().toISOString(),
        recorded_by: user.person_id,
      }, { onConflict: 'person_id,year,month' })

    if (duesError) {
      console.error('[dues review approve] dues insert error:', duesError)
      return new Response(JSON.stringify({ error: 'Failed to record payment.' }), {
        status: 500, headers: { 'Content-Type': 'application/json' },
      })
    }
  }

  // Update submission status before telling the member, so a failed write
  // does not send a notice for a change that did not stick.
  const { data: updated, error: updateError } = await supabaseAdmin
    .from('dues_submissions')
    .update({
      status: nextStatus,
      reviewed_by: user.person_id,
      reviewed_at: new Date().toISOString(),
      rejection_reason: rejectionReason,
    })
    .eq('id', sub.id)
    .eq('status', 'pending')
    .select('id')

  if (updateError) {
    console.error('[dues review] update error:', updateError)
    return new Response(JSON.stringify({ error: 'Failed to update the submission.' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }

  if (!updated || updated.length === 0) {
    return new Response(JSON.stringify({ error: 'Submission is no longer pending.' }), {
      status: 409, headers: { 'Content-Type': 'application/json' },
    })
  }

  if (action === 'approve') {
    await createNotification({
      recipientId: sub.person_id,
      type: 'dues_approved',
      title: `✅ ${monthName} ${sub.year} dues approved`,
      body: 'Your dues payment has been confirmed.',
      link: '/dues',
    })
  } else {
    await createNotification({
      recipientId: sub.person_id,
      type: 'dues_rejected',
      title: `❌ ${monthName} ${sub.year} dues not approved`,
      body: duesRejectionNotice(reason),
      link: '/dues',
    })
  }

  await writeAuditLog({
    actorId: user.person_id,
    action: 'update',
    targetTable: 'dues_submissions',
    targetId: sub.id,
    beforeValue: { status: 'pending' },
    afterValue: { status: nextStatus, rejection_reason: rejectionReason },
  })

  return new Response(JSON.stringify({ ok: true, action }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })
}
