import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, Check, AlertCircle, Loader2 } from 'lucide-react'
import { LoadingSpinner } from '@/components/shared/LoadingState'
import { baixarPagina, gravarEstado, lerEstado, linksDosArquivos, listarMateriais, type Publico } from '@/services/central'
import { comPonte, type MensagemCentral } from '@/services/centralPonte'

type Props = {
  arquivo: string            // caminho no bucket, ex.: admin/central.html
  pagina: string             // nome usado para guardar o que foi preenchido
  dono: string               // 'empresa' ou o id do representante
  pastas: Publico[]
  titulo: string
  voltar: { para: string; texto: string }
  /** Traduz pag:nome para uma rota do app */
  rotaDaPagina: (nome: string) => string | null
  /** Ajusta app:/caminho para quem está vendo (o administrador abre a área do representante) */
  rotaDoApp?: (caminho: string) => string
  acoes?: React.ReactNode
}

export default function VisorCentral({ arquivo, pagina, dono, pastas, titulo, voltar, rotaDaPagina, rotaDoApp, acoes }: Props) {
  const navigate = useNavigate()
  const secao = useLocation().hash.slice(1)
  const secaoRef = useRef(secao)
  secaoRef.current = secao
  const quadro = useRef<HTMLIFrameElement>(null)
  const [src, setSrc] = useState('')
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [gravacao, setGravacao] = useState<'' | 'salvando' | 'salvo' | 'erro'>('')
  const versao = useRef<string | null>(null)
  const pendente = useRef<Record<string, string> | null>(null)
  const relogio = useRef<ReturnType<typeof setTimeout>>()
  const gravando = useRef(false)
  const pastasTxt = pastas.join()

  const abrir = useCallback(async () => {
    setErro('')
    try {
      const [html, estado, arquivos, materiais] = await Promise.all([
        baixarPagina(arquivo), lerEstado(pagina, dono), linksDosArquivos(pastasTxt.split(',') as Publico[]), listarMateriais(),
      ])
      versao.current = estado.versao
      pendente.current = null
      const pronto = comPonte(html, {
        dados: estado.dados, arquivos, secao: secaoRef.current,
        materiais: materiais.map(m => ({ id: m.id, titulo: m.title, nota: m.note, publico: m.audience, href: m.link ?? `arq:${m.file_path}` })),
      })
      setSrc(URL.createObjectURL(new Blob([pronto], { type: 'text/html;charset=utf-8' })))
    } catch (e) { setErro((e as Error).message) }
  }, [arquivo, pagina, dono, pastasTxt])

  // Voltar e avançar do navegador trocam a seção dentro da página
  useEffect(() => { quadro.current?.contentWindow?.postMessage({ secao }, '*') }, [secao])

  useEffect(() => { setSrc(''); setGravacao(''); void abrir() }, [abrir])
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src])

  const gravar = useCallback(async () => {
    clearTimeout(relogio.current)
    if (gravando.current || !pendente.current) return
    gravando.current = true
    const dados = pendente.current
    pendente.current = null
    try {
      const v = await gravarEstado(pagina, dono, dados, versao.current)
      if (v) { versao.current = v; setGravacao(pendente.current ? 'salvando' : 'salvo') }
      else {
        setAviso('Isto foi mudado em outro aparelho. Abri a versão mais nova: confira a sua última marcação.')
        setGravacao('')
        await abrir()
      }
    } catch {
      pendente.current = pendente.current ?? dados
      setGravacao('erro')
      gravando.current = false
      return
    }
    gravando.current = false
    if (pendente.current) void gravar()
  }, [pagina, dono, abrir])

  // Mensagens da página
  useEffect(() => {
    const ouvir = (e: MessageEvent) => {
      if (!quadro.current || e.source !== quadro.current.contentWindow || e.data?.central !== 1) return
      const m = e.data as MensagemCentral
      if (m.tipo === 'salvar') {
        pendente.current = m.dados
        setGravacao('salvando')
        clearTimeout(relogio.current)
        relogio.current = setTimeout(() => void gravar(), 700)
      } else if (m.tipo === 'secao') {
        const h = String(m.hash)
        if (/^[\w-]{0,40}$/.test(h)) { sessionStorage.setItem(`central-secao-${pagina}`, h); navigate('#' + h) }
      } else if (m.tipo === 'ir') {
        const para = String(m.para)
        if (/^tel:\+?\d+$/.test(para)) window.location.href = para
        else if (para.startsWith('app:/') && !para.startsWith('app://')) navigate(rotaDoApp ? rotaDoApp(para.slice(4)) : para.slice(4))
        else if (para.startsWith('pag:')) { const r = rotaDaPagina(para.slice(4)); if (r) navigate(r) }
      }
    }
    window.addEventListener('message', ouvir)
    return () => window.removeEventListener('message', ouvir)
  }, [gravar, navigate, rotaDaPagina, rotaDoApp, pagina])

  // Ao sair ou esconder a tela, grava o que falta. Ao voltar, confere se mudou em outro aparelho e renova os links.
  useEffect(() => {
    let ultima = Date.now()
    const aoMudar = async () => {
      if (document.visibilityState === 'hidden') { void gravar(); return }
      if (pendente.current || gravando.current) return
      try {
        const e = await lerEstado(pagina, dono)
        if (pendente.current || gravando.current) return
        if (e.versao && e.versao !== versao.current) { await abrir(); return }
        if (Date.now() - ultima > 3600_000) {
          ultima = Date.now()
          quadro.current?.contentWindow?.postMessage({ arquivos: await linksDosArquivos(pastasTxt.split(',') as Publico[]) }, '*')
        }
      } catch { /* sem internet: tenta na próxima vez */ }
    }
    document.addEventListener('visibilitychange', aoMudar)
    return () => { document.removeEventListener('visibilitychange', aoMudar); void gravar() }
  }, [pagina, dono, pastasTxt, abrir, gravar])

  return (
    <div className="h-dvh flex flex-col bg-white">
      <header className="flex items-center gap-2 px-3 py-1.5 border-b border-slate-200 bg-white safe-top flex-shrink-0">
        <button onClick={() => navigate(voltar.para)} className="min-h-[44px] px-2 flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-slate-900 rounded-lg">
          <ArrowLeft className="w-4 h-4" /> {voltar.texto}
        </button>
        <h1 className="flex-1 min-w-0 truncate text-sm text-slate-500">{titulo}</h1>
        <span role="status" className="text-xs font-medium flex items-center gap-1 text-slate-500">
          {gravacao === 'salvando' && <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Salvando</>}
          {gravacao === 'salvo' && <><Check className="w-3.5 h-3.5 text-green-700" /> Salvo</>}
        </span>
        {gravacao === 'erro' && <button onClick={() => { setGravacao('salvando'); void gravar() }} className="min-h-[44px] px-2 text-xs font-semibold text-red-700 underline">Não salvou. Tentar de novo</button>}
        {acoes}
      </header>
      {aviso && <p className="px-4 py-2 text-sm bg-amber-50 text-amber-900 flex items-center gap-3"><span className="flex-1">{aviso}</span><button className="font-semibold underline min-h-[44px]" onClick={() => setAviso('')}>Entendi</button></p>}
      {erro ? (
        <div className="m-auto p-6 text-center space-y-3 max-w-sm">
          <AlertCircle className="w-6 h-6 text-red-600 mx-auto" /><p className="text-sm text-slate-700">{erro}</p>
          <button className="btn-primary mx-auto" onClick={() => void abrir()}>Tentar de novo</button>
        </div>
      ) : src ? (
        <iframe ref={quadro} key={src} src={src} title={titulo} className="flex-1 w-full border-0"
          sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox" allow="clipboard-write *" />
      ) : <div className="m-auto"><LoadingSpinner /></div>}
    </div>
  )
}
