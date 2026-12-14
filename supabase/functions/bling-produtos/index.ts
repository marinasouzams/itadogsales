/**
 * bling-produtos — cria no Bling um produto cadastrado primeiro no Itadog.
 *
 * POST { items: [{ product_id, modelo }], dry?: boolean }
 *  - modelo: código de um produto parecido que já está no Bling; dele vêm unidade e dados fiscais (NCM, CEST, origem)
 *  - dry: mostra o que seria enviado, sem criar nada
 * Se o código já existir no Bling, só liga os dois. Depois disso o Bling é o dono do cadastro (products_sync).
 * Admin logado (JWT) ou x-bling-cron-secret. Deploy com verify_jwt = false.
 */
import { adminClient, authorizeInternal, BlingError, blingFetch, logSync } from '../_shared/bling.ts'

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>
type SB = ReturnType<typeof adminClient>

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

/** Mesma chave do products_sync: código sem O/0 à esquerda. */
const codeKey = (c: unknown) => String(c ?? '').trim().toUpperCase().replace(/^[O0]+/, '')

async function findInBling(sb: SB, code: string): Promise<Json | null> {
  const res = await blingFetch<{ data?: Json[] }>(sb, `/produtos?criterio=5&tipo=T&codigos[]=${encodeURIComponent(code)}`)
  return (res.data ?? []).find(p => p.situacao !== 'E' && codeKey(p.codigo) === codeKey(code)) ?? null
}

async function pushProduct(sb: SB, productId: string, modelo: string, dry: boolean): Promise<Json> {
  const { data: p } = await sb.from('products').select('id, code, name, price, unit, bling_id, product_type').eq('id', productId).maybeSingle()
  if (!p) throw new BlingError(404, 'Produto não encontrado no Itadog.')
  if (p.bling_id) return { codigo: p.code, resultado: 'já ligado', bling_id: p.bling_id }
  if (p.product_type === 'kit_promocional') throw new BlingError(422, 'Kit promocional precisa ser cadastrado direto no Bling.')
  if (!codeKey(p.code)) throw new BlingError(422, `Produto "${p.name}" está sem código.`)

  const found = await findInBling(sb, p.code)
  let blingId = found?.id as number | undefined
  let body: Json | null = null

  if (!found) {
    const { data: ref } = await sb.from('bling_products').select('bling_id').eq('codigo', modelo).neq('situacao', 'E').is('parent_bling_id', null).maybeSingle()
    if (!ref) throw new BlingError(404, `Produto modelo ${modelo} não encontrado no Bling.`)
    const { data: m } = await blingFetch<{ data: Json }>(sb, `/produtos/${ref.bling_id}`)
    if (!m.tributacao?.ncm) throw new BlingError(422, `Produto modelo ${modelo} está sem NCM no Bling.`)
    const t = m.tributacao as Json
    const tributacao = Object.fromEntries(
      ['origem', 'ncm', 'cest', 'spedTipoItem'].filter(k => t[k] !== undefined && t[k] !== null && t[k] !== '').map(k => [k, t[k]]),
    )
    body = {
      nome: p.name, codigo: p.code, preco: Number(p.price),
      tipo: 'P', situacao: 'A', formato: 'S',
      unidade: m.unidade || 'UN',
      ...(m.condicao !== undefined ? { condicao: m.condicao } : {}),
      ...(m.tipoProducao ? { tipoProducao: m.tipoProducao } : {}),
      ...(m.marca ? { marca: m.marca } : {}),
      ...(m.categoria?.id ? { categoria: { id: m.categoria.id } } : {}),
      tributacao,
    }
    if (dry) return { codigo: p.code, resultado: 'seria criado', modelo: m.nome, envio: body, tributacao_modelo: t }
    const created = await blingFetch<{ data: { id: number } }>(sb, '/produtos', { method: 'POST', body: JSON.stringify(body) })
    blingId = created.data.id
  } else if (dry) return { codigo: p.code, resultado: 'seria ligado', no_bling: found.nome }

  const { error } = await sb.from('products').update({ bling_id: String(blingId) }).eq('id', p.id)
  if (error) throw new BlingError(500, `Criado no Bling (${blingId}), mas não foi ligado no Itadog: ${error.message}`)
  await logSync(sb, {
    entity: 'produtos', action: found ? 'link' : 'create', local_id: p.id, bling_id: String(blingId),
    message: `Produto ${p.code} ${p.name} ${found ? 'ligado ao que já existia' : 'criado'} no Bling`,
  })
  return { codigo: p.code, resultado: found ? 'ligado' : 'criado', bling_id: blingId }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)
  const sb = adminClient()
  if (!(await authorizeInternal(sb, req))) return json({ error: 'Não autorizado.' }, 401)
  const body = await req.json().catch(() => ({})) as { items?: { product_id: string; modelo: string }[]; dry?: boolean }
  if (!body.items?.length) return json({ error: 'Informe os produtos.' }, 400)

  const results: Json[] = []
  for (const it of body.items) {
    try {
      results.push(await pushProduct(sb, it.product_id, String(it.modelo ?? ''), !!body.dry))
    } catch (e) {
      const err = e instanceof BlingError ? e : new BlingError(500, String(e))
      if (!body.dry) await logSync(sb, { level: 'error', entity: 'produtos', action: 'create', message: err.message, http_status: err.status, local_id: it.product_id, details: err.details })
      results.push({ product_id: it.product_id, erro: err.message, detalhes: err.details })
    }
  }
  return json({ ok: results.every(r => !r.erro), dry: !!body.dry, results })
})
