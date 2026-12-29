import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Trash2, Loader2 } from 'lucide-react'
import AdminLayout from '@/layouts/AdminLayout'
import { LoadingSpinner } from '@/components/shared/LoadingState'
import { getUsers } from '@/services/db'
import {
  acessosLiberados, apagarMaterial, criarMaterial, lerEstado, listarMateriais, mudarAcesso, publicarArquivo,
  type Material, type Publico,
} from '@/services/central'
import type { User } from '@/types'
import { cn } from '@/utils'

const marcados = (d: Record<string, string>) => {
  try { return Object.values(JSON.parse(d['itadog-treino-v1'] ?? '{}')).filter(Boolean).length } catch { return 0 }
}

export default function CentralArquivos() {
  const [reps, setReps] = useState<(User & { treino: number })[] | null>(null)
  const [livres, setLivres] = useState<string[]>([])
  const [mats, setMats] = useState<Material[]>([])
  const [msg, setMsg] = useState<{ t: string; erro?: boolean } | null>(null)
  const [ocupado, setOcupado] = useState('')
  const [tipo, setTipo] = useState<'arquivo' | 'link'>('arquivo')
  const [form, setForm] = useState({ title: '', note: '', link: '', audience: '' as Publico | '' })
  const [file, setFile] = useState<File | null>(null)

  const carregar = useCallback(async () => {
    try {
      const [us, ac, ms] = await Promise.all([getUsers(), acessosLiberados(), listarMateriais()])
      const rs = us.filter(u => u.role === 'rep' && u.active)
      setReps(await Promise.all(rs.map(async r => ({ ...r, treino: ac.includes(r.id) ? marcados((await lerEstado('area', r.id)).dados) : 0 }))))
      setLivres(ac); setMats(ms)
    } catch (e) { setReps([]); setMsg({ t: (e as Error).message, erro: true }) }
  }, [])
  useEffect(() => { void carregar() }, [carregar])

  const faz = async (id: string, f: () => Promise<void>, ok: string) => {
    setOcupado(id); setMsg(null)
    try { await f(); setMsg({ t: ok }) } catch (e) { setMsg({ t: (e as Error).message, erro: true }) }
    await carregar(); setOcupado('')
  }

  const enviar = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const el = e.currentTarget
    if (!form.audience || (tipo === 'arquivo' && !file)) return
    const audience = form.audience
    void faz('novo', async () => {
      await criarMaterial({ title: form.title.trim(), note: form.note.trim(), audience, link: form.link.trim(), file: tipo === 'arquivo' ? file! : undefined })
      setForm({ title: '', note: '', link: '', audience: '' }); setFile(null); el.reset()
    }, 'Material adicionado')
  }

  const publicar = async (fs: FileList | null) => {
    if (!fs?.length) return
    const lista = Array.from(fs)
    await faz('publicar', async () => { for (const f of lista) await publicarArquivo(f) }, `${lista.length} arquivo${lista.length > 1 ? 's' : ''} no ar`)
  }

  return (
    <AdminLayout title="Arquivos e acessos da Central">
      <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-8">
        <Link to="/admin/central" className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary-600 min-h-[44px]"><ArrowLeft className="w-4 h-4" /> Central</Link>
        {msg && <p role="status" className={cn('rounded-xl px-4 py-3 text-sm font-medium', msg.erro ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-800')}>{msg.t}</p>}

        <section>
          <h2 className="text-lg font-bold text-slate-900">Quem abre a área do representante</h2>
          <p className="text-sm text-slate-600 mt-1">Só quem você liberar vê o botão “Minha área” no início do sistema.</p>
          {!reps ? <LoadingSpinner /> : reps.length === 0 ? <p className="text-sm text-slate-500 mt-3">Nenhum representante cadastrado.</p> : (
            <ul className="mt-3 divide-y divide-slate-200 border-y border-slate-200">
              {reps.map(r => {
                const on = livres.includes(r.id)
                return (
                  <li key={r.id} className="flex items-center gap-3 py-3">
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold text-slate-900">{r.name}</span>
                      <span className="block text-sm text-slate-500">{on ? `Liberado. ${r.treino} ${r.treino === 1 ? 'item' : 'itens'} do treinamento marcados` : 'Sem acesso'}</span>
                    </span>
                    <button disabled={!!ocupado} className={on ? 'btn-secondary' : 'btn-primary'}
                      onClick={() => void faz(r.id, () => mudarAcesso(r.id, !on), on ? `${r.name} não abre mais a área` : `${r.name} já pode abrir a área`)}>
                      {ocupado === r.id && <Loader2 className="w-4 h-4 animate-spin" />}{on ? 'Tirar acesso' : 'Liberar'}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section>
          <h2 className="text-lg font-bold text-slate-900">Adicionar material</h2>
          <form onSubmit={enviar} className="mt-3 space-y-4">
            <div className="flex gap-2">
              {(['arquivo', 'link'] as const).map(t => (
                <button key={t} type="button" aria-pressed={tipo === t} onClick={() => setTipo(t)}
                  className={cn('min-h-[44px] px-4 rounded-xl text-sm font-semibold border', tipo === t ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300')}>
                  {t === 'arquivo' ? 'Arquivo' : 'Link'}
                </button>
              ))}
            </div>
            <label className="block text-sm font-medium text-slate-700">Nome<input className="input mt-1" required maxLength={120} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
            <label className="block text-sm font-medium text-slate-700">Explicação curta (se quiser)<input className="input mt-1" maxLength={300} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
            {tipo === 'arquivo'
              ? <label className="block text-sm font-medium text-slate-700">Arquivo, até 25 MB<input type="file" required className="block mt-1 w-full text-sm" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
              : <label className="block text-sm font-medium text-slate-700">Endereço<input type="url" required pattern="https?://.+" placeholder="https://" className="input mt-1" value={form.link} onChange={e => setForm({ ...form, link: e.target.value })} /></label>}
            <fieldset>
              <legend className="text-sm font-medium text-slate-700">Quem vê</legend>
              <div className="flex flex-wrap gap-x-6">
                {([['admin', 'Só você'], ['rep', 'Você e o representante']] as const).map(([v, t]) => (
                  <label key={v} className="flex items-center gap-2 min-h-[44px] text-sm text-slate-800"><input type="radio" name="quem" required checked={form.audience === v} onChange={() => setForm({ ...form, audience: v })} className="w-5 h-5" />{t}</label>
                ))}
              </div>
            </fieldset>
            <button className="btn-primary" disabled={!!ocupado}>{ocupado === 'novo' && <Loader2 className="w-4 h-4 animate-spin" />}Adicionar</button>
          </form>
          {mats.length > 0 && (
            <ul className="mt-5 divide-y divide-slate-200 border-y border-slate-200">
              {mats.map(m => (
                <li key={m.id} className="flex items-center gap-3 py-2">
                  <span className="flex-1 min-w-0"><span className="block font-semibold text-slate-900 truncate">{m.title}</span><span className="block text-sm text-slate-500">{m.audience === 'rep' ? 'Você e o representante' : 'Só você'}</span></span>
                  <button aria-label={`Apagar ${m.title}`} disabled={!!ocupado} className="w-11 h-11 flex items-center justify-center rounded-xl text-slate-500 hover:text-red-600 hover:bg-red-50"
                    onClick={() => { if (window.confirm(`Apagar “${m.title}”? Não dá para desfazer.`)) void faz(m.id, () => apagarMaterial(m), 'Material apagado') }}><Trash2 className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="text-lg font-bold text-slate-900">Atualizar as páginas da Central</h2>
          <p className="text-sm text-slate-600 mt-1">Use quando o Claude preparar uma versão nova. Escolha os arquivos da pasta que ele indicar. O que você marcou continua salvo.</p>
          <label className="block mt-3 text-sm font-medium text-slate-700">Arquivos da versão nova
            <input id="central-publicar" type="file" multiple disabled={!!ocupado} className="block mt-1 w-full text-sm" onChange={e => { const el = e.currentTarget; void publicar(el.files).then(() => { el.value = '' }) }} />
          </label>
          {ocupado === 'publicar' && <p className="text-sm text-slate-600 mt-2 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Enviando</p>}
        </section>
      </div>
    </AdminLayout>
  )
}
