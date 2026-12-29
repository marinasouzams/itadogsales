import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookOpen, ChevronRight, Package, Search, X } from 'lucide-react'
import RepLayout from '@/layouts/RepLayout'
import { getCatalogData, type CatalogData } from '@/services/catalogo'
import { getProducts } from '@/services/db'
import { cn, formatCurrency, normalizeSearch } from '@/utils'

interface Size { id: string; label: string; code: string; price: number }
interface Model { id: string; categoryId: string; name: string; spec?: string | null; photo?: string | null; sizes: Size[]; search: string }

const OTHERS = 'outros'

/** Junta os tamanhos por modelo do catálogo; o que não tem modelo aparece sozinho em "Outros". */
function buildModels(data: CatalogData, photos: Map<string, string | undefined>): Model[] {
  const byId = new Map(data.products.map(p => [p.id, p]))
  const used = new Set<string>()
  const models: Model[] = []
  for (const c of data.categories) for (const f of data.families) {
    if (f.categoryId !== c.id || !f.active) continue
    const products = f.items.flatMap(i => { const p = byId.get(i.productId); return p ? [{ ...p, label: i.label }] : [] })
    if (!products.length) continue
    products.forEach(p => used.add(p.id))
    models.push({
      id: f.id, categoryId: c.id, name: f.name, spec: f.spec, photo: f.photoUrl,
      sizes: products.map(p => ({ id: p.id, label: p.label, code: p.code, price: p.price })),
      search: normalizeSearch([c.name, f.name, f.spec ?? '', ...products.flatMap(p => [p.code, p.name])].join(' ')),
    })
  }
  for (const p of data.products) if (!used.has(p.id)) models.push({
    id: p.id, categoryId: OTHERS, name: p.name, photo: photos.get(p.id),
    sizes: [{ id: p.id, label: 'Único', code: p.code, price: p.price }],
    search: normalizeSearch(`${p.code} ${p.name}`),
  })
  return models
}

export default function RepProdutos() {
  const navigate = useNavigate()
  const [data, setData] = useState<CatalogData | null>(null)
  const [photos, setPhotos] = useState<Map<string, string | undefined>>(new Map())
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [zoom, setZoom] = useState<Model | null>(null)

  const load = useCallback(async () => {
    setError('')
    try {
      const [d, products] = await Promise.all([getCatalogData(), getProducts().catch(() => [])])
      setPhotos(new Map(products.map(p => [p.id, p.image])))
      setData(d)
    } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível carregar os produtos.') }
  }, [])

  useEffect(() => { window.scrollTo(0, 0); load() }, [load])
  useEffect(() => {
    if (!zoom) return
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setZoom(null) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [zoom])

  const models = useMemo(() => data ? buildModels(data, photos) : [], [data, photos])
  const categories = useMemo(() => {
    const list = (data?.categories ?? []).filter(c => models.some(m => m.categoryId === c.id)).map(c => ({ id: c.id, name: c.name }))
    return models.some(m => m.categoryId === OTHERS) ? [...list, { id: OTHERS, name: 'Outros' }] : list
  }, [data, models])

  const words = normalizeSearch(search).split(/\s+/).filter(Boolean)
  const shown = models.filter(m => (!category || m.categoryId === category) && words.every(w => m.search.includes(w)))

  return (
    <RepLayout title="Produtos" showBack>
      <div className="px-4 py-4 max-w-5xl mx-auto space-y-4">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} aria-label="Buscar produto"
            placeholder="Buscar por nome ou código" className="input pl-10" />
        </div>

        {categories.length > 0 && (
          <div className="flex gap-2 overflow-x-auto -mx-4 px-4 pb-1">
            {[{ id: '', name: 'Todos' }, ...categories].map(c => (
              <button key={c.id} onClick={() => setCategory(c.id)} aria-pressed={category === c.id}
                className={cn('px-3.5 py-2 rounded-full text-xs font-semibold border whitespace-nowrap flex-shrink-0 transition-colors',
                  category === c.id ? 'bg-primary-600 text-white border-primary-600' : 'bg-white border-slate-200 text-slate-600')}>
                {c.name}
              </button>
            ))}
          </div>
        )}

        {error ? (
          <div className="card p-6 text-center space-y-3">
            <p className="text-sm text-slate-600">{error}</p>
            <button onClick={load} className="btn-secondary px-4 py-2">Tentar de novo</button>
          </div>
        ) : !data ? (
          <p className="text-center py-16 text-sm text-slate-500">Carregando produtos...</p>
        ) : shown.length === 0 ? (
          <div className="text-center py-16 text-slate-500">
            <Package className="w-10 h-10 mx-auto mb-2 text-slate-300" />
            <p className="text-sm">Nenhum produto encontrado</p>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 items-start">
            {shown.map(m => (
              <article key={m.id} className="card p-3 flex gap-3">
                {m.photo ? (
                  <button onClick={() => setZoom(m)} aria-label={`Ampliar foto: ${m.name}`}
                    className="w-28 h-28 rounded-xl border border-slate-100 bg-white overflow-hidden flex-shrink-0">
                    <img src={m.photo} alt="" loading="lazy" className="w-full h-full object-contain" />
                  </button>
                ) : (
                  <span className="w-28 h-28 rounded-xl bg-slate-100 flex flex-col items-center justify-center gap-1 flex-shrink-0 text-slate-400">
                    <Package className="w-7 h-7" /><span className="text-[10px]">Sem foto</span>
                  </span>
                )}
                <div className="flex-1 min-w-0">
                  <h2 className="text-sm font-semibold text-slate-900 leading-snug">{m.name}</h2>
                  {m.spec && <p className="text-xs text-slate-500 mt-0.5">{m.spec}</p>}
                  <ul className="mt-2 divide-y divide-slate-100">
                    {m.sizes.map(s => (
                      <li key={s.id} className="flex items-baseline gap-2 py-1.5">
                        <span className="text-sm font-semibold text-slate-800">{s.label}</span>
                        <span className="text-[11px] text-slate-500 flex-1">cód. {s.code}</span>
                        <span className="text-sm font-bold text-primary-700 whitespace-nowrap">{formatCurrency(s.price)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </article>
            ))}
          </div>
        )}

        {data && !error && (
          <button onClick={() => navigate('/rep/catalogo')} className="w-full card p-4 flex items-center gap-3 text-left">
            <BookOpen className="w-5 h-5 text-primary-600" />
            <span className="flex-1 text-sm font-semibold text-slate-800">Enviar catálogo em PDF ao cliente</span>
            <ChevronRight className="w-4 h-4 text-slate-400" />
          </button>
        )}
      </div>

      {zoom?.photo && (
        <div role="dialog" aria-modal="true" aria-label={zoom.name} onClick={() => setZoom(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-3 w-full max-w-lg">
            <div className="flex items-center justify-between gap-3 mb-2">
              <p className="text-sm font-semibold text-slate-900">{zoom.name}</p>
              <button autoFocus onClick={() => setZoom(null)} aria-label="Fechar" className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-slate-100 flex-shrink-0"><X className="w-5 h-5" /></button>
            </div>
            <img src={zoom.photo} alt={zoom.name} className="w-full max-h-[70vh] object-contain" />
          </div>
        </div>
      )}
    </RepLayout>
  )
}
