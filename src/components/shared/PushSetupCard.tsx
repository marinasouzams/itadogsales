/**
 * Ativa os avisos de venda no aparelho (Web Push).
 * No iPhone só funciona com o Itadog aberto pelo ícone da Tela de Início (iOS 16.4+).
 */
import { useEffect, useState } from 'react'
import { BellRing, BellOff, Smartphone, Send } from 'lucide-react'
import { getPushPublicKey, removePushSubscription, savePushSubscription, sendTestPush } from '@/services/db'
import { cn } from '@/utils'

type State = 'checking' | 'ios-browser' | 'unsupported' | 'denied' | 'off' | 'on'

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function deviceName(): string {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows'
  return 'Navegador'
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4)
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  const timeout = new Promise<null>(r => setTimeout(() => r(null), 8000))
  return Promise.race([navigator.serviceWorker.ready, timeout])
}

export default function PushSetupCard({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<State>('checking')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    (async () => {
      if (!supported()) { setState(isIOS() && !isStandalone() ? 'ios-browser' : 'unsupported'); return }
      if (Notification.permission === 'denied') { setState('denied'); return }
      const reg = await registration()
      const sub = await reg?.pushManager.getSubscription()
      if (sub && Notification.permission === 'granted') {
        setState('on')
        savePushSubscription(sub, deviceName()).catch(() => {})   // garante que o servidor conhece este aparelho
      } else setState('off')
    })().catch(() => setState('unsupported'))
  }, [])

  const activate = async () => {
    setBusy(true); setMsg(null)
    try {
      // No iPhone o pedido de permissão precisa vir direto do toque no botão
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { setState(perm === 'denied' ? 'denied' : 'off'); setMsg('Permissão não concedida.'); return }
      const reg = await registration()
      if (!reg) throw new Error('O app ainda está carregando. Feche e abra o Itadog e tente de novo.')
      const key = await getPushPublicKey()
      if (!key) throw new Error('Chave dos avisos indisponível. Tente de novo em instantes.')
      const sub = (await reg.pushManager.getSubscription())
        ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) })
      await savePushSubscription(sub, deviceName())
      setState('on')
      setMsg('Avisos ativados neste aparelho.')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Não foi possível ativar os avisos.')
    } finally { setBusy(false) }
  }

  const deactivate = async () => {
    setBusy(true); setMsg(null)
    try {
      const reg = await registration()
      const sub = await reg?.pushManager.getSubscription()
      if (sub) { await removePushSubscription(sub.endpoint); await sub.unsubscribe() }
      setState('off'); setMsg('Avisos desativados neste aparelho.')
    } finally { setBusy(false) }
  }

  const test = async () => {
    setBusy(true); setMsg(null)
    try {
      const r = await sendTestPush()
      setMsg(r.sent ? `Teste enviado para ${r.sent} aparelho(s). Deve chegar em alguns segundos.`
        : r.devices ? `Não foi possível entregar: ${r.errors[0] ?? 'erro desconhecido'}`
        : 'Nenhum aparelho ativado ainda.')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Não foi possível enviar o teste.')
    } finally { setBusy(false) }
  }

  if (state === 'checking') return null
  if (compact && state === 'on' && !msg) return null

  return (
    <div className={cn('card flex flex-wrap items-center gap-3', state === 'on' ? 'border-emerald-200' : 'border-amber-200 bg-amber-50/40')}>
      <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0', state === 'on' ? 'bg-emerald-100' : 'bg-amber-100')}>
        {state === 'on' ? <BellRing className="w-5 h-5 text-emerald-700" /> : state === 'denied' ? <BellOff className="w-5 h-5 text-amber-700" /> : <Smartphone className="w-5 h-5 text-amber-700" />}
      </div>
      <div className="flex-1 min-w-[220px] text-sm">
        {state === 'on' && <><p className="font-semibold text-slate-900">Avisos no celular ativos neste aparelho</p><p className="text-slate-500">Cada venda online chega como notificação, mesmo com o app fechado.</p></>}
        {state === 'off' && <><p className="font-semibold text-slate-900">Receba um aviso no celular a cada venda online</p><p className="text-slate-500">Funciona mesmo com o app fechado.</p></>}
        {state === 'ios-browser' && <><p className="font-semibold text-slate-900">Para receber avisos no iPhone</p><p className="text-slate-500">Abra o Itadog pelo ícone da Tela de Início (não pelo Safari). Se não tiver o ícone: no Safari, toque em Compartilhar › Adicionar à Tela de Início.</p></>}
        {state === 'denied' && <><p className="font-semibold text-slate-900">Avisos bloqueados neste aparelho</p><p className="text-slate-500">No iPhone: Ajustes › Notificações › ITADOG › Permitir Notificações. Depois volte aqui.</p></>}
        {state === 'unsupported' && <><p className="font-semibold text-slate-900">Este navegador não recebe avisos</p><p className="text-slate-500">Use o Itadog instalado no celular (iPhone com iOS 16.4 ou mais novo, ou Android).</p></>}
        {msg && <p className="text-xs mt-1 text-slate-600">{msg}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {state === 'off' && <button onClick={activate} disabled={busy} className="btn-primary !py-2 !px-4"><BellRing className="w-4 h-4" /> Ativar avisos</button>}
        {state === 'on' && <>
          <button onClick={test} disabled={busy} className="btn-secondary !py-2 !px-3"><Send className="w-4 h-4" /> Enviar teste</button>
          <button onClick={deactivate} disabled={busy} className="btn-secondary !py-2 !px-3">Desativar</button>
        </>}
      </div>
    </div>
  )
}
