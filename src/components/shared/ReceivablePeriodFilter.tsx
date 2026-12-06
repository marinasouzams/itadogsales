/**
 * Filtro de período das contas a receber: por data de vencimento ou por data de recebimento,
 * com atalhos de mês (este mês, mês passado, meses com movimento) e datas livres.
 */
import { useMemo } from 'react'
import { CalendarDays } from 'lucide-react'
import { cn, formatCurrency } from '@/utils'
import type { FinancialReceivable } from '@/types'

export type ReceivableDateField = 'vencimento' | 'recebimento'

const pad = (n: number) => String(n).padStart(2, '0')

/** Primeiro e último dia do mês 'YYYY-MM'. */
export function monthRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split('-').map(Number)
  return { from: `${ym}-01`, to: `${ym}-${pad(new Date(y, m, 0).getDate())}` }
}

function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const s = new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** A parcela entra no filtro? Por recebimento, só conta o que teve algum valor recebido. */
export function matchReceivablePeriod(r: FinancialReceivable, field: ReceivableDateField, from: string, to: string): boolean {
  if (field === 'recebimento') {
    if (!(r.paidAmount > 0) || !r.paymentDate) return false
    const d = r.paymentDate.slice(0, 10)
    return (!from || d >= from) && (!to || d <= to)
  }
  return (!from || r.dueDate >= from) && (!to || r.dueDate <= to)
}

export function periodSummary(list: FinancialReceivable[]) {
  const active = list.filter(r => r.status !== 'cancelado')
  return {
    count: active.length,
    valor: active.reduce((s, r) => s + r.amount, 0),
    recebido: active.reduce((s, r) => s + r.paidAmount, 0),
    abatido: active.reduce((s, r) => s + (r.writeOffAmount || 0), 0),
    aberto: active.filter(r => r.status !== 'pago').reduce((s, r) => s + r.remainingAmount, 0),
  }
}

const fmtDay = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`

export function periodText(from: string, to: string): string {
  if (from && to) {
    const ym = from.slice(0, 7)
    const r = monthRange(ym)
    if (from === r.from && to === r.to) return `em ${monthLabel(ym).toLowerCase()}`
    return `de ${fmtDay(from)} a ${fmtDay(to)}`
  }
  if (from) return `a partir de ${fmtDay(from)}`
  if (to) return `até ${fmtDay(to)}`
  return 'em todo o período'
}

export function ReceivablePeriodFilter({ receivables, field, onField, from, to, onRange, compact }: {
  receivables: FinancialReceivable[]
  field: ReceivableDateField
  onField: (f: ReceivableDateField) => void
  from: string
  to: string
  onRange: (from: string, to: string) => void
  /** Estilo dos campos do Relatórios (classe .input) */
  compact?: boolean
}) {
  // Meses com movimento na data escolhida + mês atual e anterior, do mais recente ao mais antigo
  const months = useMemo(() => {
    const now = new Date()
    const set = new Set<string>([
      `${now.getFullYear()}-${pad(now.getMonth() + 1)}`,
      `${new Date(now.getFullYear(), now.getMonth() - 1, 1).getFullYear()}-${pad(new Date(now.getFullYear(), now.getMonth() - 1, 1).getMonth() + 1)}`,
    ])
    for (const r of receivables) {
      const d = field === 'recebimento' ? (r.paidAmount > 0 ? r.paymentDate : undefined) : r.dueDate
      if (d) set.add(d.slice(0, 7))
    }
    return [...set].sort().reverse()
  }, [receivables, field])

  const selectedMonth = useMemo(() => {
    if (!from && !to) return ''
    const ym = from.slice(0, 7)
    const r = ym ? monthRange(ym) : null
    return r && from === r.from && to === r.to ? ym : 'custom'
  }, [from, to])

  const box = compact
    ? 'input text-sm'
    : 'px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white'

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-sm">
        {(['vencimento', 'recebimento'] as const).map(f => (
          <button
            key={f}
            type="button"
            onClick={() => onField(f)}
            className={cn('px-3 py-1.5 rounded-lg font-medium transition-colors',
              field === f ? 'bg-white text-primary-700 shadow-sm' : 'text-slate-500 hover:text-slate-700')}
          >
            {f === 'vencimento' ? 'Por vencimento' : 'Por recebimento'}
          </button>
        ))}
      </div>

      <div className="relative">
        <CalendarDays className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
        <select
          value={selectedMonth}
          onChange={e => {
            const v = e.target.value
            if (!v) onRange('', '')
            else if (v !== 'custom') { const r = monthRange(v); onRange(r.from, r.to) }
          }}
          className={cn(box, 'pl-8')}
        >
          <option value="">Todos os meses</option>
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          {selectedMonth === 'custom' && <option value="custom">Período personalizado</option>}
        </select>
      </div>

      <div className="flex items-center gap-1.5">
        <input type="date" value={from} onChange={e => onRange(e.target.value, to)} className={box} title="De" />
        <span className="text-xs text-slate-400">até</span>
        <input type="date" value={to} onChange={e => onRange(from, e.target.value)} className={box} title="Até" />
      </div>
    </div>
  )
}

/** Faixa com o total do período filtrado. */
export function ReceivablePeriodSummary({ list, field, from, to }: {
  list: FinancialReceivable[]
  field: ReceivableDateField
  from: string
  to: string
}) {
  const s = periodSummary(list)
  const quando = periodText(from, to)
  if (field === 'recebimento') {
    return (
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm">
        <p className="text-green-800">
          Recebido {quando}: <strong className="text-base">{formatCurrency(s.recebido)}</strong>
        </p>
        <p className="text-green-700/80">{s.count} {s.count === 1 ? 'parcela' : 'parcelas'}</p>
        {s.abatido > 0 && <p className="text-amber-700">Abatido nessas baixas: {formatCurrency(s.abatido)}</p>}
      </div>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
      <p className="text-slate-700">
        Vencimentos {quando}: <strong className="text-base text-slate-900">{formatCurrency(s.valor)}</strong>
        <span className="text-slate-500"> · {s.count} {s.count === 1 ? 'parcela' : 'parcelas'}</span>
      </p>
      <p className="text-green-700">Já recebido: <strong>{formatCurrency(s.recebido)}</strong></p>
      <p className="text-slate-700">Em aberto: <strong>{formatCurrency(s.aberto)}</strong></p>
    </div>
  )
}
