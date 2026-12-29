import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, ImageOff, X, Search, ArrowUp, ArrowDown, Upload, AlertCircle, BookOpen, Loader2 } from 'lucide-react'
import AdminLayout from '@/layouts/AdminLayout'
import AbasProdutos from '@/components/shared/AbasProdutos'
import GeradorCatalogo from '@/components/shared/GeradorCatalogo'
import { LoadingSpinner } from '@/components/shared/LoadingState'
import { useAuth } from '@/contexts/AuthContext'
import { getCatalogData, saveCatalogFamily, uploadCatalogPhoto, type CatalogData, type CatalogFamily, type CatalogProduct } from '@/services/catalogo'
import { logAudit } from '@/services/db'
import { cn, formatCurrency } from '@/utils'

type Draft = Omit<CatalogFamily, 'id'> & { id?: string }

function priceText(items: CatalogFamily['items'], byId: Map<string, CatalogProduct>) {
  const ps = items.flatMap(i => { const p = byId.get(i.productId); return p ? [p.price] : [] })
  if (!ps.length) return 'sem produto ativo'
  const a = Math.min(...ps), b = Math.max(...ps)
  return `${ps.length} ${ps.length > 1 ? 'tamanhos' : 'tamanho'}, ${a === b ? formatCurrency(a) : `de ${formatCurrency(a)} a ${formatCurrency(b)}`}`
}

export default function AdminCatalogo() {
  const { user } = useAuth()
  const [data, setData] = useState<CatalogData | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [generating, setGenerating] = useState(false)

  const load = useCallback(() => {
    setError('')
    getCatalogData().then(setData).catch(e => setError(e.message))
  }, [])
  useEffect(load, [load])

  const byId = useMemo(() => new Map((data?.products ?? []).map(p => [p.id, p])), [data])
  const used = useMemo(() => new Set((data?.families ?? []).flatMap(f => f.items.map(i => i.productId))), [data])
  const loose = (data?.products ?? []).filter(p => !used.has(p.id))
  const blank = (): Draft => ({ categoryId: data!.categories[0]?.id ?? '', name: '', spec: '', sizeHint: '', badge: '', photoUrl: null, active: true, items: [] })

  const onSaved = (d: Draft) => {
    setDraft(null); load()
    if (user) logAudit({ userId: user.id, userName: user.name, userRole: user.role, action: 'update_product', entity: 'Catálogo', entityId: d.id ?? 'novo', description: `${d.id ? 'Atualizou' : 'Criou'} modelo do catálogo "${d.name}"`, timestamp: new Date().toISOString() })
  }

  return (
    <AdminLayout title="Produtos">
      <div className="p-6 space-y-5 max-w-6xl mx-auto">
        <AbasProdutos />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Modelos do catálogo</h2>
            <p className="text-xs text-slate-500 mt-0.5">Cada modelo é uma foto com todos os tamanhos. O preço vem do cadastro de produtos.</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setGenerating(true)} className="btn-secondary"><BookOpen className="w-4 h-4" /> Gerar catálogo</button>
            <button onClick={() => data && setDraft(blank())} disabled={!data} className="btn-primary"><Plus className="w-4 h-4" /> Novo modelo</button>
          </div>
        </div>

        {error && <div className="card p-4 flex items-center gap-3 text-sm text-red-600"><AlertCircle className="w-4 h-4" /><span className="flex-1">{error}</span><button className="btn-secondary px-3 py-2 text-xs" onClick={load}>Tentar de novo</button></div>}
        {!data && !error && <LoadingSpinner />}

        {data?.categories.map(c => {
          const fams = data.families.filter(f => f.categoryId === c.id)
          if (!fams.length) return null
          return (
            <section key={c.id}>
              <h3 className="text-sm font-bold text-slate-900 mb-2">{c.name}</h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {fams.map(f => (
                  <button key={f.id} onClick={() => setDraft({ ...f, items: f.items.map(i => ({ ...i })) })}
                    className={cn('card p-3 flex items-center gap-3 text-left border-2 hover:border-primary-200 transition-colors', !f.photoUrl && 'border-amber-300', !f.active && 'opacity-60')}>
                    <span className="w-20 h-20 rounded-xl bg-white border border-slate-100 flex items-center justify-center flex-shrink-0 overflow-hidden">
                      {f.photoUrl ? <img src={f.photoUrl} alt="" loading="lazy" className="w-full h-full object-contain" /> : <ImageOff className="w-6 h-6 text-amber-600" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-900">{f.name}</span>
                      {f.spec && <span className="block text-xs text-slate-600">{f.spec}</span>}
                      <span className="block text-xs text-slate-500 mt-0.5">{priceText(f.items, byId)}</span>
                      {(!f.photoUrl || !f.active) && <span className="block text-xs font-semibold text-amber-700 mt-0.5">{!f.active ? 'Fora das páginas de fotos' : 'Sem foto: sai só na tabela'}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )
        })}

        {data && loose.length > 0 && (
          <section>
            <h3 className="text-sm font-bold text-slate-900">Produtos ainda sem modelo</h3>
            <p className="text-xs text-slate-500 mb-2">Já saem na tabela de valores. Para aparecer com foto, crie um modelo e escolha estes produtos.</p>
            <div className="card p-0 divide-y divide-slate-100">
              {loose.map(p => (
                <div key={p.id} className="px-4 py-2.5 flex items-center gap-3 text-sm">
                  <span className="font-mono text-xs text-slate-500 w-10">{p.code}</span>
                  <span className="flex-1 text-slate-900">{p.name}</span>
                  <span className="font-semibold text-slate-900">{formatCurrency(p.price)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {draft && data && <Editor data={data} byId={byId} initial={draft} onClose={() => setDraft(null)} onSaved={onSaved} />}
      {generating && (
        <Modal title="Gerar catálogo" onClose={() => setGenerating(false)}><div className="p-5"><GeradorCatalogo /></div></Modal>
      )}
    </AdminLayout>
  )
}

function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="bg-white rounded-2xl shadow-modal w-full max-w-lg max-h-[90dvh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h2 className="font-bold text-slate-900">{title}</h2>
          <button onClick={onClose} aria-label="Fechar" className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center"><X className="w-4 h-4 text-slate-500" /></button>
        </div>
        <div className="overflow-y-auto flex-1">{children}</div>
        {footer && <div className="px-5 py-4 border-t border-slate-100">{footer}</div>}
      </div>
    </div>
  )
}

function Editor({ data, byId, initial, onClose, onSaved }: {
  data: CatalogData; byId: Map<string, CatalogProduct>; initial: Draft; onClose: () => void; onSaved: (d: Draft) => void
}) {
  const [d, setD] = useState<Draft>(initial)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!file) { setPreview(null); return }
    const u = URL.createObjectURL(file); setPreview(u)
    return () => URL.revokeObjectURL(u)
  }, [file])

  const taken = useMemo(() => new Set(data.families.filter(f => f.id !== d.id).flatMap(f => f.items.map(i => i.productId))), [data, d.id])
  const q = search.trim().toLowerCase()
  const options = q ? data.products.filter(p => !taken.has(p.id) && !d.items.some(i => i.productId === p.id) && (p.name.toLowerCase().includes(q) || p.code.includes(q))).slice(0, 8) : []

  const setItems = (items: Draft['items']) => setD(x => ({ ...x, items }))
  const move = (i: number, to: number) => { const a = [...d.items]; const [r] = a.splice(i, 1); a.splice(to, 0, r); setItems(a) }

  const save = async () => {
    if (!d.name.trim()) { setError('Escreva o nome do modelo.'); return }
    if (!d.items.length) { setError('Escolha pelo menos um produto.'); return }
    if (d.items.some(i => !i.label.trim())) { setError('Preencha o tamanho de todos os produtos.'); return }
    setSaving(true); setError('')
    try {
      const photoUrl = file ? await uploadCatalogPhoto(file) : d.photoUrl
      await saveCatalogFamily({ ...d, photoUrl })
      onSaved(d)
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível salvar.'); setSaving(false) }
  }

  const photo = preview ?? d.photoUrl
  const lbl = 'text-xs font-semibold text-slate-500 block mb-1'
  return (
    <Modal title={d.id ? 'Editar modelo' : 'Novo modelo'} onClose={onClose} footer={
      <div className="space-y-3">
        {error && <p role="alert" className="flex items-center gap-2 text-xs text-red-600 bg-red-50 px-3 py-2 rounded-xl"><AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />{error}</p>}
        <div className="flex gap-2">
          <button onClick={onClose} className="btn-secondary flex-1">Cancelar</button>
          <button onClick={save} disabled={saving} className="btn-primary flex-1">{saving && <Loader2 className="w-4 h-4 animate-spin" />}{saving ? 'Salvando...' : 'Salvar'}</button>
        </div>
      </div>}>
      <div className="p-5 space-y-4">
        <label className="block rounded-2xl border-2 border-dashed border-slate-200 p-3 cursor-pointer hover:border-primary-300 focus-within:border-primary-400">
          <span className="h-44 flex items-center justify-center">
            {photo ? <img src={photo} alt="Foto do modelo" className="max-h-full max-w-full object-contain" /> : <span className="text-sm text-slate-500 text-center">Sem foto.<br />Use fundo branco e boa luz.</span>}
          </span>
          <span className="mt-2 flex items-center justify-center gap-2 text-sm font-semibold text-primary-600"><Upload className="w-4 h-4" />{photo ? 'Trocar foto' : 'Enviar foto'}</span>
          <input type="file" accept="image/*" className="sr-only" onChange={e => { setFile(e.target.files?.[0] ?? null); e.target.value = '' }} />
        </label>
        <div><label className={lbl} htmlFor="m-nome">Nome *</label><input id="m-nome" className="input" value={d.name} onChange={e => setD({ ...d, name: e.target.value })} placeholder="Ex.: Peitoral Poliéster em X" /></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl} htmlFor="m-cat">Categoria</label><select id="m-cat" className="input" value={d.categoryId} onChange={e => setD({ ...d, categoryId: e.target.value })}>{data.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div><label className={lbl} htmlFor="m-spec">Detalhe</label><input id="m-spec" className="input" value={d.spec ?? ''} onChange={e => setD({ ...d, spec: e.target.value })} placeholder="Ex.: Fita 15 mm" /></div>
          <div><label className={lbl} htmlFor="m-porte">Indicação</label><input id="m-porte" className="input" value={d.sizeHint ?? ''} onChange={e => setD({ ...d, sizeHint: e.target.value })} placeholder="Ex.: Raças pequenas" /></div>
          <div><label className={lbl} htmlFor="m-selo">Selo vermelho</label><input id="m-selo" className="input" value={d.badge ?? ''} onChange={e => setD({ ...d, badge: e.target.value })} placeholder="Ex.: Novidade" /></div>
        </div>
        <div>
          <p className={lbl}>Produtos e tamanhos *</p>
          <div className="space-y-2">
            {d.items.map((it, i) => {
              const p = byId.get(it.productId)
              return (
                <div key={it.productId} className="flex items-center gap-2">
                  <input aria-label={`Tamanho de ${p?.name ?? 'produto'}`} className="input w-28 px-3 py-2" value={it.label} placeholder="Tamanho" onChange={e => setItems(d.items.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} />
                  <span className="flex-1 min-w-0 text-xs text-slate-600"><span className="block truncate">{p ? p.name : 'Produto desativado ou oculto'}</span>{p && <b className="text-slate-900">{formatCurrency(p.price)}</b>}</span>
                  <button aria-label="Subir" disabled={i === 0} onClick={() => move(i, i - 1)} className="p-1.5 text-slate-500 disabled:opacity-30"><ArrowUp className="w-4 h-4" /></button>
                  <button aria-label="Descer" disabled={i === d.items.length - 1} onClick={() => move(i, i + 1)} className="p-1.5 text-slate-500 disabled:opacity-30"><ArrowDown className="w-4 h-4" /></button>
                  <button aria-label="Tirar do modelo" onClick={() => setItems(d.items.filter((_, j) => j !== i))} className="p-1.5 text-slate-500 hover:text-red-600"><X className="w-4 h-4" /></button>
                </div>
              )
            })}
          </div>
          <div className="relative mt-3">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input aria-label="Adicionar produto" className="input pl-10" placeholder="Adicionar produto por nome ou código" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          {q && <div className="mt-1 rounded-xl border border-slate-200 divide-y divide-slate-100">
            {options.map(p => <button key={p.id} onClick={() => { setItems([...d.items, { productId: p.id, label: '' }]); setSearch('') }} className="w-full text-left px-3 py-2.5 text-sm hover:bg-slate-50"><span className="font-mono text-xs text-slate-500 mr-2">{p.code}</span>{p.name}</button>)}
            {!options.length && <p className="px-3 py-2.5 text-sm text-slate-500">Nenhum produto livre com esse nome.</p>}
          </div>}
        </div>
        <label className="flex items-center gap-3 text-sm text-slate-900 cursor-pointer"><input type="checkbox" className="w-5 h-5 accent-primary-600" checked={d.active} onChange={e => setD({ ...d, active: e.target.checked })} />Mostrar nas páginas de fotos</label>
      </div>
    </Modal>
  )
}
