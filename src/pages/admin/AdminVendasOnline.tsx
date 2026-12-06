import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { RefreshCw, Search, ShoppingBag, Truck, Volume2, VolumeX, CheckCircle2 } from 'lucide-react'
import AdminLayout from '@/layouts/AdminLayout'
import { useOnlineOrders, useOnlineItems } from '@/hooks/useData'
import { useOnlineSales } from '@/contexts/OnlineSalesContext'
import { syncOnlineNow, onlineCounts, onlinePendingShipment, setOnlineShipped } from '@/services/db'
import { LoadingSpinner, EmptyState } from '@/components/shared/LoadingState'
import PushSetupCard from '@/components/shared/PushSetupCard'
import { periodRange, PERIOD_LABELS, type PeriodKey } from '@/services/reportExport'
import { formatCurrency, formatDate, formatRelative, cn } from '@/utils'
import type { OnlineOrder, OnlineOrderItem } from '@/types'

const TABS = ['Visão geral', 'Pedidos', 'Produtos'] as const
type Tab = typeof TABS[number]
type Period = 'today' | '7days' | PeriodKey

const PERIODS: [Period, string][] = [
  ['today', 'Hoje'], ['7days', '7 dias'], ['current', PERIOD_LABELS.current], ['prev', PERIOD_LABELS.prev],
  ['3months', PERIOD_LABELS['3months']], ['year', PERIOD_LABELS.year], ['all', PERIOD_LABELS.all], ['custom', PERIOD_LABELS.custom],
]

/** Data local (YYYY-MM-DD), deslocada em dias. */
export function localDay(offset = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function rangeOf(p: Period): { from: string; to: string } {
  if (p === 'today') return { from: localDay(), to: localDay() }
  if (p === '7days') return { from: localDay(-6), to: localDay() }
  return periodRange(p as PeriodKey)
}

/** Selo do prazo de despacho: atrasado, hoje, amanhã ou no prazo. */
export function DeadlineBadge({ o }: { o: Pick<OnlineOrder, 'shipBy' | 'shipBySource' | 'status' | 'shippedAt'> }) {
  if (o.status === 'cancelado') return <span className="badge bg-red-50 text-red-700">Cancelada</span>
  if (o.shippedAt) return <span className="badge bg-green-50 text-green-700">Enviado</span>
  if (!o.shipBy) return <span className="badge bg-slate-100 text-slate-500">Sem prazo</span>
  const today = localDay()
  const tomorrow = localDay(1)
  const [cls, label] =
    o.shipBy < today ? ['bg-red-100 text-red-700', `Atrasado · ${formatDate(o.shipBy).slice(0, 5)}`]
    : o.shipBy === today ? ['bg-orange-100 text-orange-700', 'Despachar hoje']
    : o.shipBy === tomorrow ? ['bg-amber-100 text-amber-800', 'Até amanhã']
    : ['bg-emerald-50 text-emerald-700', `Até ${formatDate(o.shipBy).slice(0, 5)}`]
  return (
    <span className={cn('badge whitespace-nowrap', cls)} title={o.shipBySource === 'estimado' ? 'Prazo estimado (próximo dia útil). Confira no Mercado Livre.' : 'Prazo informado pelo marketplace'}>
      {label}{o.shipBySource === 'estimado' && <span className="opacity-60 font-normal"> · est.</span>}
    </span>
  )
}

export default function AdminVendasOnline() {
  const navigate = useNavigate()
  const { version, unseen, markSeen, soundOn, setSoundOn, testSound } = useOnlineSales()
  const [tab, setTab] = useState<Tab>('Visão geral')
  const [period, setPeriod] = useState<Period>('current')
  const [dateFrom, setDateFrom] = useState(() => rangeOf('current').from)
  const [dateTo, setDateTo] = useState(() => rangeOf('current').to)
  const [channel, setChannel] = useState('todos')
  const [search, setSearch] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const [soundMsg, setSoundMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | null>(null)

  useEffect(() => {
    if (period !== 'custom') { const r = rangeOf(period); setDateFrom(r.from); setDateTo(r.to) }
  }, [period])

  const { data: orders = [], loading, refetch } = useOnlineOrders()
  const { data: items = [], refetch: refetchItems } = useOnlineItems()

  // Chegou ou mudou pedido: recarrega
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    refetch(); refetchItems()
  }, [version, refetch, refetchItems])

  // Ao abrir a aba, as vendas novas passam a "vistas" (continuam destacadas nesta visita)
  const [highlight] = useState(() => new Set(unseen.map(o => o.blingId)))
  useEffect(() => {
    unseen.forEach(o => highlight.add(o.blingId))
    if (unseen.length) { const t = setTimeout(() => markSeen(), 1500); return () => clearTimeout(t) }
  }, [unseen, markSeen, highlight])

  const channels = useMemo(() => [...new Set(orders.map(o => o.channel))].sort(), [orders])
  const byChannel = useMemo(() => orders.filter(o => channel === 'todos' || o.channel === channel), [orders, channel])
  const inPeriod = useMemo(
    () => byChannel.filter(o => (!dateFrom || o.saleDate >= dateFrom) && (!dateTo || o.saleDate <= dateTo)),
    [byChannel, dateFrom, dateTo],
  )
  const counting = useMemo(() => inPeriod.filter(onlineCounts), [inPeriod])
  const cancelled = inPeriod.length - counting.length

  const faturado = counting.reduce((s, o) => s + o.total, 0)
  const tarifas = counting.reduce((s, o) => s + o.commissionFee + o.shippingCost, 0)
  const liquido = counting.reduce((s, o) => s + o.netAmount, 0)
  const ticket = counting.length ? faturado / counting.length : 0

  const itemsByOrder = useMemo(() => {
    const m = new Map<number, OnlineOrderItem[]>()
    items.forEach(i => m.set(i.orderBlingId, [...(m.get(i.orderBlingId) ?? []), i]))
    return m
  }, [items])

  // A enviar: independe do período
  const toShip = useMemo(
    () => byChannel.filter(onlinePendingShipment).sort((a, b) => (a.shipBy ?? '9999').localeCompare(b.shipBy ?? '9999')),
    [byChannel],
  )
  const late = toShip.filter(o => o.shipBy && o.shipBy < localDay()).length

  // Vendas por dia (ou por mês, em períodos longos)
  const series = useMemo(() => {
    if (!counting.length) return []
    const from = dateFrom || counting.map(o => o.saleDate).sort()[0]
    const to = dateTo && dateTo < localDay() ? dateTo : localDay()
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1
    const monthly = days > 62
    const out = new Map<string, { label: string; total: number; count: number }>()
    if (!monthly) {
      for (let i = 0; i < days; i++) {
        const d = new Date(`${from}T12:00:00`); d.setDate(d.getDate() + i)
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        out.set(key, { label: key.slice(8, 10) + '/' + key.slice(5, 7), total: 0, count: 0 })
      }
    }
    counting.forEach(o => {
      const key = monthly ? o.saleDate.slice(0, 7) : o.saleDate
      const cur = out.get(key) ?? { label: monthly ? `${key.slice(5, 7)}/${key.slice(2, 4)}` : key, total: 0, count: 0 }
      cur.total += o.total; cur.count++
      out.set(key, cur)
    })
    return [...out.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v)
  }, [counting, dateFrom, dateTo])
  const seriesMax = Math.max(1, ...series.map(s => s.total))

  const countingIds = useMemo(() => new Set(counting.map(o => o.blingId)), [counting])
  const products = useMemo(() => {
    const map = new Map<string, { name: string; code?: string; qty: number; total: number }>()
    items.filter(i => countingIds.has(i.orderBlingId)).forEach(i => {
      const key = i.productBlingId ? String(i.productBlingId) : i.description
      const cur = map.get(key) ?? { name: i.description, code: i.code, qty: 0, total: 0 }
      cur.qty += i.quantity; cur.total += i.total
      map.set(key, cur)
    })
    return [...map.values()].sort((a, b) => b.qty - a.qty)
  }, [items, countingIds])

  const filteredOrders = useMemo(() => inPeriod.filter(o => {
    const q = search.trim().toLowerCase()
    return !q || (o.customerName ?? '').toLowerCase().includes(q) || (o.customerNickname ?? '').toLowerCase().includes(q)
      || o.number.includes(q) || (o.marketplaceOrder ?? '').includes(q) || (o.city ?? '').toLowerCase().includes(q)
  }), [inPeriod, search])

  const lastSync = orders.reduce((m, o) => (o.syncedAt > m ? o.syncedAt : m), '')

  const handleSync = async () => {
    setSyncing(true); setSyncMsg(null)
    try {
      const r = await syncOnlineNow()
      setSyncMsg(r.novos || r.atualizados ? `${r.novos} nova(s), ${r.atualizados} atualizada(s)` : 'Tudo em dia')
      refetch(); refetchItems()
    } catch (e) {
      setSyncMsg(e instanceof Error ? e.message : 'Não foi possível atualizar')
    } finally { setSyncing(false) }
  }

  const handleShipped = async (o: OnlineOrder, shipped: boolean) => {
    setBusy(o.blingId)
    try { await setOnlineShipped(o.blingId, shipped); refetch() } finally { setBusy(null) }
  }

  const handleTestSound = () => {
    const ok = testSound()
    setSoundMsg(ok ? null : 'Toque de novo para liberar o som neste aparelho')
  }

  const itemsSummary = (o: OnlineOrder) => {
    const list = itemsByOrder.get(o.blingId) ?? []
    if (!list.length) return `${o.itemsCount} item(ns)`
    return list.map(i => `${i.quantity.toLocaleString('pt-BR')}× ${i.description}`).join(' · ')
  }

  if (loading && !orders.length) return <AdminLayout title="Vendas Online"><div className="p-6"><LoadingSpinner /></div></AdminLayout>

  return (
    <AdminLayout title="Vendas Online">
      <div className="p-6 space-y-6 max-w-7xl mx-auto">

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-emerald-600" />
            <p className="text-sm text-slate-500">
              Vendas do Mercado Livre e outras lojas, lidas do Bling{lastSync ? ` · atualizado ${formatRelative(lastSync)}` : ''}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(syncMsg || soundMsg) && <span className="text-xs text-slate-500">{soundMsg ?? syncMsg}</span>}
            <button onClick={() => setSoundOn(!soundOn)} className="btn-secondary !py-2 !px-3" title={soundOn ? 'Som ligado' : 'Som desligado'}>
              {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              <span className="hidden sm:inline">{soundOn ? 'Som ligado' : 'Som desligado'}</span>
            </button>
            <button onClick={handleTestSound} className="btn-secondary !py-2 !px-3">Testar som</button>
            <button onClick={handleSync} disabled={syncing} className="btn-secondary !py-2 !px-4">
              <RefreshCw className={cn('w-4 h-4', syncing && 'animate-spin')} /> Atualizar do Bling
            </button>
          </div>
        </div>

        <PushSetupCard />

        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map(([k, label]) => (
            <button key={k} onClick={() => setPeriod(k)}
              className={cn('px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors border',
                period === k ? 'bg-emerald-600 text-white border-emerald-600' : 'border-slate-200 text-slate-500 hover:bg-slate-50')}>
              {label}
            </button>
          ))}
          {period === 'custom' && (
            <>
              <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="input text-xs py-1.5 w-36" />
              <span className="text-slate-400 text-xs">até</span>
              <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="input text-xs py-1.5 w-36" />
            </>
          )}
          {channels.length > 1 && (
            <select value={channel} onChange={e => setChannel(e.target.value)} className="input !w-auto !py-1.5 text-xs ml-auto">
              <option value="todos">Todas as lojas</option>
              {channels.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
        </div>

        {orders.length === 0 ? (
          <div className="card"><EmptyState label="Nenhuma venda online lida do Bling ainda" icon={ShoppingBag} /></div>
        ) : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
              <Kpi label="Faturado" value={formatCurrency(faturado)} sub="bruto, no período" />
              <Kpi label="Pedidos" value={String(counting.length)} sub={cancelled ? `${cancelled} cancelado(s) fora` : 'nenhum cancelado'} />
              <Kpi label="Ticket médio" value={formatCurrency(ticket)} sub="por pedido" />
              <Kpi label="Tarifas" value={formatCurrency(tarifas)} sub={faturado ? `${Math.round((tarifas / faturado) * 100)}% · venda + envio` : 'venda + envio'} />
              <Kpi label="Líquido" value={formatCurrency(liquido)} sub="o que sobra para você" strong />
              <Kpi label="A enviar" value={String(toShip.length)} sub={late ? `${late} atrasado(s)` : 'nenhum atrasado'} warn={toShip.length > 0} danger={late > 0} />
            </div>

            <div className="flex gap-1 border-b border-slate-200">
              {TABS.map(t => (
                <button key={t} onClick={() => setTab(t)}
                  className={cn('px-4 py-2 text-sm font-semibold -mb-px border-b-2 transition-colors',
                    tab === t ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500 hover:text-slate-700')}>
                  {t}
                </button>
              ))}
            </div>

            {tab === 'Visão geral' && (
              <>
                <div className="card">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="font-semibold text-slate-900 flex items-center gap-2"><Truck className="w-4 h-4 text-emerald-600" /> Para enviar</h3>
                    <span className="text-xs text-slate-400">ordenado pelo prazo de despacho</span>
                  </div>
                  {toShip.length === 0 ? (
                    <p className="text-sm text-slate-400 py-4 text-center">Nada para enviar agora</p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {toShip.map(o => (
                        <div key={o.blingId} className="py-3 flex flex-wrap items-center gap-3">
                          <DeadlineBadge o={o} />
                          <button onClick={() => navigate(`/admin/vendas-online/${o.blingId}`)} className="flex-1 min-w-[220px] text-left">
                            <p className="text-sm font-medium text-slate-800">
                              Nº {o.number} · {o.customerName ?? '—'}
                              <span className="text-slate-400 font-normal">{o.city ? ` · ${o.city}/${o.state ?? ''}` : ''}</span>
                              {highlight.has(o.blingId) && <span className="badge bg-emerald-500 text-white ml-2">Nova</span>}
                            </p>
                            <p className="text-xs text-slate-500 truncate">{itemsSummary(o)}</p>
                          </button>
                          <span className="text-xs text-slate-400 whitespace-nowrap">
                            {o.expectedDelivery ? `entrega prevista ${formatDate(o.expectedDelivery).slice(0, 5)}` : ''}
                          </span>
                          <button onClick={() => handleShipped(o, true)} disabled={busy === o.blingId} className="btn-secondary !py-1.5 !px-3 text-xs">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Marcar enviado
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {toShip.some(o => o.shipBySource === 'estimado') && (
                    <p className="text-[11px] text-slate-400 mt-2">
                      “est.” = prazo estimado (próximo dia útil após a venda). O prazo exato virá quando conectarmos o Mercado Livre.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="card">
                    <h3 className="font-semibold text-slate-900 mb-4">Vendas no período</h3>
                    {series.length === 0 ? <p className="text-sm text-slate-400 py-4 text-center">Sem vendas no período</p> : (
                      <div className="flex items-end gap-1 h-44 pt-4 overflow-x-auto">
                        {series.map((s, i) => (
                          <div key={i} className="flex-1 min-w-[14px] flex flex-col items-center justify-end h-full gap-1" title={`${s.label}: ${formatCurrency(s.total)} · ${s.count} pedido(s)`}>
                            <div className="w-full max-w-[36px] rounded-t-md bg-emerald-400"
                              style={{ height: `${(s.total / seriesMax) * 86}%`, minHeight: s.total > 0 ? 4 : 0 }} />
                            {series.length <= 16 && <span className="text-[10px] text-slate-500">{s.label}</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="card">
                    <h3 className="font-semibold text-slate-900 mb-4">Produtos mais vendidos</h3>
                    {products.length === 0 ? <p className="text-sm text-slate-400 py-4 text-center">Sem vendas no período</p> : (
                      <div className="space-y-3">
                        {products.slice(0, 8).map(p => (
                          <div key={p.name}>
                            <div className="flex justify-between text-sm gap-3">
                              <span className="truncate text-slate-700">{p.name}</span>
                              <span className="font-semibold text-slate-900 whitespace-nowrap">{p.qty.toLocaleString('pt-BR')} un</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-100 mt-1 overflow-hidden">
                              <div className="h-full bg-emerald-400" style={{ width: `${(p.qty / products[0].qty) * 100}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="card !p-0 overflow-hidden">
                  <div className="px-5 pt-4 pb-2 flex items-center justify-between">
                    <h3 className="font-semibold text-slate-900">Últimos pedidos</h3>
                    <button onClick={() => setTab('Pedidos')} className="text-xs text-primary-600 font-medium">Ver todos</button>
                  </div>
                  <OrdersTable orders={filteredOrders.slice(0, 8)} highlight={highlight} onOpen={id => navigate(`/admin/vendas-online/${id}`)} />
                </div>
              </>
            )}

            {tab === 'Pedidos' && (
              <div className="card !p-0 overflow-hidden">
                <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar cliente, cidade ou número do pedido"
                      className="input !pl-9 !py-2" />
                  </div>
                  <p className="text-xs text-slate-400 ml-auto">{filteredOrders.length} pedido(s)</p>
                </div>
                <OrdersTable orders={filteredOrders} highlight={highlight} onOpen={id => navigate(`/admin/vendas-online/${id}`)} />
              </div>
            )}

            {tab === 'Produtos' && (
              <div className="card !p-0 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-slate-400 bg-slate-50">
                      <th className="px-4 py-3">Produto</th><th className="px-4 py-3">Código</th>
                      <th className="px-4 py-3 text-right">Quantidade</th><th className="px-4 py-3 text-right">Valor vendido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((p, i) => (
                      <tr key={p.name} className="border-t border-slate-100">
                        <td className="px-4 py-3"><span className="inline-flex w-5 h-5 mr-2 items-center justify-center rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold">{i + 1}</span>{p.name}</td>
                        <td className="px-4 py-3 text-slate-500">{p.code ?? '—'}</td>
                        <td className="px-4 py-3 text-right font-semibold">{p.qty.toLocaleString('pt-BR')} un</td>
                        <td className="px-4 py-3 text-right">{formatCurrency(p.total)}</td>
                      </tr>
                    ))}
                    {products.length === 0 && <tr><td colSpan={4} className="px-4 py-10 text-center text-slate-400">Sem vendas no período</td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </AdminLayout>
  )
}

function Kpi({ label, value, sub, strong, warn, danger }: { label: string; value: string; sub: string; strong?: boolean; warn?: boolean; danger?: boolean }) {
  return (
    <div className={cn('card border-t-4', danger ? 'border-t-red-500' : warn ? 'border-t-amber-400' : 'border-t-emerald-500')}>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className={cn('text-2xl font-bold mt-1', strong ? 'text-emerald-700' : danger ? 'text-red-600' : 'text-slate-900')}>{value}</p>
      <p className="text-xs text-slate-500 mt-1">{sub}</p>
    </div>
  )
}

function OrdersTable({ orders, highlight, onOpen }: { orders: OnlineOrder[]; highlight: Set<number>; onOpen: (id: number) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-slate-400 bg-slate-50">
            <th className="px-4 py-3">Data</th><th className="px-4 py-3">Pedido</th><th className="px-4 py-3">Loja</th>
            <th className="px-4 py-3">Cliente</th><th className="px-4 py-3 text-right">Total</th><th className="px-4 py-3 text-right">Líquido</th>
            <th className="px-4 py-3">Envio</th><th className="px-4 py-3">Situação no Bling</th>
          </tr>
        </thead>
        <tbody>
          {orders.map(o => (
            <tr key={o.blingId} onClick={() => onOpen(o.blingId)}
              className={cn('border-t border-slate-100 cursor-pointer hover:bg-emerald-50/40', o.status === 'cancelado' && 'text-slate-400')}>
              <td className="px-4 py-3 whitespace-nowrap">{formatDate(o.saleDate)}</td>
              <td className="px-4 py-3 whitespace-nowrap">
                <span className="font-semibold">#{o.number}</span>
                {highlight.has(o.blingId) && <span className="badge bg-emerald-500 text-white ml-2">Nova</span>}
                {o.marketplaceOrder && <span className="block text-[11px] text-slate-400">{o.marketplaceOrder}</span>}
              </td>
              <td className="px-4 py-3 whitespace-nowrap">{o.channel}</td>
              <td className="px-4 py-3">{o.customerName ?? '—'}{o.city && <span className="text-xs text-slate-400"> · {o.city}/{o.state}</span>}</td>
              <td className={cn('px-4 py-3 text-right font-semibold whitespace-nowrap', o.status === 'cancelado' && 'line-through')}>{formatCurrency(o.total)}</td>
              <td className="px-4 py-3 text-right whitespace-nowrap text-emerald-700">{o.status === 'cancelado' ? '—' : formatCurrency(o.netAmount)}</td>
              <td className="px-4 py-3"><DeadlineBadge o={o} /></td>
              <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{o.blingSituacao ?? '—'}</td>
            </tr>
          ))}
          {orders.length === 0 && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">Nenhum pedido neste período</td></tr>}
        </tbody>
      </table>
    </div>
  )
}
