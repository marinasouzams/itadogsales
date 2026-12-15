import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw, Search, Receipt, X } from 'lucide-react'
import AdminLayout from '@/layouts/AdminLayout'
import { LoadingSpinner, EmptyState } from '@/components/shared/LoadingState'
import { getPayables, syncPayablesNow, type Payable, type PayableGroup } from '@/services/db'
import { formatCurrency, formatRelative, cn } from '@/utils'

/**
 * Contas a Pagar — só leitura.
 * - De 11/2026 em diante: cópia do Bling (fonte oficial; contas são lançadas e baixadas lá).
 * - Antes disso: histórico da planilha FINANCEIRO, só para consulta.
 */

const BLING_START = '2026-11'
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']

type Scope = 'Tudo' | 'Itadog' | 'Família' | 'Planeta Society'
const SCOPES: Record<Scope, (g: PayableGroup) => boolean> = {
  'Tudo': () => true,
  'Itadog': g => g === 'itadog',
  'Família': g => g === 'familia',
  'Planeta Society': g => g === 'planeta',
}

function localDay(offset = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const monthName = (m: string) => `${MESES[+m.slice(5) - 1]} ${m.slice(0, 4)}`
const shiftMonth = (m: string, k: number) => {
  const d = new Date(+m.slice(0, 4), +m.slice(5) - 1 + k, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const total = (l: Payable[]) => l.reduce((s, x) => s + x.amount, 0)
const open = (l: Payable[]) => l.reduce((s, x) => s + x.balance, 0)
const contas = (n: number) => (n === 1 ? '1 conta' : `${n} contas`)
const isOpen = (x: Payable) => x.source === 'bling' && x.situacao !== 2 && x.balance > 0

type Tag = { cls: string; label: string }
function tagOf(x: Payable, today: string): Tag {
  if (x.source === 'historico') return { cls: 'bg-slate-100 text-slate-500', label: 'Histórico' }
  if (!isOpen(x)) return { cls: 'bg-green-100 text-green-800', label: 'Paga' }
  const parcial = x.situacao === 3 ? ' · parcial' : ''
  if (x.date < today) return { cls: 'bg-red-100 text-red-700', label: `Atrasada${parcial}` }
  if (x.date === today) return { cls: 'bg-amber-100 text-amber-800', label: `Vence hoje${parcial}` }
  return { cls: 'bg-[#eaf0f8] text-[#1a4e9a]', label: `A vencer${parcial}` }
}

function groupBy(l: Payable[], f: (x: Payable) => string): [string, number, number][] {
  const m = new Map<string, Payable[]>()
  for (const x of l) { const k = f(x); m.set(k, [...(m.get(k) ?? []), x]) }
  return [...m.entries()].map(([k, a]) => [k, total(a), a.length] as [string, number, number]).sort((a, b) => b[1] - a[1])
}

export default function AdminContasPagar() {
  const today = localDay()
  const thisMonth = today.slice(0, 7)
  const [rows, setRows] = useState<Payable[]>([])
  const [lastSync, setLastSync] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)

  const [month, setMonth] = useState(thisMonth)
  const [scope, setScope] = useState<Scope>('Tudo')
  const [cat, setCat] = useState<string | null>(null)
  const [supplier, setSupplier] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [showPaid, setShowPaid] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await getPayables()
      setRows(r.rows); setLastSync(r.lastSync); setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível carregar as contas a pagar.')
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const handleSync = async () => {
    setSyncing(true); setSyncMsg(null)
    try {
      const r = await syncPayablesNow()
      await load()
      const parts = [r.novas && `${r.novas} nova(s)`, r.removidas && `${r.removidas} removida(s)`, r.pendentes && `${r.pendentes} ainda na fila`].filter(Boolean)
      setSyncMsg(parts.length ? `Atualizado: ${parts.join(', ')}` : 'Tudo em dia com o Bling')
    } catch (e) {
      setSyncMsg(e instanceof Error ? e.message : 'Falha ao atualizar')
    } finally { setSyncing(false) }
  }

  const base = useMemo(() => rows.filter(x => SCOPES[scope](x.group)), [rows, scope])

  const months = useMemo(() => {
    if (!rows.length) return [thisMonth]
    const all = rows.map(x => x.date.slice(0, 7)).sort()
    const last = all[all.length - 1] > thisMonth ? all[all.length - 1] : thisMonth
    const out: string[] = []
    for (let m = all[0]; m <= last; m = shiftMonth(m, 1)) out.push(m)
    return out
  }, [rows, thisMonth])

  const pick = (m: string) => { setMonth(m); setCat(null); setSupplier(null); setShowPaid(false) }
  const monthRows = useMemo(() => base.filter(x => x.date.startsWith(month)), [base, month])
  const isHistory = month < BLING_START

  // KPIs (sempre de hoje, no escopo escolhido)
  const openRows = base.filter(isOpen)
  const late = openRows.filter(x => x.date < today)
  const dueToday = openRows.filter(x => x.date === today)
  const week = openRows.filter(x => x.date > today && x.date <= localDay(7))
  const monthTotal = total(monthRows)
  const monthOpen = open(monthRows)

  // Gráfico: 14 meses em volta do mês escolhido
  const idx = months.indexOf(month)
  const end = Math.min(months.length, Math.max(14, idx + 4))
  const chartMonths = months.slice(Math.max(0, end - 14), end)
  const chartTotals = chartMonths.map(m => total(base.filter(x => x.date.startsWith(m))))
  const chartMax = Math.max(1, ...chartTotals)
  const [tip, setTip] = useState<number | null>(null)
  const chartRef = useRef<HTMLDivElement>(null)

  const cats = groupBy(monthRows, x => x.category)
  const suppliers = groupBy(monthRows, x => x.supplier).slice(0, 8)

  const term = q.trim().toLowerCase()
  const filtered = monthRows.filter(x =>
    (!cat || x.category === cat) && (!supplier || x.supplier === supplier) &&
    (!term || `${x.supplier} ${x.notes ?? ''} ${x.category}`.toLowerCase().includes(term)))
  const paidBefore = month === thisMonth ? filtered.filter(x => x.date < today && !isOpen(x)) : []
  const visible = paidBefore.length && !showPaid ? filtered.filter(x => !(x.date < today && !isOpen(x))) : filtered
  const days = new Map<string, Payable[]>()
  for (const x of [...visible].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount))) {
    days.set(x.date, [...(days.get(x.date) ?? []), x])
  }

  if (loading) return <AdminLayout title="Contas a Pagar"><div className="p-6"><LoadingSpinner /></div></AdminLayout>

  return (
    <AdminLayout title="Contas a Pagar">
      <div className="p-4 sm:p-6 space-y-4 max-w-7xl mx-auto">

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-500">
            Lidas do Bling, onde as contas são lançadas e pagas{lastSync ? ` · atualizado ${formatRelative(lastSync)}` : ''}.
          </p>
          <div className="flex items-center gap-2">
            {syncMsg && <span className="text-xs text-slate-500">{syncMsg}</span>}
            <button onClick={handleSync} disabled={syncing} className="btn-secondary !py-2 !px-4">
              <RefreshCw className={cn('w-4 h-4', syncing && 'animate-spin')} /> Atualizar do Bling
            </button>
          </div>
        </div>

        {error && <div className="card text-sm text-red-700 bg-red-50">{error}</div>}

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Kpi label="Atrasadas" value={open(late)} sub={late.length ? contas(late.length) : 'Nenhuma'} tone={late.length ? 'red' : undefined} />
          <Kpi label="Vence hoje" value={open(dueToday)} sub={dueToday.length ? contas(dueToday.length) : 'Nenhuma'} tone={dueToday.length ? 'amber' : undefined} />
          <Kpi label="Próximos 7 dias" value={open(week)} sub={week.length ? contas(week.length) : 'Nenhuma'} />
          <div className="card !p-4">
            <p className="text-xs text-slate-500">{isHistory ? `Total em ${MESES[+month.slice(5) - 1].toLowerCase()}` : `Falta pagar em ${MESES[+month.slice(5) - 1].toLowerCase()}`}</p>
            <p className="text-xl font-bold tabular-nums mt-0.5">{formatCurrency(isHistory ? monthTotal : monthOpen)}</p>
            {isHistory ? <p className="text-xs text-slate-500 mt-1">histórico da planilha</p> : (
              <>
                <div className="h-1.5 rounded-full bg-[#eaf0f8] my-1.5 overflow-hidden">
                  <div className="h-full rounded-full bg-[#1a4e9a]" style={{ width: `${monthTotal ? ((monthTotal - monthOpen) / monthTotal) * 100 : 0}%` }} />
                </div>
                <p className="text-xs text-slate-500">de {formatCurrency(monthTotal)}</p>
              </>
            )}
          </div>
        </div>

        {/* Filtros */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center bg-white border border-slate-200 rounded-xl flex-1 sm:flex-none">
            <button onClick={() => pick(months[idx - 1])} disabled={idx <= 0} className="w-10 h-10 grid place-items-center text-slate-500 disabled:opacity-30" aria-label="Mês anterior"><ChevronLeft className="w-5 h-5" /></button>
            <b className="flex-1 sm:min-w-[150px] text-center text-sm">{monthName(month)}</b>
            <button onClick={() => pick(months[idx + 1])} disabled={idx >= months.length - 1} className="w-10 h-10 grid place-items-center text-slate-500 disabled:opacity-30" aria-label="Próximo mês"><ChevronRight className="w-5 h-5" /></button>
          </div>
          <div className="flex bg-slate-200/60 rounded-xl p-[3px] w-full sm:w-auto overflow-x-auto">
            {(Object.keys(SCOPES) as Scope[]).map(s => (
              <button key={s} onClick={() => { setScope(s); setCat(null); setSupplier(null) }}
                className={cn('flex-1 sm:flex-none px-3 py-2 rounded-[9px] text-sm whitespace-nowrap',
                  scope === s ? 'bg-white text-[#082956] font-bold shadow-sm' : 'text-slate-600 font-medium')}>
                {s}
              </button>
            ))}
          </div>
          <label className="relative flex-1 min-w-[190px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar fornecedor" className="input !pl-9 !h-10 w-full" />
          </label>
        </div>

        {isHistory && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-sm px-3.5 py-2.5">
            Meses antes de novembro de 2026 vêm da planilha FINANCEIRO, só para consulta. Não estão no Bling e não têm registro de pagamento.
          </div>
        )}

        {/* Gráfico */}
        <section className="card">
          <div className="flex flex-wrap justify-between gap-2 mb-3">
            <div>
              <h2 className="text-[15px] font-semibold">Total por mês</h2>
              <p className="text-xs text-slate-500">Clique num mês para abrir as contas</p>
            </div>
            <div className="flex gap-3.5 text-xs text-slate-500">
              <span><i className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#1a4e9a] mr-1.5 align-[-1px]" />Até este mês</span>
              <span><i className="inline-block w-2.5 h-2.5 rounded-[3px] bg-[#96b8e2] mr-1.5 align-[-1px]" />Meses futuros, ainda incompletos</span>
            </div>
          </div>
          <div className="relative" ref={chartRef}>
            <div className="flex items-end gap-0.5 sm:gap-1.5 h-[190px] border-b border-slate-300">
              {chartMonths.map((m, k) => (
                <button key={m} onClick={() => pick(m)}
                  onMouseEnter={() => setTip(k)} onMouseLeave={() => setTip(null)} onFocus={() => setTip(k)} onBlur={() => setTip(null)}
                  aria-label={`${monthName(m)}: ${formatCurrency(chartTotals[k])}`}
                  className={cn('flex-1 min-w-0 h-full flex flex-col justify-end items-center rounded-t-lg hover:bg-slate-100', m === month && '!bg-[#eaf0f8]')}>
                  <em className="hidden sm:block not-italic text-[11px] text-slate-600 tabular-nums mb-0.5">
                    {(chartTotals[k] / 1000).toLocaleString('pt-BR', { maximumFractionDigits: chartMax > 20000 ? 0 : 1 })}k
                  </em>
                  <i className={cn('w-[min(26px,78%)] rounded-t', m > thisMonth ? 'bg-[#96b8e2]' : 'bg-[#1a4e9a]')}
                    style={{ height: `${(chartTotals[k] / chartMax) * 86}%`, minHeight: chartTotals[k] ? 2 : 0 }} />
                </button>
              ))}
            </div>
            <div className="flex gap-0.5 sm:gap-1.5 mt-1">
              {chartMonths.map(m => (
                <span key={m} className={cn('flex-1 min-w-0 text-center text-[11px]', m === month ? 'text-[#082956] font-bold' : 'text-slate-500')}>
                  {MESES[+m.slice(5) - 1].slice(0, 3).toLowerCase()}<span className="hidden sm:inline">/{m.slice(2, 4)}</span>
                </span>
              ))}
            </div>
            {tip !== null && (() => {
              const w = chartRef.current?.clientWidth ?? 600
              const left = Math.min(w - 85, Math.max(85, ((tip + 0.5) / chartMonths.length) * w))
              return (
                <div className="absolute pointer-events-none bg-white border border-slate-200 rounded-lg shadow-lg px-3 py-1.5 text-xs whitespace-nowrap -translate-x-1/2 -translate-y-full z-10"
                  style={{ left, top: 190 - (chartTotals[tip] / chartMax) * 163 - 20 }}>
                  <b>{formatCurrency(chartTotals[tip])}</b><br />
                  {monthName(chartMonths[tip])} · {contas(base.filter(x => x.date.startsWith(chartMonths[tip])).length)}
                </div>
              )
            })()}
          </div>
        </section>

        <div className="grid lg:grid-cols-[1.55fr_1fr] gap-4 items-start">
          {/* Lista */}
          <section className="card min-w-0">
            <div className="flex flex-wrap justify-between gap-2 mb-1">
              <div>
                <h2 className="text-[15px] font-semibold">Contas de {MESES[+month.slice(5) - 1].toLowerCase()} de {month.slice(0, 4)}</h2>
                <p className="text-xs text-slate-500">{contas(filtered.length)} · {formatCurrency(total(filtered))}</p>
              </div>
              {(cat || supplier) && (
                <button onClick={() => { setCat(null); setSupplier(null) }}
                  className="self-start border border-[#96b8e2] bg-[#eaf0f8] text-[#082956] rounded-full px-3 py-1 text-xs font-semibold inline-flex items-center gap-1">
                  {cat ?? supplier} <X className="w-3 h-3" />
                </button>
              )}
            </div>
            {paidBefore.length > 0 && (
              <button onClick={() => setShowPaid(!showPaid)} className="text-[#1a4e9a] font-semibold text-sm py-2">
                {showPaid ? 'Ocultar' : 'Mostrar'} {contas(paidBefore.length).replace('conta', 'paga').replace('contas', 'pagas')} antes de hoje ({formatCurrency(total(paidBefore))})
              </button>
            )}
            {days.size === 0 ? (
              rows.length ? <p className="text-center text-slate-500 py-7 text-sm">Nenhuma conta encontrada com esses filtros.</p>
                : <EmptyState label="Nenhuma conta a pagar lida do Bling ainda" icon={Receipt} />
            ) : [...days.entries()].map(([d, list]) => (
              <div key={d}>
                <div className={cn('flex justify-between rounded-lg px-2.5 py-1.5 mt-2.5 text-xs font-semibold',
                  d === today ? 'bg-amber-100 text-amber-900' : 'bg-slate-50 text-slate-600')}>
                  <span>{d === today ? 'Hoje, ' : ''}{d.slice(8)}/{d.slice(5, 7)} · {DIAS[new Date(`${d}T12:00`).getDay()]}</span>
                  <span className="tabular-nums">{formatCurrency(total(list))}</span>
                </div>
                {list.map(x => {
                  const t = tagOf(x, today)
                  const sub = [x.category, x.costType ?? x.notes?.replace(/\s*\(planilha FINANCEIRO\)$/i, '')].filter(Boolean).join(' · ')
                  return (
                    <div key={x.key} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_112px] gap-x-3 gap-y-1 items-center px-2.5 py-2 border-b border-slate-100">
                      <div className="min-w-0 col-start-1 row-start-1">
                        <b className="font-semibold text-sm">{x.supplier}</b>
                        <small className="block text-xs text-slate-500 truncate" title={sub}>{sub}</small>
                      </div>
                      <span className={cn('text-[11.5px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap col-start-1 row-start-2 sm:col-start-2 sm:row-start-1 justify-self-start sm:justify-self-auto', t.cls)}>{t.label}</span>
                      <span className="text-right font-bold tabular-nums text-sm col-start-2 row-start-1 sm:col-start-3">
                        {formatCurrency(x.amount)}
                        {x.situacao === 3 && <small className="block text-[11px] font-normal text-slate-500">falta {formatCurrency(x.balance)}</small>}
                      </span>
                    </div>
                  )
                })}
              </div>
            ))}
          </section>

          {/* Laterais */}
          <div className="grid gap-4 min-w-0">
            <section className="card">
              <h2 className="text-[15px] font-semibold">Por categoria</h2>
              <p className="text-xs text-slate-500 mb-2">Clique para filtrar a lista</p>
              <Bars items={cats} selected={cat} onPick={k => { setCat(cat === k ? null : k); setSupplier(null) }} />
            </section>
            <section className="card">
              <h2 className="text-[15px] font-semibold mb-2">Maiores fornecedores do mês</h2>
              <Bars items={suppliers} selected={supplier} onPick={k => { setSupplier(supplier === k ? null : k); setCat(null) }} />
            </section>
          </div>
        </div>
      </div>
    </AdminLayout>
  )
}

function Kpi({ label, value, sub, tone }: { label: string; value: number; sub: string; tone?: 'red' | 'amber' }) {
  return (
    <div className="card !p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={cn('text-xl font-bold tabular-nums mt-0.5', tone === 'red' ? 'text-red-700' : tone === 'amber' ? 'text-amber-700' : 'text-slate-900')}>
        {formatCurrency(value)}
      </p>
      <p className="text-xs text-slate-500 mt-1">{sub}</p>
    </div>
  )
}

function Bars({ items, selected, onPick }: { items: [string, number, number][]; selected: string | null; onPick: (k: string) => void }) {
  if (!items.length) return <p className="text-center text-slate-500 py-6 text-sm">Nada neste mês.</p>
  const max = items[0][1] || 1
  return (
    <div>
      {items.map(([k, v, n]) => (
        <button key={k} onClick={() => onPick(k)} title={contas(n)} aria-pressed={selected === k}
          className={cn('block w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50', selected === k && '!bg-[#eaf0f8]')}>
          <div className="flex justify-between gap-2.5 text-[13px]">
            <span className="min-w-0 truncate">{k}</span>
            <b className="tabular-nums whitespace-nowrap">{formatCurrency(v)}</b>
          </div>
          <i className="block h-2 bg-[#1a4e9a] rounded-r mt-1 min-w-[2px]" style={{ width: `${(v / max) * 100}%` }} />
        </button>
      ))}
    </div>
  )
}
