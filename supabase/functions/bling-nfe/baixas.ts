/**
 * Baixas: Itadog → Bling.
 *
 * Parcela baixada no Itadog (pago / parcial) cuja conta a receber ligada no Bling continua em aberto
 * → registra o recebimento no Bling (POST /contas/receber/{id}/baixar), com a data e a forma usadas no Itadog.
 *
 * - Lê a conta no Bling antes de baixar: se já estiver recebida, só atualiza a situação no Itadog (nunca baixa duas vezes).
 * - Valor: o que falta no Bling menos o que ainda falta no Itadog. Juros (pago a mais) e abatimento (baixa com
 *   desconto no Itadog) vão nos campos próprios do Bling.
 * - Erro numa parcela não trava as outras; a mesma parcela só é tentada de novo depois de 6 h.
 */
import { blingFetch, BlingError, logSync } from '../_shared/bling.ts'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

type SB = SupabaseClient
// deno-lint-ignore no-explicit-any
type Json = Record<string, any>

const CONTA_SITUACAO: Record<number, string> = {
  1: 'Em aberto', 2: 'Recebido', 3: 'Parcialmente recebido', 4: 'Devolvido', 5: 'Cancelado', 6: 'Devolvido parcial', 7: 'Confirmado',
}
const MAX_POR_EXECUCAO = 30
const RETRY_MS = 6 * 3600 * 1000
const TOL = 0.05

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const brl = (n: number) => n.toFixed(2).replace('.', ',')

export async function pushPayments(sb: SB, opts: { onlyIds?: string[]; retryNow?: boolean } = {}) {
  const stats = { baixas_bling: 0, ja_recebidas: 0, erros_baixa: 0 }

  let q = sb.from('financial_receivables')
    .select('id, order_number, installment_number, amount, paid_amount, remaining_amount, status, payment_method, payment_date, has_write_off, bling_conta_id, bling_situacao')
    .in('status', ['pago', 'parcial'])
    .not('bling_conta_id', 'is', null)
    .not('bling_situacao', 'in', '("Recebido","Confirmado","Cancelado","Devolvido")')
  if (opts.onlyIds?.length) q = q.in('id', opts.onlyIds)
  const { data: recs } = await q.order('payment_date').limit(MAX_POR_EXECUCAO * 2)
  if (!recs?.length) return stats

  // Parcelas que deram erro há pouco ficam de fora até a próxima janela
  const { data: recentErrors } = await sb.from('bling_sync_log').select('local_id')
    .eq('entity', 'financeiro').eq('action', 'baixa_bling').eq('level', 'error')
    .gte('created_at', new Date(Date.now() - RETRY_MS).toISOString())
    .in('local_id', recs.map(r => r.id))
  const skip = new Set(opts.retryNow ? [] : (recentErrors ?? []).map(e => e.local_id))

  const { data: settings } = await sb.from('bling_settings').select('payment_methods').limit(1).maybeSingle()
  const paymentMap = (settings?.payment_methods ?? {}) as Record<string, number>

  let feitos = 0
  for (const rec of recs) {
    if (feitos >= MAX_POR_EXECUCAO) break
    if (skip.has(rec.id)) continue
    feitos++
    const ref = `pedido ${rec.order_number}, parcela ${rec.installment_number}`
    try {
      const { data: conta } = await blingFetch<{ data: Json }>(sb, `/contas/receber/${rec.bling_conta_id}`)
      const situacao = Number(conta?.situacao)
      const valor = round2(Number(conta?.valor ?? 0))
      const saldo = round2(Number(conta?.saldo ?? valor))

      // Já recebida (ou encerrada) no Bling: só acerta a situação aqui
      if (situacao !== 1 && situacao !== 3) {
        stats.ja_recebidas++
        await sb.from('financial_receivables').update({
          bling_situacao: CONTA_SITUACAO[situacao] ?? String(situacao), bling_synced_at: new Date().toISOString(),
        }).eq('id', rec.id)
        continue
      }

      const jaNoBling = round2(valor - saldo)
      const pagoItadog = round2(Number(rec.paid_amount ?? 0))
      const dinheiroAgora = round2(pagoItadog - jaNoBling)
      const body: Json = {
        data: String(rec.payment_date ?? new Date().toISOString()).slice(0, 10),
        usarDataVencimento: false,
        portador: { id: Number(conta?.portador?.id) },
        categoria: { id: Number(conta?.categoria?.id) },
      }
      if (!body.portador.id || !body.categoria.id) {
        throw new BlingError(422, 'Conta sem conta financeira (portador) ou categoria no Bling. Preencha no Bling e a baixa sai na próxima rodada.')
      }

      if (rec.status === 'pago') {
        if (dinheiroAgora > saldo + TOL) {
          // Pago a mais (juros / multa). No Bling, valorRecebido é o total que entrou (saldo + juros)
          body.juros = round2(dinheiroAgora - saldo)
          body.valorRecebido = round2(saldo + body.juros)
        } else if (dinheiroAgora < saldo - TOL && rec.has_write_off) {
          // Baixa com abatimento no Itadog: recebe o que entrou e dá desconto no resto
          body.valorRecebido = Math.max(dinheiroAgora, 0)
          body.desconto = round2(saldo - Math.max(dinheiroAgora, 0))
        } else if (dinheiroAgora < saldo - TOL) {
          throw new BlingError(422, `Valor pago no Itadog (R$ ${brl(pagoItadog)}) menor que o saldo no Bling (R$ ${brl(saldo + jaNoBling)}). Confira a parcela.`)
        } else {
          body.valorRecebido = saldo // diferença de centavos do arredondamento
        }
      } else {
        // Parcial: leva só a diferença ainda não registrada no Bling
        const receber = round2(saldo - Number(rec.remaining_amount ?? 0))
        if (receber <= TOL) continue
        body.valorRecebido = receber
      }

      const forma = rec.payment_method ? String(rec.payment_method) : null
      const formaBling = Number(conta?.formaPagamento?.id ?? 0)
      const outraForma = forma && paymentMap[forma] && paymentMap[forma] !== formaBling
      body.historico = [
        `Baixa feita no Itadog Sales (${ref})`,
        forma ? `recebido via ${forma}${outraForma ? ' (diferente da forma da conta)' : ''}` : null,
      ].filter(Boolean).join(' · ')

      await blingFetch(sb, `/contas/receber/${rec.bling_conta_id}/baixar`, { method: 'POST', body: JSON.stringify(body) })

      // Confere o resultado no Bling
      const { data: depois } = await blingFetch<{ data: Json }>(sb, `/contas/receber/${rec.bling_conta_id}`)
      const sitDepois = Number(depois?.situacao)
      await sb.from('financial_receivables').update({
        bling_situacao: CONTA_SITUACAO[sitDepois] ?? String(sitDepois), bling_synced_at: new Date().toISOString(),
      }).eq('id', rec.id)
      stats.baixas_bling++
      const total = round2(Number(body.valorRecebido ?? 0))
      await logSync(sb, {
        level: rec.status === 'pago' && sitDepois !== 2 && sitDepois !== 7 ? 'warn' : 'info',
        entity: 'financeiro', action: 'baixa_bling',
        message: `Baixa no Bling: ${ref} · R$ ${brl(total)} em ${body.data.split('-').reverse().join('/')}` +
          (body.juros ? ` (juros R$ ${brl(body.juros)})` : '') + (body.desconto ? ` (abatimento R$ ${brl(body.desconto)})` : '') +
          ` → ${CONTA_SITUACAO[sitDepois] ?? sitDepois}`,
        local_id: rec.id, bling_id: String(rec.bling_conta_id), details: body,
      })
    } catch (e) {
      stats.erros_baixa++
      const err = e instanceof BlingError ? e : new BlingError(500, String(e))
      await logSync(sb, {
        level: 'error', entity: 'financeiro', action: 'baixa_bling',
        message: `Baixa no Bling (${ref}): ${err.message}`, http_status: err.status,
        local_id: rec.id, bling_id: String(rec.bling_conta_id), details: err.details,
      })
    }
  }
  return stats
}
