// Ponte entre as páginas da central e o app.
// Cada página roda num iframe isolado (sem acesso ao login nem aos dados do app) e só conversa por mensagens:
//   - o que ela salvaria no navegador (localStorage) vem para cá e vai para o banco;
//   - arq:pasta/arquivo.pdf  vira um link temporário do arquivo privado;
//   - pag:nome               abre outra página da central;
//   - app:/caminho           abre uma tela do sistema.
export type Ponte = {
  dados: Record<string, string>
  arquivos: Record<string, string>
  /** Seção aberta. O iframe isolado não muda o próprio endereço, então a seção fica aqui e no endereço do app */
  secao: string
  materiais: { id: string; titulo: string; nota: string; publico: 'admin' | 'rep'; href: string }[]
}

export type MensagemCentral =
  | { central: 1; tipo: 'salvar'; dados: Record<string, string> }
  | { central: 1; tipo: 'ir'; para: string }
  | { central: 1; tipo: 'secao'; hash: string }

// Roda dentro do iframe: precisa ser autossuficiente
function ponte(C: Ponte) {
  const avisa = (m: object) => parent.postMessage({ central: 1, ...m }, '*')
  const D = C.dados
  const ls = {
    getItem: (k: string) => (Object.prototype.hasOwnProperty.call(D, k) ? D[k] : null),
    setItem: (k: string, v: string) => { D[k] = String(v); avisa({ tipo: 'salvar', dados: D }) },
    removeItem: (k: string) => { delete D[k]; avisa({ tipo: 'salvar', dados: D }) },
    clear: () => { for (const k of Object.keys(D)) delete D[k]; avisa({ tipo: 'salvar', dados: D }) },
    key: (i: number) => Object.keys(D)[i] ?? null,
    get length() { return Object.keys(D).length },
  }
  Object.defineProperty(window, 'localStorage', { value: ls, configurable: true })
  ;(window as unknown as { CENTRAL: Ponte }).CENTRAL = C

  const liga = () => document.querySelectorAll<HTMLAnchorElement>('a[href^="arq:"],a[data-arq]').forEach(a => {
    if (!a.dataset.arq) a.dataset.arq = a.getAttribute('href')!.slice(4)
    const url = C.arquivos[a.dataset.arq]
    if (url && a.getAttribute('href') !== url) { a.href = url; a.target = '_blank'; a.rel = 'noopener' }
  })
  new MutationObserver(liga).observe(document, { childList: true, subtree: true })
  const vai = (secao: string, avisar = true) => {
    if (avisar && secao !== C.secao) avisa({ tipo: 'secao', hash: secao })
    C.secao = secao
    dispatchEvent(new Event('central:secao'))
    document.getElementById(secao)?.scrollIntoView()
  }
  ;(window as unknown as { irPara: (s: string) => void }).irPara = s => vai(s)
  addEventListener('message', e => {
    if (e.source !== parent) return
    if (e.data?.arquivos) { C.arquivos = e.data.arquivos; liga() }
    if (typeof e.data?.secao === 'string' && e.data.secao !== C.secao) vai(e.data.secao, false)
  })
  document.addEventListener('click', e => {
    const h = (e.target as Element).closest?.('a')?.getAttribute('href') ?? ''
    if (h.startsWith('#')) { e.preventDefault(); vai(h.slice(1)) }
    else if (/^(pag|app|tel):/.test(h)) { e.preventDefault(); avisa({ tipo: 'ir', para: h }) }
    else if (h.startsWith('arq:')) { e.preventDefault(); alert('Este arquivo ainda não foi enviado para o sistema.') }
  }, true)
}

const json = (o: unknown) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

export function comPonte(html: string, dados: Ponte) {
  const s = `<script>(${ponte.toString()})(${json(dados)})</script>`
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + s) : s + html
}
