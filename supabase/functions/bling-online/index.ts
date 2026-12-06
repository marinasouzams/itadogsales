/**
 * bling-online — vendas de marketplace (Mercado Livre etc.): Bling → Itadog (somente leitura).
 *
 * Pedido online = pedido de venda do Bling com loja (loja.id ≠ 0). Os do varejo têm loja 0 e
 * numeroLoja "PED-…"; os do atacado têm loja 0 e numeroLoja vazio.
 *
 * POST { from?: 'YYYY-MM-DD', dry?: boolean } — pg_cron/webhook (x-bling-cron-secret) ou admin logado.
 *  - sem "from": últimos 30 dias
 *  - dry: só lista, sem gravar
 * Deploy com verify_jwt = false; a autorização é feita em authorizeInternal().
 */
import { adminClient, authorizeInternal, blingFetch, BlingError, logSync } from '../_shared/bling.ts'
import { sendPushToAdmins } from '../_shared/push.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

type SB = SupabaseClient
// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

const SIT_ATENDIDO = 9
const SIT_CANCELADO = 12
const FINAL = new Set([SIT_ATENDIDO, SIT_CANCELADO])
/** Pedido ainda em andamento: relê o detalhe (rastreio, nota) no máximo a cada 30 min. */
const RECHECK_MS = 30 * 60 * 1000

const NFE_SITUACAO: Record<number, string> = {
  1: 'Pendente', 2: 'Cancelada', 3: 'Aguardando recibo', 4: 'Rejeitada', 5: 'Autorizada',
  6: 'Emitida DANFE', 7: 'Registrada', 8: 'Aguardando protocolo', 9: 'Denegada', 10: 'Consulta situação', 11: 'Bloqueada',
}
/** Intermediador (CNPJ) → nome do canal, para lojas novas. */
const MARKETPLACES: Record<string, string> = {
  '03007331000141': 'Mercado Livre',
  '35635824000112': 'Shopee',
}

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const ymd = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !v.startsWith('0000') ? v.slice(0, 10) : null)
const num = (v: unknown) => Number(v ?? 0) || 0
const round2 = (n: number) => Math.round(n * 100) / 100

/** Próximo dia útil (seg–sex) depois da data da venda — prazo estimado de despacho. */
function nextBusinessDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  do { d.setUTCDate(d.getUTCDate() + 1) } while (d.getUTCDay() === 0 || d.getUTCDay() === 6)
  return d.toISOString().slice(0, 10)
}

/** "Fulano de Tal (apelido)" → nome e apelido. */
function splitName(nome: string): { name: string; nickname: string | null } {
  const m = /^(.*?)\s*\(([^()]+)\)\s*$/.exec(nome ?? '')
  return m ? { name: m[1].trim(), nickname: m[2].trim() } : { name: (nome ?? '').trim(), nickname: null }
}

async function listOrders(sb: SB, from: string): Promise<Json[]> {
  const all: Json[] = []
  for (let page = 1; page <= 30; page++) {
    const res = await blingFetch<{ data?: Json[] }>(sb, `/pedidos/vendas?limite=100&pagina=${page}&dataInicial=${from}`)
    const list = res.data ?? []
    all.push(...list)
    if (list.length < 100) break
  }
  return all
}

async function loadNfe(sb: SB, nfeId: number): Promise<Json> {
  try {
    const nfe = (await blingFetch<{ data: Json }>(sb, `/nfe/${nfeId}`)).data
    const s = Number(nfe?.situacao)
    return {
      nfe_id: nfeId,
      nfe_number: nfe?.numero ? String(nfe.numero) : null,
      nfe_status: NFE_SITUACAO[s] ?? (Number.isFinite(s) ? String(s) : null),
      nfe_danfe_url: nfe?.linkDanfe || nfe?.linkPDF || null,
    }
  } catch {
    return { nfe_id: nfeId }
  }
}

async function storeName(sb: SB, cache: Map<number, string>, storeId: number, intermediadorCnpj: string): Promise<string> {
  const known = cache.get(storeId)
  if (known) return known
  const name = MARKETPLACES[intermediadorCnpj] ?? `Loja online ${storeId}`
  await sb.from('online_stores').upsert({ store_id: storeId, name }, { onConflict: 'store_id', ignoreDuplicates: true })
  cache.set(storeId, name)
  return name
}

export async function run(sb: SB, opts: { from?: string; dry?: boolean }) {
  const from = opts.from ?? new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10)
  const dry = !!opts.dry

  const [{ data: sitRef }, { data: formaRef }, { data: stores }] = await Promise.all([
    sb.from('bling_reference').select('bling_id, descricao').eq('kind', 'situacao_venda'),
    sb.from('bling_reference').select('bling_id, descricao').eq('kind', 'forma_pagamento'),
    sb.from('online_stores').select('store_id, name'),
  ])
  const sitName = new Map((sitRef ?? []).map(r => [Number(r.bling_id), r.descricao as string]))
  const formaName = new Map((formaRef ?? []).map(r => [Number(r.bling_id), r.descricao as string]))
  const storeCache = new Map((stores ?? []).map(s => [Number(s.store_id), s.name as string]))

  const listed = (await listOrders(sb, from))
    .filter(o => Number(o.loja?.id ?? 0) !== 0 && !String(o.numeroLoja ?? '').startsWith('PED-'))
  const { data: existingRows } = await sb.from('online_orders')
    .select('bling_id, total, bling_situacao_id, detail_at, shipped_source').in('bling_id', listed.map(o => o.id))
  const existing = new Map((existingRows ?? []).map(r => [Number(r.bling_id), r]))

  const stats = { encontrados: listed.length, novos: 0, atualizados: 0, sem_mudanca: 0, erros: 0 }
  const preview: Json[] = []

  for (const o of listed) {
    const prev = existing.get(Number(o.id))
    const sitId = Number(o.situacao?.id ?? 0)
    const recent = prev?.detail_at && Date.now() - Date.parse(prev.detail_at) < RECHECK_MS
    const unchanged = !!prev && num(prev.total) === num(o.total) && Number(prev.bling_situacao_id) === sitId
    if (unchanged && (FINAL.has(sitId) || recent)) { stats.sem_mudanca++; continue }

    try {
      const { data: d } = await blingFetch<{ data: Json }>(sb, `/pedidos/vendas/${o.id}`)
      const saleDate = ymd(d.data) ?? ymd(o.data) ?? new Date().toISOString().slice(0, 10)
      const nfeId = Number(d.notaFiscal?.id ?? 0)
      const nfe = nfeId ? await loadNfe(sb, nfeId) : {}
      const storeId = Number(d.loja?.id ?? o.loja?.id)
      const channel = await storeName(sb, storeCache, storeId, digits(d.intermediador?.cnpj))
      const who = splitName(d.contato?.nome ?? '')
      const etq = d.transporte?.etiqueta ?? {}
      const vol = ((d.transporte?.volumes ?? []) as Json[])[0] ?? {}
      const parcela = ((d.parcelas ?? []) as Json[])[0] ?? {}
      const metodo = /m[ée]todo de pagamento:\s*(.+)/i.exec(String(parcela.observacoes ?? ''))?.[1]?.trim()
      const forma = formaName.get(Number(parcela.formaPagamento?.id ?? 0))
      const total = num(d.total)
      const commission = num(d.taxas?.taxaComissao)
      const shippingCost = num(d.taxas?.custoFrete)

      const items = ((d.itens ?? []) as Json[]).map((it, i) => ({
        line: i + 1,
        product_bling_id: it.produto?.id ? Number(it.produto.id) : null,
        code: it.codigo ?? null,
        description: it.descricao ?? '',
        unit: it.unidade ?? null,
        quantity: num(it.quantidade),
        unit_price: num(it.valor),
        discount: num(it.desconto),
        total: round2(num(it.quantidade) * num(it.valor) - num(it.desconto)),
      }))

      const row: Json = {
        bling_id: Number(d.id), number: String(d.numero), store_id: storeId, channel,
        marketplace_order: String(d.numeroLoja ?? '') || null,
        sale_date: saleDate,
        expected_delivery: ymd(d.dataPrevista),
        customer_name: who.name || null, customer_nickname: who.nickname,
        city: etq.municipio || null, state: etq.uf || null,
        shipping_address: Object.keys(etq).length ? {
          name: etq.nome ?? '', street: etq.endereco ?? '', number: etq.numero ?? '', complement: etq.complemento ?? '',
          neighborhood: etq.bairro ?? '', city: etq.municipio ?? '', state: etq.uf ?? '', zipCode: etq.cep ?? '',
        } : null,
        shipping_service: vol.servico || null,
        tracking_code: vol.codigoRastreamento || null,
        total, products_total: num(d.totalProdutos), discount: num(d.desconto?.valor),
        buyer_freight: num(d.transporte?.frete),
        commission_fee: commission, shipping_cost: shippingCost,
        net_amount: round2(total - commission - shippingCost),
        // O marketplace informa o método real (pix, cartão…); a forma do Bling é só o padrão da integração
        payment_method: metodo ? metodo.charAt(0).toUpperCase() + metodo.slice(1) : forma ?? null,
        payment_release: ymd(parcela.dataVencimento),
        status: sitId === SIT_CANCELADO ? 'cancelado' : 'ativo',
        bling_situacao_id: sitId, bling_situacao: sitName.get(sitId) ?? null,
        items_count: items.length,
        notes: [d.observacoes, d.observacoesInternas].filter(Boolean).join(' | ') || null,
        detail_at: new Date().toISOString(), synced_at: new Date().toISOString(),
        ...nfe,
      }
      // Prazo estimado só enquanto não houver o prazo do marketplace (Etapa 3)
      if (!prev) row.ship_by = nextBusinessDay(saleDate)
      // Atendido no Bling = enviado (a não ser que já tenha sido marcado à mão)
      if (sitId === SIT_ATENDIDO && !prev?.shipped_source) { row.shipped_at = new Date().toISOString(); row.shipped_source = 'bling' }

      preview.push({
        numero: row.number, loja: channel, data: saleDate, cliente: row.customer_name, cidade: `${row.city ?? ''}/${row.state ?? ''}`,
        total, liquido: row.net_amount, situacao: row.bling_situacao, itens: items.length, acao: prev ? 'atualizar' : 'novo',
      })
      if (dry) { prev ? stats.atualizados++ : stats.novos++; continue }

      const { error } = await sb.from('online_orders').upsert(row, { onConflict: 'bling_id' })
      if (error) throw new BlingError(500, error.message)

      if (items.length) {
        const ids = items.map(i => i.product_bling_id).filter(Boolean)
        const { data: prods } = ids.length
          ? await sb.from('products').select('id, bling_id').in('bling_id', ids.map(String))
          : { data: [] }
        const byBling = new Map((prods ?? []).map(p => [Number(p.bling_id), p.id]))
        const { error: e2 } = await sb.from('online_order_items').upsert(items.map(i => ({
          ...i, order_bling_id: row.bling_id, product_id: i.product_bling_id ? byBling.get(i.product_bling_id) ?? null : null,
        })), { onConflict: 'order_bling_id,line' })
        if (e2) throw new BlingError(500, e2.message)
      }
      await sb.from('online_order_items').delete().eq('order_bling_id', row.bling_id).gt('line', items.length)

      if (!prev) {
        stats.novos++
        await logSync(sb, { entity: 'pedidos', action: 'online', message: `Venda online ${channel} nº ${row.number}: R$ ${total.toFixed(2)}`, bling_id: String(row.bling_id) })
        // Aviso no celular (só para venda recente: a importação de pedidos antigos não apita)
        if (row.status === 'ativo' && Date.now() - Date.parse(`${saleDate}T12:00:00Z`) < 3 * 24 * 3600 * 1000) {
          const money = total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
          const what = items.map(i => `${i.quantity}× ${i.description}`).join(', ')
          const where = row.city ? ` · ${row.city}/${row.state ?? ''}` : ''
          const until = row.ship_by ? ` · despachar até ${String(row.ship_by).slice(8, 10)}/${String(row.ship_by).slice(5, 7)}` : ''
          try {
            await sendPushToAdmins(sb, {
              title: `Nova venda · ${channel} · ${money}`,
              body: `${what}${where}${until}`.slice(0, 180),
              url: `/admin/vendas-online/${row.bling_id}`,
              tag: `online-${row.bling_id}`,
            })
          } catch (e) {
            await logSync(sb, { level: 'warn', entity: 'pedidos', action: 'push', message: `Aviso no celular falhou: ${e instanceof Error ? e.message : String(e)}` })
          }
        }
      } else stats.atualizados++
    } catch (e) {
      stats.erros++
      await logSync(sb, { level: 'error', entity: 'pedidos', action: 'online', message: `Pedido online ${o.numero}: ${e instanceof Error ? e.message : String(e)}`, bling_id: String(o.id) })
    }
  }
  return { ...stats, dry, from, pedidos: preview }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)
  const sb = adminClient()
  if (!(await authorizeInternal(sb, req))) return json({ error: 'Não autorizado.' }, 401)
  const body = await req.json().catch(() => ({}))
  try {
    return json({ ok: true, ...(await run(sb, { from: ymd(body.from) ?? undefined, dry: !!body.dry })) })
  } catch (e) {
    const err = e instanceof BlingError ? e : new BlingError(500, String(e))
    await logSync(sb, { level: 'error', entity: 'pedidos', action: 'online', message: err.message, http_status: err.status })
    return json({ error: err.message }, err.status >= 400 && err.status < 600 ? err.status : 500)
  }
})
