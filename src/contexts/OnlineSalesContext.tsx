/**
 * Vendas online — aviso de venda nova para a administradora.
 * - Escuta em tempo real os pedidos novos (Realtime; o RLS só entrega para admin)
 * - Confere de novo ao voltar para a aba e a cada 2 min (se o tempo real cair)
 * - Toca o som, mostra o aviso na tela e mantém a lista de não vistas (menu e sininho)
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ShoppingBag, X } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { getUnseenOnlineOrders, markOnlineSeen, subscribeOnlineOrders } from '@/services/db'
import { playSaleSound, saleSoundEnabled, setSaleSoundEnabled, unlockSaleSound } from '@/utils/saleSound'
import { formatCurrency } from '@/utils'
import type { OnlineOrder } from '@/types'

interface OnlineSalesValue {
  unseen: OnlineOrder[]
  /** Muda sempre que chega ou muda um pedido (as telas usam para recarregar). */
  version: number
  markSeen: (ids?: number[]) => Promise<void>
  soundOn: boolean
  setSoundOn: (on: boolean) => void
  testSound: () => boolean
}

const Ctx = createContext<OnlineSalesValue>({
  unseen: [], version: 0, markSeen: async () => {}, soundOn: true, setSoundOn: () => {}, testSound: () => false,
})

export const useOnlineSales = () => useContext(Ctx)

const RECENT_MS = 6 * 3600 * 1000

export function OnlineSalesProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const navigate = useNavigate()
  const [unseen, setUnseen] = useState<OnlineOrder[]>([])
  const [version, setVersion] = useState(0)
  const [toasts, setToasts] = useState<OnlineOrder[]>([])
  const [soundOn, setSoundOnState] = useState(saleSoundEnabled)
  const known = useRef<Set<number> | null>(null)
  const soundRef = useRef(soundOn)
  soundRef.current = soundOn

  const alert = useCallback((o: OnlineOrder) => {
    if (soundRef.current) playSaleSound()
    setToasts(t => [o, ...t.filter(x => x.blingId !== o.blingId)].slice(0, 3))
  }, [])

  const refresh = useCallback(async (announce: boolean) => {
    const list = await getUnseenOnlineOrders().catch(() => null)
    if (!list) return
    if (known.current && announce) {
      list.filter(o => !known.current!.has(o.blingId) && Date.now() - Date.parse(o.createdAt) < RECENT_MS).forEach(alert)
    }
    known.current = new Set([...(known.current ?? []), ...list.map(o => o.blingId)])
    setUnseen(list)
  }, [alert])

  useEffect(() => {
    if (!isAdmin) { setUnseen([]); known.current = null; return }
    refresh(false)
    const stop = subscribeOnlineOrders(o => {
      if (!known.current?.has(o.blingId)) {
        known.current?.add(o.blingId)
        alert(o)
        setUnseen(u => [o, ...u.filter(x => x.blingId !== o.blingId)])
      }
      setVersion(v => v + 1)
    }, () => setVersion(v => v + 1))
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(true) }
    document.addEventListener('visibilitychange', onVisible)
    const timer = setInterval(() => refresh(true), 2 * 60 * 1000)
    return () => { stop(); document.removeEventListener('visibilitychange', onVisible); clearInterval(timer) }
  }, [isAdmin, refresh, alert])

  // O navegador só libera som depois de um toque/clique na página
  useEffect(() => {
    const unlock = () => unlockSaleSound()
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock) }
  }, [])

  // Título da aba mostra quantas vendas novas há
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, '')
    document.title = unseen.length ? `(${unseen.length}) ${base}` : base
  }, [unseen.length])

  const markSeen = useCallback(async (ids?: number[]) => {
    await markOnlineSeen(ids)
    setUnseen(u => (ids ? u.filter(o => !ids.includes(o.blingId)) : []))
    setToasts(t => (ids ? t.filter(o => !ids.includes(o.blingId)) : []))
  }, [])

  const setSoundOn = useCallback((on: boolean) => { setSaleSoundEnabled(on); setSoundOnState(on) }, [])

  const open = (o: OnlineOrder) => {
    setToasts(t => t.filter(x => x.blingId !== o.blingId))
    navigate(`/admin/vendas-online/${o.blingId}`)
  }

  return (
    <Ctx.Provider value={{ unseen, version, markSeen, soundOn, setSoundOn, testSound: playSaleSound }}>
      {children}
      {isAdmin && (
        <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-[min(360px,calc(100vw-2rem))] safe-bottom">
          <AnimatePresence>
            {toasts.map(o => (
              <motion.div key={o.blingId} layout
                initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 40 }}
                className="bg-white rounded-2xl shadow-2xl border border-emerald-200 p-4 flex gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center flex-shrink-0">
                  <ShoppingBag className="w-5 h-5 text-emerald-700" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-slate-900">Nova venda · {o.channel}</p>
                  <p className="text-sm text-emerald-700 font-semibold">{formatCurrency(o.total)}</p>
                  <p className="text-xs text-slate-500 truncate">
                    {o.customerName ?? 'Cliente'}{o.city ? ` · ${o.city}/${o.state ?? ''}` : ''}
                  </p>
                  <button onClick={() => open(o)} className="mt-2 text-xs font-semibold text-primary-600 hover:underline">Ver pedido</button>
                </div>
                <button onClick={() => setToasts(t => t.filter(x => x.blingId !== o.blingId))}
                  className="self-start text-slate-400 hover:text-slate-600" aria-label="Fechar aviso">
                  <X className="w-4 h-4" />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}
    </Ctx.Provider>
  )
}
