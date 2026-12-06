/**
 * Recebido por mês — quanto entrou em cada mês (data do recebimento), com gráfico e tabela.
 * Clicar num mês aplica o filtro "Por recebimento" daquele mês na lista abaixo.
 */
import { useMemo } from 'react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts'
import { FileSpreadsheet, TrendingUp } from 'lucide-react'
import { cn, formatCurrency } from '@/utils'
import type { FinancialReceivable } from '@/types'

const GREEN = '#16a34a'
const GREEN_SOFT = '#86efac'
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const MESES_LONGOS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

export interface MonthRow { ym: string; label: string; longLabel: string; recebido: number; parcelas: number; abatido: number; current: boolean }

export function receivedByMonth(list: FinancialReceivable[], maxMonths = 12): MonthRow[] {
  const now = new Date()
  const curYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const map = new Map<string, MonthRow>()
  for (const r of list) {
    if (r.status === 'cancelado' || !(r.paidAmount > 0) || !r.paymentDate) continue
    const ym = r.paymentDate.slice(0, 7)
    const [y, m] = ym.split('-').map(Number)
    const row = map.get(ym) ?? {
      ym, label: `${MESES[m - 1]}/${String(y).slice(2)}`, longLabel: `${MESES_LONGOS[m - 1]} de ${y}`,
      recebido: 0, parcelas: 0, abatido: 0, current: ym === curYm,
    }
    row.recebido += r.paidAmount
    row.parcelas += 1
    row.abatido += r.writeOffAmount || 0
    map.set(ym, row)
  }
  return [...map.values()].sort((a, b) => a.ym.localeCompare(b.ym)).slice(-maxMonths)
}

function MonthTooltip({ active, payload }: { active?: boolean; payload?: { payload: MonthRow }[] }) {
  if (!active || !payload?.length) return null
  const r = payload[0].payload
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-lg px-3 py-2 text-sm">
      <p className="font-semibold text-slate-700">{r.longLabel}{r.current ? ' (até hoje)' : ''}</p>
      <p className="text-slate-900 font-bold">{formatCurrency(r.recebido)}</p>
      <p className="text-xs text-slate-500">{r.parcelas} {r.parcelas === 1 ? 'parcela' : 'parcelas'} · clique para ver</p>
    </div>
  )
}

export function ReceivedByMonth({ list, selected, onPick, onExcel }: {
  list: FinancialReceivable[]
  /** Mês 'YYYY-MM' filtrado na lista (destaca a linha) */
  selected?: string
  onPick: (ym: string) => void
  onExcel?: (rows: MonthRow[]) => void
}) {
  const rows = useMemo(() => receivedByMonth(list), [list])
  const total = rows.reduce((s, r) => s + r.recebido, 0)
  const parcelas = rows.reduce((s, r) => s + r.parcelas, 0)
  const fechados = rows.filter(r => !r.current && r.ym < new Date().toISOString().slice(0, 7))
  const media = fechados.length ? fechados.reduce((s, r) => s + r.recebido, 0) / fechados.length : 0
  const best = fechados.reduce<MonthRow | null>((b, r) => (!b || r.recebido > b.recebido ? r : b), null)

  if (!rows.length) return null

  return (
    <div className="card p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-900 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-green-600" /> Recebido por mês
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">Pela data em que o dinheiro entrou · clique num mês para ver as parcelas</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
          <p className="text-slate-500">Total: <strong className="text-slate-900">{formatCurrency(total)}</strong></p>
          {media > 0 && <p className="text-slate-500">Média (meses fechados): <strong className="text-slate-900">{formatCurrency(media)}</strong></p>}
          {best && <p className="text-slate-500">Melhor mês: <strong className="text-slate-900">{best.label}</strong></p>}
          {onExcel && (
            <button onClick={() => onExcel(rows)}
              className="flex items-center gap-1.5 text-xs font-semibold text-green-700 border border-green-200 bg-green-50 px-3 py-1.5 rounded-xl hover:bg-green-100 transition-colors">
              <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
            </button>
          )}
        </div>
      </div>

      <div className="h-[200px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="28%">
            <CartesianGrid stroke="#f1f5f9" strokeDasharray="4 4" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} width={40}
              tickFormatter={v => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
            <Tooltip content={<MonthTooltip />} cursor={{ fill: '#f1f5f9' }} />
            <Bar dataKey="recebido" radius={[4, 4, 0, 0]} maxBarSize={44} cursor="pointer"
              onClick={(d: unknown) => onPick((d as { payload?: MonthRow }).payload?.ym ?? (d as MonthRow).ym)}>
              {rows.map(r => (
                <Cell key={r.ym} fill={r.current ? GREEN_SOFT : GREEN} stroke={selected === r.ym ? '#14532d' : 'none'} strokeWidth={2} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide border-b border-slate-100">
              <th className="py-2 pr-3">Mês</th>
              <th className="py-2 px-3 text-right">Recebido</th>
              <th className="py-2 px-3 text-right">Parcelas</th>
              <th className="py-2 px-3 text-right">Abatido</th>
              <th className="py-2 pl-3 text-right">vs. mês anterior</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {[...rows].reverse().map((r, i, arr) => {
              const prev = arr[i + 1]
              const diff = prev && prev.recebido > 0 ? ((r.recebido - prev.recebido) / prev.recebido) * 100 : null
              return (
                <tr key={r.ym} onClick={() => onPick(r.ym)}
                  className={cn('cursor-pointer hover:bg-green-50/60 transition-colors', selected === r.ym && 'bg-green-50')}>
                  <td className="py-2 pr-3 font-medium text-slate-800">
                    {r.longLabel}{r.current && <span className="ml-1.5 text-[10px] font-semibold text-slate-400">até hoje</span>}
                  </td>
                  <td className="py-2 px-3 text-right font-bold text-slate-900">{formatCurrency(r.recebido)}</td>
                  <td className="py-2 px-3 text-right text-slate-600">{r.parcelas}</td>
                  <td className="py-2 px-3 text-right text-slate-500">{r.abatido > 0 ? formatCurrency(r.abatido) : '—'}</td>
                  <td className={cn('py-2 pl-3 text-right text-xs font-semibold',
                    r.current || diff === null ? 'text-slate-400' : diff >= 0 ? 'text-green-700' : 'text-red-600')}>
                    {r.current || diff === null ? '—' : `${diff >= 0 ? '▲' : '▼'} ${Math.abs(diff).toFixed(0)}%`}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-200 font-semibold">
              <td className="py-2 pr-3 text-slate-700">Total</td>
              <td className="py-2 px-3 text-right text-slate-900">{formatCurrency(total)}</td>
              <td className="py-2 px-3 text-right text-slate-700">{parcelas}</td>
              <td className="py-2 px-3 text-right text-slate-500">{formatCurrency(rows.reduce((s, r) => s + r.abatido, 0)) }</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}
