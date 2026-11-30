import type { APIRoute } from 'astro'
import { supabaseAdmin } from '@/lib/supabase'
import { writeAuditLog } from '@/lib/audit'
import { requireAdmin } from '@/lib/http'
import { isAdmin } from '@/lib/rbac'
import { UpdatePraiseSchema, type PraiseVisibility } from '@/lib/recognition'

export const PUT: APIRoute = async ({ params, request, locals }) => {
  const user = locals.user
  if (!user || !isAdmin(user)) return requireAdmin(user)!

  const praiseId = params.id ?? ''
  if (!praiseId) {
    return new Response(JSON.stringify({ error: 'Praise not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  let body: unknown
  try { body = await request.json() } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })
  }

  const parsed = UpdatePraiseSchema.safeParse(body)
  if (!parsed.success) {
    return new Response(
      JSON.stringify({ error: 'Validation failed', issues: parsed.error.flatten() }),
      { status: 422, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const { data: before } = await supabaseAdmin
    .from('praise').select('*').eq('id', praiseId).single()

  if (!before) {
    return new Response(JSON.stringify({ error: 'Praise not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  const update: { recipient_id: string; message: string; visibility?: PraiseVisibility } = {
    recipient_id: parsed.data.recipient_id,
    message: parsed.data.message,
  }
  if (parsed.data.visibility) update.visibility = parsed.data.visibility

  const { data: praise, error } = await supabaseAdmin
    .from('praise')
    .update(update)
    .eq('id', praiseId)
    .select()
    .single()

  if (error || !praise) {
    console.error('[PUT /api/praise/:id] DB error:', error)
    return new Response(JSON.stringify({ error: 'Failed to update praise' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }

  await writeAuditLog({
    actorId: user.person_id,
    action: 'update',
    targetTable: 'praise',
    targetId: praiseId,
    beforeValue: before as Record<string, unknown>,
    afterValue: praise as Record<string, unknown>,
  })

  return new Response(JSON.stringify({ data: praise }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })
}

export const DELETE: APIRoute = async ({ params, locals }) => {
  if (!locals.user || !isAdmin(locals.user)) return requireAdmin(locals.user)!

  const { data: before } = await supabaseAdmin
    .from('praise').select('*').eq('id', params.id ?? '').single()

  if (!before) {
    return new Response(JSON.stringify({ error: 'Praise not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  // Soft archive
  const { data: updated, error } = await supabaseAdmin
    .from('praise')
    .update({ is_archived: true })
    .eq('id', params.id ?? '')
    .select()
    .single()

  if (error || !updated) {
    console.error('[DELETE /api/praise/:id] DB error:', error)
    return new Response(JSON.stringify({ error: 'Failed to archive praise' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }

  await writeAuditLog({
    actorId: locals.user.person_id,
    action: 'archive',
    targetTable: 'praise',
    targetId: params.id ?? '',
    beforeValue: before as Record<string, unknown>,
  })

  return new Response(JSON.stringify({ data: updated }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })
}
