/**
 * Valores do pedido quando o admin edita itens ou dá baixa antes da separação.
 * subtotal = preço cheio, discount = desconto em R$, total = subtotal − discount.
 * O Bling confere o subtotal com a soma dos itens pelo preço cheio: subtotal já descontado é recusado.
 */
import type { Order, OrderItem } from '@/types'

type Line = Pick<OrderItem, 'price' | 'quantity' | 'discount' | 'total'>
type OrderDiscount = Pick<Order, 'items' | 'discount' | 'discountType' | 'discountValue'>

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** Em desconto de %, o kit guarda desconto 0 no item (só o pedido tem o %). Aqui ele passa para o item. */
export function itemsWithDiscount(order: OrderDiscount): OrderItem[] {
  const pct = order.discountType === 'percent' && order.discount > 0 ? Number(order.discountValue) || 0 : 0
  return order.items.map(i =>
    pct > 0 && i.kitCount && !i.discount ? { ...i, discount: pct, total: i.total * (1 - pct / 100) } : { ...i })
}

/** Desconto em R$ dado no pedido inteiro (não está dentro dos itens). */
function orderLevelDiscount(order: OrderDiscount): number {
  if (!(order.discount > 0)) return 0
  if (order.discountType === 'fixed') return Number(order.discountValue) || order.discount
  return itemsWithDiscount(order).some(i => i.discount > 0) ? 0 : order.discount
}

export function orderTotals(lines: Line[], order: OrderDiscount) {
  const net = lines.reduce((s, i) => s + i.total, 0)
  const gross = lines.reduce((s, i) => s + (i.discount < 100 ? i.total / (1 - i.discount / 100) : i.price * i.quantity), 0)
  const fixed = Math.min(orderLevelDiscount(order), net)

  const subtotal = round2(gross)
  const total = round2(net - fixed)
  const discount = round2(subtotal - total)
  return {
    subtotal, discount, total,
    discountType: (fixed > 0 ? 'fixed' : 'percent') as 'fixed' | 'percent',
    discountValue: fixed > 0 ? round2(fixed) : subtotal > 0 ? round2((discount / subtotal) * 100) : 0,
  }
}
