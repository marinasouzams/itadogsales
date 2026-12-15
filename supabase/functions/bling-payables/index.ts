/**
 * bling-payables — contas a pagar: Bling → Itadog (somente leitura).
 *
 * O Bling é a fonte oficial: as contas são criadas e baixadas lá. Aqui só guardamos uma cópia
 * (tabela payables) para a tela Contas a Pagar. Antes de 01/11/2026 vale o histórico da planilha.
 *
 * POST { full?: boolean } — pg_cron (x-bling-cron-secret) ou admin logado.
 *  - lê a lista de contas com vencimento a partir de 01/11/2026
 *  - relê o detalhe (categoria, fornecedor, histórico) das contas novas ou que mudaram,
 *    e das que não são relidas há 6 h (máx. MAX_DETAILS por execução, para caber no tempo)
 *  - conta apagada no Bling sai da cópia
 * Deploy com verify_jwt = false; a autorização é feita em authorizeInternal().
 */
import { adminClient, authorizeInternal, blingFetch, BlingError, logSync } from '../_shared/bling.ts'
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

/** Início do Bling como fonte oficial; antes disso a tela usa o histórico da planilha. */
const FROM = '2026-11-01'
const MAX_DETAILS = 110
const RECHECK_MS = 6 * 3600 * 1000

const ymd = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !v.startsWith('0000') ? v.slice(0, 10) : null)
const num = (v: unknown) => Number(v ?? 0) || 0
const id = (v: unknown) => { const n = Number(v ?? 0); return n > 0 ? n : null }

interface Category { nome: string; pai: number | null; tipo: number }

async function listAll(sb: SB, path: string): Promise<Json[]> {
  const all: Json[] = []
  for (let page = 1; page <= 50; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const res = await blingFetch<{ data?: Json[] }>(sb, `${path}${sep}limite=100&pagina=${page}`)
    const list = res.data ?? []
    all.push(...list)
    if (list.length < 100) return all
  }
  throw new BlingError(500, `Lista longa demais em ${path}`)
}

/** Grupo da tela: Itadog, Família, Planeta Society ou transferência. */
function groupOf(catId: number | null, cats: Map<number, Category>): string {
  const c = catId ? cats.get(catId) : undefined
  if (!c) return 'itadog'
  const names = [c.nome, c.pai ? cats.get(c.pai)?.nome ?? '' : ''].join(' ')
  if (/planeta/i.test(names)) return 'planeta'
  if (/fam[ií]li|magnific/i.test(names)) return 'familia'
  if (c.tipo === 5 || /transfer[eê]ncia/i.test(names)) return 'transf'
  return 'itadog'
}

export async function run(sb: SB, opts: { full?: boolean }) {
  // O Bling aceita no máximo 366 dias por consulta: lê em janelas de 1 ano, até 2 anos à frente
  const DAY = 24 * 3600 * 1000
  const limit = Date.now() + 2 * 365 * DAY
  const listed: Json[] = []
  for (let start = Date.parse(`${FROM}T12:00:00Z`); start <= limit; start += 366 * DAY) {
    const a = new Date(start).toISOString().slice(0, 10)
    const b = new Date(start + 365 * DAY).toISOString().slice(0, 10)
    listed.push(...await listAll(sb, `/contas/pagar?dataVencimentoInicial=${a}&dataVencimentoFinal=${b}`))
  }

  const { data: existingRows, error: exErr } = await sb.from('payables')
    .select('bling_id, amount, situacao, due_date, balance, supplier_id, supplier_name, detail_at').range(0, 9999)
  if (exErr) throw new BlingError(500, `Erro ao ler a cópia: ${exErr.message}`)
  const existing = new Map((existingRows ?? []).map(r => [Number(r.bling_id), r]))
  const supplierNames = new Map<number, string>()
  for (const r of existingRows ?? []) if (r.supplier_id && r.supplier_name) supplierNames.set(Number(r.supplier_id), r.supplier_name)

  // Quem precisa de detalhe: nova, mudou na lista, ou leitura antiga
  const now = Date.now()
  const changed: Json[] = []
  const stale: Json[] = []
  for (const c of listed) {
    const prev = existing.get(Number(c.id))
    if (!prev || num(prev.amount) !== num(c.valor) || Number(prev.situacao) !== Number(c.situacao) || prev.due_date !== ymd(c.vencimento)) changed.push(c)
    else if (opts.full || !prev.detail_at || now - Date.parse(prev.detail_at) > RECHECK_MS) stale.push(c)
  }
  stale.sort((a, b) => Date.parse(existing.get(Number(a.id))?.detail_at ?? 0) - Date.parse(existing.get(Number(b.id))?.detail_at ?? 0))
  const toDetail = [...changed, ...stale].slice(0, MAX_DETAILS)

  const stats = { no_bling: listed.length, novas: 0, atualizadas: 0, removidas: 0, pendentes: changed.length + stale.length - toDetail.length, erros: 0 }

  if (toDetail.length) {
    const cats = new Map<number, Category>()
    for (const c of await listAll(sb, '/categorias/receitas-despesas')) {
      cats.set(Number(c.id), { nome: String(c.descricao ?? ''), pai: id(c.idCategoriaPai), tipo: Number(c.tipo) })
    }

    for (const c of toDetail) {
      try {
        const d = (await blingFetch<{ data: Json }>(sb, `/contas/pagar/${c.id}`)).data
        const supplierId = id(d?.contato?.id)
        let supplierName = supplierId ? supplierNames.get(supplierId) ?? null : null
        if (supplierId && !supplierName) {
          try {
            const ct = (await blingFetch<{ data: Json }>(sb, `/contatos/${supplierId}`)).data
            supplierName = String(ct?.nome ?? '').trim() || null
            if (supplierName) supplierNames.set(supplierId, supplierName)
          } catch { /* fica sem nome; tenta de novo na próxima leitura */ }
        }
        const catId = id(d?.categoria?.id)
        const row = {
          bling_id: Number(d.id ?? c.id),
          due_date: ymd(d.vencimento) ?? ymd(c.vencimento),
          original_due: ymd(d.vencimentoOriginal),
          issue_date: ymd(d.dataEmissao),
          competence: ymd(d.competencia),
          amount: num(d.valor ?? c.valor),
          balance: num(d.saldo),
          situacao: Number(d.situacao ?? c.situacao),
          supplier_id: supplierId,
          supplier_name: supplierName,
          category_id: catId,
          category_name: catId ? cats.get(catId)?.nome ?? null : null,
          group_key: groupOf(catId, cats),
          notes: String(d.historico ?? '').trim() || null,
          document_number: String(d.numeroDocumento ?? '').trim() || null,
          account_id: id(d?.portador?.id),
          detail_at: new Date().toISOString(),
          synced_at: new Date().toISOString(),
        }
        if (!row.due_date) throw new Error('sem vencimento')
        const { error } = await sb.from('payables').upsert(row, { onConflict: 'bling_id' })
        if (error) throw new Error(error.message)
        if (existing.has(row.bling_id)) stats.atualizadas++
        else stats.novas++
      } catch (e) {
        stats.erros++
        await logSync(sb, { level: 'error', entity: 'financeiro', action: 'contas_pagar', message: `Conta a pagar ${c.id}: ${e instanceof Error ? e.message : String(e)}`, bling_id: String(c.id) })
      }
    }
  }

  // Apagadas no Bling saem da cópia (a lista acima veio completa)
  const listedIds = new Set(listed.map(c => Number(c.id)))
  const gone = [...existing.keys()].filter(k => !listedIds.has(k))
  if (gone.length) {
    const { error } = await sb.from('payables').delete().in('bling_id', gone)
    if (!error) stats.removidas = gone.length
  }

  if (stats.novas || stats.removidas || stats.erros) {
    await logSync(sb, {
      level: stats.erros ? 'warn' : 'info', entity: 'financeiro', action: 'contas_pagar',
      message: `Contas a pagar: ${stats.novas} nova(s), ${stats.atualizadas} atualizada(s), ${stats.removidas} removida(s), ${stats.erros} erro(s)`,
    })
  }
  return stats
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)
  const sb = adminClient()
  if (!(await authorizeInternal(sb, req))) return json({ error: 'Não autorizado.' }, 401)
  const body = await req.json().catch(() => ({}))
  try {
    return json({ ok: true, ...(await run(sb, { full: !!body.full })) })
  } catch (e) {
    const err = e instanceof BlingError ? e : new BlingError(500, String(e))
    await logSync(sb, { level: 'error', entity: 'financeiro', action: 'contas_pagar', message: err.message, http_status: err.status })
    return json({ error: err.message }, err.status >= 400 && err.status < 600 ? err.status : 500)
  }
})
