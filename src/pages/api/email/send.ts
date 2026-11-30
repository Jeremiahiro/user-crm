/**
 * POST /api/email/send
 *
 * Generic single-recipient email send. Used by the compose page.
 * Writes an audit log entry for every send.
 */
import type { APIRoute } from 'astro'
import { z } from 'zod'
import { sendEmail, sendEmailBulk } from '@/lib/gmail'
import { writeAuditLog } from '@/lib/audit'
import { requireAdmin } from '@/lib/http'
import { isAdmin } from '@/lib/rbac'

const SendSchema = z.object({
  // Accept a single email or an array
  to: z.union([z.string().email(), z.array(z.string().email()).min(1)]),
  subject: z.string().min(1).max(500),
  html: z.string().min(1),
  personId: z.string().uuid().optional(),
})

export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.user || !isAdmin(locals.user)) return requireAdmin(locals.user)!

  let body: unknown
  try { body = await request.json() } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })
  }

  const parsed = SendSchema.safeParse(body)
  if (!parsed.success) {
    return new Response(
      JSON.stringify({ error: 'Validation failed', issues: parsed.error.flatten() }),
      { status: 422, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const { to, subject, html, personId } = parsed.data
  const recipients = Array.isArray(to) ? to : [to]

  // Send individually so each recipient gets a separate email (no address leakage)
  let failures: { to: string; error?: string }[] = []
  let successes: { to: string; messageId?: string }[] = []

  const onlyRecipient = recipients[0]
  if (recipients.length === 1 && onlyRecipient) {
    const result = await sendEmail({ to: onlyRecipient, subject, html })
    if (result.success) {
      const sent: { to: string; messageId?: string } = { to: onlyRecipient }
      if (result.messageId) sent.messageId = result.messageId
      successes = [sent]
    } else {
      const failed: { to: string; error?: string } = { to: onlyRecipient }
      if (result.error) failed.error = result.error
      failures = [failed]
    }
  } else {
    const results = await sendEmailBulk(recipients.map(addr => ({ to: addr, subject, html })))
    for (const r of results) {
      if (r.success) {
        const sent: { to: string; messageId?: string } = { to: r.to }
        if (r.messageId) sent.messageId = r.messageId
        successes.push(sent)
      } else {
        const failed: { to: string; error?: string } = { to: r.to }
        if (r.error) failed.error = r.error
        failures.push(failed)
      }
    }
  }

  if (successes.length === 0) {
    // All failed
    const firstError = failures[0]?.error ?? 'Unknown error'
    console.error('[email/send] All sends failed:', failures)
    return new Response(
      JSON.stringify({ error: firstError, failures }),
      { status: 502, headers: { 'Content-Type': 'application/json' } },
    )
  }

  // At least some succeeded — audit log and respond
  await writeAuditLog({
    actorId: locals.user.person_id,
    action: 'create',
    targetTable: 'email_send',
    targetId: personId ?? null,  // only store UUID; email addresses go in afterValue
    afterValue: { to: recipients, subject, sent: successes.length, failed: failures.length },
  })

  return new Response(JSON.stringify({
    success: true,
    sent: successes.length,
    failed: failures.length,
    failures: failures.length > 0 ? failures : undefined,
  }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })
}
