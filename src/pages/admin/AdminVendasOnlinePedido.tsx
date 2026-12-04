import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ExternalLink, FileText, Truck, MapPin, Wallet, CheckCircle2, Undo2 } from 'lucide-react'
import AdminLayout from '@/layouts/AdminLayout'
import { useOnlineOrders, useOnlineItems } from '@/hooks/useData'
import { useOnlineSales } from '@/contexts/OnlineSalesContext'
import { setOnlineShipped } from '@/services/db'
import { LoadingSpinner, EmptyState } from '@/components/shared/LoadingState'
import { DeadlineBadge } from '@/pages/admin/AdminVendasOnline'
import { formatCurrency, formatDate, formatDateTime } from '@/utils'

const SHIPPED_BY = { manual: 'marcado por você', bling: 'pedido atendido no Bling', marketplace: 'informado pelo marketplace' }

export default function AdminVendasOnlinePedido() {
  const { id } = useParams()
  const navigate = useNavigate()
  const blingId = Number(id)
  const { version, unseen, markSeen } = useOnlineSales()
  const { data: orders = [], loading, refetch } = useOnlineOrders()
  const { data: items = [], loading: loadingItems } = useOnlineItems(blingId)
  const order = useMemo(() => orders.find(o => o.blingId === blingId), [orders, blingId])
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (version) refetch() }, [version, refetch])
  useEffect(() => {
    if (unseen.some(o => o.blingId === blingId)) markSeen([blingId])
  }, [unseen, blingId, markSeen])

  if ((loading || loadingItems) && !order) return <AdminLayout title="Venda online"><div className="p-6"><LoadingSpinner /></div></AdminLayout>
  if (!order) return (
    <AdminLayout title="Venda online">
      <div className="p-6"><EmptyState label="Pedido não encontrado" /></div>
    </AdminLayout>
  )

  const cancelled = order.status === 'cancelado'
  const isML = /mercado livre/i.test(order.channel)
  const a = order.shippingAddress

  const toggleShipped = async () => {
    setBusy(true)
    try { await setOnlineShipped(order.blingId, !order.shippedAt); refetch() } finally { setBusy(false) }
  }

  return (
    <AdminLayout title={`Venda online #${order.number}`}>
      <div className="p-6 space-y-6 max-w-5xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button onClick={() => navigate('/admin/vendas-online')} className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800">
            <ArrowLeft className="w-4 h-4" /> Voltar às vendas online
          </button>
          <div className="flex flex-wrap gap-2">
            {isML && order.marketplaceOrder && (
              <a href={`https://www.mercadolivre.com.br/vendas/${order.marketplaceOrder}/detalhe`} target="_blank" rel="noreferrer" className="btn-secondary !py-2 !px-4">
                <ExternalLink className="w-4 h-4" /> Abrir no Mercado Livre
              </a>
            )}
            <a href={`https://www.bling.com.br/vendas.php#edit/${order.blingId}`} target="_blank" rel="noreferrer" className="btn-secondary !py-2 !px-4">
              <ExternalLink className="w-4 h-4" /> Abrir no Bling
            </a>
          </div>
        </div>

        <div className="card space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-bold text-slate-900">Pedido Bling #{order.number}</h2>
            <span className="badge bg-emerald-50 text-emerald-700">{order.channel}</span>
            <DeadlineBadge o={order} />
            {order.blingSituacao && <span className="badge bg-slate-100 text-slate-600">Bling: {order.blingSituacao}</span>}
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-400">Cliente</dt>
              <dd className="font-medium text-slate-800 mt-0.5">{order.customerName ?? '—'}</dd>
              {order.customerNickname && <dd className="text-slate-500">apelido {order.customerNickname}</dd>}
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-400">Data da venda</dt>
              <dd className="font-medium text-slate-800 mt-0.5">{formatDate(order.saleDate)}</dd>
              {order.marketplaceOrder && <dd className="text-slate-500">pedido na loja {order.marketplaceOrder}</dd>}
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-slate-400">Nota fiscal</dt>
              <dd className="font-medium text-slate-800 mt-0.5">
                {order.nfeNumber ? (
                  <span className="inline-flex items-center gap-1.5"><FileText className="w-4 h-4" />NF-e {order.nfeNumber}
                    {order.nfeStatus && <span className="text-xs text-slate-400">({order.nfeStatus})</span>}</span>
                ) : <span className="text-slate-400">ainda sem nota</span>}
              </dd>
              {order.nfeDanfeUrl && (
                <dd className="mt-0.5"><a href={order.nfeDanfeUrl} target="_blank" rel="noreferrer" className="text-primary-600 text-xs hover:underline">Abrir DANFE</a></dd>
              )}
            </div>
          </dl>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="card space-y-2 text-sm">
            <h3 className="font-semibold text-slate-900 flex items-center gap-2"><Truck className="w-4 h-4 text-emerald-600" /> Envio</h3>
            <p><span className="text-slate-400">Despachar até:</span>{' '}
              <span className="font-semibold">{order.shipBy ? formatDate(order.shipBy) : '—'}</span>
              {order.shipBySource === 'estimado' && <span className="text-xs text-slate-400"> (estimado)</span>}
            </p>
            <p><span className="text-slate-400">Entrega prevista ao cliente:</span> {order.expectedDelivery ? formatDate(order.expectedDelivery) : '—'}</p>
            <p><span className="text-slate-400">Forma de envio:</span> {order.shippingService ?? '—'}</p>
            <p><span className="text-slate-400">Rastreio:</span> {order.trackingCode ?? <span className="text-slate-400">ainda sem código</span>}</p>
            {order.shippedAt && (
              <p className="text-green-700">Enviado em {formatDateTime(order.shippedAt)}{order.shippedSource ? ` · ${SHIPPED_BY[order.shippedSource]}` : ''}</p>
            )}
            {!cancelled && (
              <button onClick={toggleShipped} disabled={busy} className="btn-secondary !py-1.5 !px-3 text-xs mt-1">
                {order.shippedAt ? <><Undo2 className="w-3.5 h-3.5" /> Desmarcar enviado</> : <><CheckCircle2 className="w-3.5 h-3.5" /> Marcar como enviado</>}
              </button>
            )}
          </div>

          <div className="card space-y-1 text-sm">
            <h3 className="font-semibold text-slate-900 flex items-center gap-2 mb-1"><MapPin className="w-4 h-4 text-emerald-600" /> Entrega</h3>
            {a ? (
              <>
                <p className="font-medium text-slate-800">{a.name}</p>
                <p className="text-slate-600">{a.street}{a.number ? `, ${a.number}` : ''}</p>
                {a.complement && <p className="text-slate-500">{a.complement}</p>}
                <p className="text-slate-600">{a.neighborhood}</p>
                <p className="text-slate-600">{a.city}/{a.state}{a.zipCode ? ` · CEP ${a.zipCode.replace(/^(\d{5})(\d{3})$/, '$1-$2')}` : ''}</p>
              </>
            ) : <p className="text-slate-400">Sem endereço no Bling</p>}
          </div>

          <div className="card space-y-2 text-sm">
            <h3 className="font-semibold text-slate-900 flex items-center gap-2"><Wallet className="w-4 h-4 text-emerald-600" /> Pagamento</h3>
            <p><span className="text-slate-400">Forma:</span> {order.paymentMethod ?? '—'}</p>
            <p><span className="text-slate-400">Liberação do dinheiro:</span> {order.paymentRelease ? formatDate(order.paymentRelease) : '—'}</p>
            <div className="border-t border-slate-100 pt-2 space-y-1">
              <Line label="Total da venda" value={order.total} />
              <Line label="Tarifa de venda" value={-order.commissionFee} />
              <Line label="Custo de envio" value={-order.shippingCost} />
              <div className="flex justify-between font-bold text-emerald-700 pt-1 border-t border-slate-100">
                <span>Líquido</span><span>{cancelled ? '—' : formatCurrency(order.netAmount)}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="card !p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-slate-400 bg-slate-50">
                <th className="px-4 py-3">Código</th><th className="px-4 py-3">Produto</th>
                <th className="px-4 py-3 text-right">Qtd.</th><th className="px-4 py-3 text-right">Preço un.</th><th className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {items.map(i => (
                <tr key={i.line} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 text-slate-500">{i.code}</td>
                  <td className="px-4 py-2.5">{i.description}</td>
                  <td className="px-4 py-2.5 text-right">{i.quantity.toLocaleString('pt-BR')}</td>
                  <td className="px-4 py-2.5 text-right">{formatCurrency(i.unitPrice)}</td>
                  <td className="px-4 py-2.5 text-right font-semibold">{formatCurrency(i.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {order.discount > 0 && (
                <tr className="text-slate-600"><td colSpan={4} className="px-4 py-2 text-right">Desconto</td><td className="px-4 py-2 text-right">− {formatCurrency(order.discount)}</td></tr>
              )}
              {order.buyerFreight > 0 && (
                <tr className="text-slate-600"><td colSpan={4} className="px-4 py-2 text-right">Frete pago pelo cliente</td><td className="px-4 py-2 text-right">{formatCurrency(order.buyerFreight)}</td></tr>
              )}
              <tr className="font-bold text-slate-900 border-t border-slate-200">
                <td colSpan={4} className="px-4 py-3 text-right">Total</td>
                <td className={cancelled ? 'px-4 py-3 text-right line-through' : 'px-4 py-3 text-right'}>{formatCurrency(order.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        {order.notes && <div className="card text-sm text-slate-600"><p className="text-xs uppercase tracking-wide text-slate-400 mb-1">Observações</p>{order.notes}</div>}
      </div>
    </AdminLayout>
  )
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between text-slate-600">
      <span>{label}</span><span>{value < 0 ? `− ${formatCurrency(-value)}` : formatCurrency(value)}</span>
    </div>
  )
}
