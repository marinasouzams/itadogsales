import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Eye, Loader2, RefreshCw, Share2, AlertCircle, Check } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { getCatalogData, saveMyPhone, type CatalogData } from '@/services/catalogo'
import { buildCatalogPdf, type CatalogMode, type CatalogResult } from '@/services/catalogoPdf'
import { cn } from '@/utils'

const MODES: { id: CatalogMode; label: string; hint: string }[] = [
  { id: 'com_precos', label: 'Catálogo com preços', hint: 'Fotos, preços e tabela de valores' },
  { id: 'sem_precos', label: 'Catálogo sem preços', hint: 'Só fotos e tamanhos, para mostrar ao cliente da loja' },
  { id: 'tabela', label: 'Só a tabela de valores', hint: 'Lista de preços, sem fotos' },
]
const STALE_MS = 5 * 60 * 1000

function maskPhone(v: string) {
  const d = v.replace(/\D/g, '').slice(0, 11)
  if (d.length <= 2) return d
  const cut = d.length > 10 ? 7 : 6
  return `(${d.slice(0, 2)}) ${d.slice(2, cut)}${d.length > cut ? '-' + d.slice(cut) : ''}`
}
const phoneKey = (id?: string) => `ita_catalogo_fone_${id ?? ''}`

/** Escolhe o que entra no catálogo e entrega o PDF pronto. Usado pelo representante e pelo admin. */
export default function GeradorCatalogo() {
  const { user } = useAuth()
  const [data, setData] = useState<CatalogData | null>(null)
  const [loadError, setLoadError] = useState('')
  const [mode, setMode] = useState<CatalogMode>('com_precos')
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [showCats, setShowCats] = useState(false)
  const [kits, setKits] = useState(true)
  const [phone, setPhone] = useState(() => maskPhone(localStorage.getItem(phoneKey(user?.id)) ?? user?.phone ?? ''))
  const [result, setResult] = useState<CatalogResult | null>(null)
  const [buildError, setBuildError] = useState('')
  const [notice, setNotice] = useState('')
  const loadedAt = useRef(0)
  const loading = useRef(false)

  const load = useCallback(async () => {
    if (loading.current) return
    loading.current = true
    setLoadError(''); setData(null); setResult(null)
    try {
      setData(await getCatalogData())
      loadedAt.current = Date.now()
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Não foi possível buscar os preços.')
    } finally { loading.current = false }
  }, [])

  useEffect(() => { load() }, [load])

  // Voltou para o app depois de um tempo: busca os preços de novo
  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible' && loadedAt.current && Date.now() - loadedAt.current > STALE_MS) load() }
    document.addEventListener('visibilitychange', check)
    return () => document.removeEventListener('visibilitychange', check)
  }, [load])

  const cats = data?.categories.filter(c => data.families.some(f => f.categoryId === c.id)) ?? []
  const chosen = cats.filter(c => !excluded.has(c.id)).map(c => c.id)
  const chosenKey = chosen.join(',')

  // O PDF é montado assim que algo muda. Pronto antes do toque, o celular aceita abrir o compartilhar.
  useEffect(() => {
    if (!data) return
    setResult(null); setBuildError(''); setNotice('')
    if (!chosenKey) return
    let cancelled = false
    const t = setTimeout(async () => {
      try {
        const r = await buildCatalogPdf(data, { mode, categoryIds: chosenKey.split(','), kits, repName: user?.name ?? '', repPhone: phone })
        if (!cancelled) setResult(r)
      } catch (e) {
        console.error(e)
        if (!cancelled) setBuildError('Não foi possível montar o PDF. Confira a internet e tente de novo.')
      }
    }, 500)
    return () => { cancelled = true; clearTimeout(t) }
  }, [data, mode, chosenKey, kits, phone, user?.name])

  const fileName = () => {
    const d = new Date(data!.generatedAt).toLocaleDateString('pt-BR').replace(/\//g, '-')
    return `${mode === 'tabela' ? 'Tabela de valores' : 'Catalogo'} ITADOG ${d}.pdf`
  }
  const download = () => {
    if (!result) return
    const url = URL.createObjectURL(result.blob)
    const a = document.createElement('a')
    a.href = url; a.download = fileName()
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  const view = () => {
    if (!result) return
    const url = URL.createObjectURL(result.blob)
    if (!window.open(url, '_blank')) download()
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000)
  }
  const share = async () => {
    if (!result) return
    setNotice('')
    // Tempo com a tela aberta sem sair dela: não manda preço velho
    if (Date.now() - loadedAt.current > STALE_MS) { load(); setNotice('Os preços foram conferidos de novo. Toque em enviar outra vez quando o PDF ficar pronto.'); return }
    // No computador nenhum site consegue anexar arquivo no WhatsApp: baixa o PDF e abre o WhatsApp Web
    if (!window.matchMedia('(pointer: coarse)').matches) {
      download()
      const opened = window.open('https://web.whatsapp.com/', '_blank')
      setNotice(opened
        ? 'O PDF foi baixado e o WhatsApp Web abriu em outra aba. Escolha a conversa e arraste o PDF para ela.'
        : 'O PDF foi baixado, mas o navegador bloqueou a nova aba. Abra o WhatsApp Web e arraste o PDF para a conversa.')
      return
    }
    const file = new File([result.blob], fileName(), { type: 'application/pdf' })
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }) }
      catch (e) { if ((e as Error).name !== 'AbortError') { download(); setNotice('O PDF foi baixado. Anexe na conversa do WhatsApp.') } }
      return
    }
    download()
    setNotice('O PDF foi baixado. Anexe na conversa do WhatsApp.')
  }

  const savePhone = () => {
    if (!user) return
    localStorage.setItem(phoneKey(user.id), phone)
    saveMyPhone(user.id, phone)
  }

  const busy = !loadError && !buildError && !result && (!data || chosen.length > 0)

  return (
    <div className="space-y-4">
      <div className="card p-4 flex items-center gap-3">
        <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0', loadError ? 'bg-red-50' : 'bg-primary-50')}>
          {loadError ? <AlertCircle className="w-5 h-5 text-red-600" /> : <RefreshCw className={cn('w-5 h-5 text-primary-600', !data && 'animate-spin')} />}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-slate-900">
            {loadError || (data ? `Preços de hoje, ${new Date(data.generatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'Buscando os preços...')}
          </p>
          {!loadError && <p className="text-xs text-slate-500">Direto do cadastro de produtos</p>}
        </div>
        {loadError && <button onClick={load} className="btn-secondary px-3 py-2 text-xs">Tentar de novo</button>}
      </div>

      <div>
        <p className="section-title mb-2" id="cat-modo">O que você quer enviar?</p>
        <div className="space-y-2" role="radiogroup" aria-labelledby="cat-modo">
          {MODES.map(m => (
            <button key={m.id} role="radio" aria-checked={mode === m.id} onClick={() => setMode(m.id)}
              className={cn('w-full rounded-2xl border-2 p-3.5 flex items-center gap-3 text-left transition-colors',
                mode === m.id ? 'border-primary-600 bg-primary-50' : 'border-slate-200 bg-white')}>
              <span className={cn('w-5 h-5 rounded-full border-2 flex items-center justify-center flex-shrink-0', mode === m.id ? 'border-primary-600 bg-primary-600' : 'border-slate-300')}>
                {mode === m.id && <Check className="w-3 h-3 text-white" />}
              </span>
              <span>
                <span className="block text-sm font-semibold text-slate-900">{m.label}</span>
                <span className="block text-xs text-slate-500">{m.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="card p-4 space-y-1">
        <div className="flex items-center justify-between min-h-10">
          <span className="text-sm text-slate-900">
            {chosen.length === cats.length ? 'Todas as categorias' : `${chosen.length} de ${cats.length} categorias`}
          </span>
          <button onClick={() => setShowCats(s => !s)} aria-expanded={showCats} className="text-xs font-semibold text-primary-600 px-2 py-2">
            {showCats ? 'Fechar' : 'Escolher'}
          </button>
        </div>
        {showCats && cats.map(c => (
          <label key={c.id} className="flex items-center gap-3 min-h-10 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" className="w-5 h-5 accent-primary-600" checked={!excluded.has(c.id)}
              onChange={() => setExcluded(s => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n })} />
            {c.name}
          </label>
        ))}
        {mode !== 'sem_precos' && (
          <label className="flex items-center justify-between min-h-10 text-sm text-slate-900 cursor-pointer border-t border-slate-100">
            Incluir kits de entrada
            <input type="checkbox" className="w-5 h-5 accent-primary-600" checked={kits} onChange={e => setKits(e.target.checked)} />
          </label>
        )}
      </div>

      <div className="card p-4">
        <p className="text-xs text-slate-500">Contato que sai no catálogo</p>
        <p className="text-sm font-semibold text-slate-900 mb-2">{user?.name}</p>
        <label className="text-xs font-semibold text-slate-500 block mb-1" htmlFor="cat-fone">Seu WhatsApp</label>
        <input id="cat-fone" className="input" type="tel" inputMode="tel" placeholder="(47) 99999-9999" value={phone}
          onChange={e => setPhone(maskPhone(e.target.value))} onBlur={savePhone} />
      </div>

      {buildError && <p className="text-sm text-red-600" role="alert">{buildError}</p>}
      {data && !chosen.length && <p className="text-sm text-amber-700" role="alert">Escolha pelo menos uma categoria.</p>}
      {result && result.missingPhotos.length > 0 && (
        <p className="text-sm text-amber-700" role="alert">Não consegui carregar a foto de: {result.missingPhotos.join(', ')}. Esses modelos ficaram fora das páginas de fotos.</p>
      )}

      <div className="space-y-2">
        <button onClick={share} disabled={!result} className="btn-primary w-full min-h-12">
          {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> Preparando o PDF...</> : <><Share2 className="w-4 h-4" /> Enviar no WhatsApp</>}
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={view} disabled={!result} className="btn-secondary disabled:opacity-50"><Eye className="w-4 h-4" /> Visualizar</button>
          <button onClick={download} disabled={!result} className="btn-secondary disabled:opacity-50"><Download className="w-4 h-4" /> Baixar PDF</button>
        </div>
        <p className="text-xs text-slate-500 text-center min-h-4" aria-live="polite">
          {notice || (result ? `${result.pages} páginas, ${(result.blob.size / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : '')}
        </p>
      </div>
    </div>
  )
}
