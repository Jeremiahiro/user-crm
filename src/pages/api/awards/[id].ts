import type { APIRoute } from 'astro'
import { supabaseAdmin } from '@/lib/supabase'
import { writeAuditLog } from '@/lib/audit'
import { requireAdmin } from '@/lib/http'
import { isAdmin } from '@/lib/rbac'
import { UpdateAwardSchema } from '@/lib/recognition'

export const PUT: APIRoute = async ({ params, request, locals }) => {
  const user = locals.user
  if (!user || !isAdmin(user)) return requireAdmin(user)!

  const awardId = params.id ?? ''
  if (!awardId) {
    return new Response(JSON.stringify({ error: 'Award not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  let body: unknown
  try { body = await request.json() } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })
  }

  const parsed = UpdateAwardSchema.safeParse(body)
  if (!parsed.success) {
    return new Response(
      JSON.stringify({ error: 'Validation failed', issues: parsed.error.flatten() }),
      { status: 422, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const { data: before } = await supabaseAdmin
    .from('awards').select('*').eq('id', awardId).single()

  if (!before) {
    return new Response(JSON.stringify({ error: 'Award not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { data: award, error } = await supabaseAdmin
    .from('awards')
    .update({
      person_id: parsed.data.person_id,
      type: parsed.data.type,
      year: parsed.data.year,
      citation: parsed.data.citation,
    })
    .eq('id', awardId)
    .select()
    .single()

  if (error || !award) {
    console.error('[PUT /api/awards/:id] DB error:', error)
    return new Response(JSON.stringify({ error: 'Failed to update award' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }

  await writeAuditLog({
    actorId: user.person_id,
    action: 'update',
    targetTable: 'awards',
    targetId: awardId,
    beforeValue: before as Record<string, unknown>,
    afterValue: award as Record<string, unknown>,
  })

  return new Response(JSON.stringify({ data: award }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })
}

export const DELETE: APIRoute = async ({ params, locals }) => {
  if (!locals.user || !isAdmin(locals.user)) return requireAdmin(locals.user)!

  const { data: before } = await supabaseAdmin
    .from('awards').select('*').eq('id', params.id ?? '').single()

  if (!before) {
    return new Response(JSON.stringify({ error: 'Award not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  const { error } = await supabaseAdmin
    .from('awards')
    .delete()
    .eq('id', params.id ?? '')

  if (error) {
    console.error('[DELETE /api/awards/:id] DB error:', error)
    return new Response(JSON.stringify({ error: 'Failed to delete award' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }

  await writeAuditLog({
    actorId: locals.user.person_id,
    action: 'delete',
    targetTable: 'awards',
    targetId: params.id ?? '',
    beforeValue: before as Record<string, unknown>,
  })

  return new Response(JSON.stringify({ data: { id: params.id } }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  })
}
