import jsPDF from 'jspdf'
import type { CatalogData, CatalogFamily, CatalogKit, CatalogProduct } from './catalogo'

// ══════════════════════════════════════════════════════════════════
// PDF DO CATÁLOGO — A4, 2 produtos por página, foto grande.
// Layout aprovado em 29/12/2026.
// ══════════════════════════════════════════════════════════════════

export type CatalogMode = 'com_precos' | 'sem_precos' | 'tabela'
export interface CatalogOptions {
  mode: CatalogMode
  categoryIds: string[]
  kits: boolean
  repName: string
  repPhone: string
}

type RGB = [number, number, number]
const NAVY: RGB = [8, 41, 86], NAVY2: RGB = [31, 61, 99], MID: RGB = [77, 100, 127], BODY: RGB = [44, 70, 104]
const LINE: RGB = [217, 227, 238], CHIP: RGB = [234, 243, 250], RED: RGB = [214, 28, 36], WHITE: RGB = [255, 255, 255]
const W = 210, H = 297, M = 14
const PT = 0.3528 // pt → mm
type Weight = 500 | 600 | 700 | 800 | 900

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ')
const num = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const cod = (p: CatalogProduct) => p.code.padStart(3, '0')

// ── arquivos (guardados na memória enquanto o app está aberto) ─────
const cache = new Map<string, Promise<Uint8Array>>()
function bytes(url: string): Promise<Uint8Array> {
  let p = cache.get(url)
  if (!p) {
    p = fetch(url).then(async r => {
      // A hospedagem devolve a página inicial (html) quando um arquivo não existe
      if (!r.ok || (r.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`Arquivo não encontrado: ${url}`)
      return new Uint8Array(await r.arrayBuffer())
    })
    cache.set(url, p)
    p.catch(() => cache.delete(url))
  }
  return p
}
function toBase64(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

interface Item { label: string; p: CatalogProduct }
interface Family extends Omit<CatalogFamily, 'items'> { items: Item[] }

export interface CatalogResult { blob: Blob; pages: number; missingPhotos: string[] }

export async function buildCatalogPdf(data: CatalogData, opt: CatalogOptions): Promise<CatalogResult> {
  const byId = new Map(data.products.map(p => [p.id, p]))
  // Produto desativado sai sozinho; modelo sem nenhum produto ativo também
  const families: Family[] = data.families
    .map(f => ({ ...f, items: f.items.flatMap(i => { const p = byId.get(i.productId); return p ? [{ label: i.label, p }] : [] }) }))
    .filter(f => f.items.length > 0)
  const allCats = data.categories.map(c => ({ ...c, families: families.filter(f => f.categoryId === c.id) })).filter(c => c.families.length > 0)
  const cats = allCats.filter(c => opt.categoryIds.includes(c.id))
  const full = opt.mode !== 'tabela'
  const prices = opt.mode !== 'sem_precos'
  const date = new Date(data.generatedAt).toLocaleDateString('pt-BR')

  // ── carrega fontes e fotos ──
  const weights: Weight[] = [500, 600, 700, 800, 900]
  const photos = new Map<string, Uint8Array>()
  const missingPhotos: string[] = []
  const withPhoto = full ? cats.flatMap(c => c.families.filter(f => f.active && f.photoUrl)) : []
  const [fonts, cover, logo] = await Promise.all([
    Promise.all(weights.map(w => bytes(`/catalogo/fontes/m${w}.ttf`))),
    full ? bytes('/catalogo/capa.jpg') : null,
    bytes('/catalogo/logo.png'),
    ...withPhoto.map(f => bytes(f.photoUrl!).then(b => { photos.set(f.id, b) }).catch(() => { missingPhotos.push(f.name) })),
  ] as const) as [Uint8Array[], Uint8Array | null, Uint8Array]

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  weights.forEach((w, i) => {
    doc.addFileToVFS(`m${w}.ttf`, toBase64(fonts[i]))
    doc.addFont(`m${w}.ttf`, `m${w}`, 'normal')
  })
  doc.setProperties({ title: `Catálogo ITADOG ${date}` })

  // ── ferramentas de desenho ──
  const style = (w: Weight, pt: number, c: RGB) => { doc.setFont(`m${w}`, 'normal'); doc.setFontSize(pt); doc.setTextColor(...c) }
  const text = (s: string, x: number, y: number, w: Weight, pt: number, c: RGB, align: 'left' | 'right' | 'center' = 'left') => {
    style(w, pt, c); doc.text(s, x, y, { align })
  }
  /** Diminui a letra até caber na largura */
  const fit = (s: string, x: number, y: number, max: number, w: Weight, pt: number, c: RGB, align: 'left' | 'right' = 'left') => {
    style(w, pt, c)
    const tw = doc.getTextWidth(s)
    if (tw > max) doc.setFontSize(pt * max / tw)
    doc.text(s, x, y, { align })
  }
  const wrap = (s: string, w: Weight, pt: number, max: number): string[] => { style(w, pt, NAVY); return doc.splitTextToSize(s, max) as string[] }
  const rect = (x: number, y: number, w: number, h: number, c: RGB, r = 0) => {
    doc.setFillColor(...c)
    if (r) doc.roundedRect(x, y, w, h, r, r, 'F'); else doc.rect(x, y, w, h, 'F')
  }
  const line = (x1: number, y: number, x2: number) => { doc.setDrawColor(...LINE); doc.setLineWidth(0.25); doc.line(x1, y, x2, y) }
  const gradient = (y: number, h: number, a: RGB, b: RGB) => {
    const n = 40
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), c = a.map((v, k) => Math.round(v + (b[k] - v) * t)) as RGB
      rect(0, y + h * i / n, W, h - h * i / n, c)
    }
  }
  const image = (b: Uint8Array, x: number, y: number, w: number, h: number, fmt: 'JPEG' | 'PNG', key: string) => {
    const p = doc.getImageProperties(b)
    const k = Math.min(w / p.width, h / p.height), iw = p.width * k, ih = p.height * k
    doc.addImage(b, fmt, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih, key, 'NONE')
  }

  let pages = 0
  const page = () => { if (pages > 0) doc.addPage(); pages++ }
  const contact = [opt.repName, opt.repPhone].filter(Boolean).join(' · ')
  const footer = () => {
    text('ITADOG Acessórios Pet', M, H - 7, 600, 8, MID)
    text(contact, W / 2, H - 7, 600, 8, MID, 'center')
    text(String(pages), W - M, H - 7, 600, 8, MID, 'right')
  }

  // ── bloco de informações de um produto ──
  // Monta uma lista de pedaços com altura, para centralizar na linha.
  type Piece = { h: number; draw: (y: number) => void }
  const info = (f: Family, x: number, w: number, maxH: number, big: boolean): Piece[] => {
    const out: Piece[] = []
    const add = (h: number, draw: (y: number) => void) => out.push({ h, draw })
    if (f.badge) add(10, y => {
      style(700, 9, WHITE)
      const bw = Math.min(w, doc.getTextWidth(f.badge!) + 7)
      rect(x, y, bw, 7, RED, 2); fit(f.badge!, x + 3.5, y + 4.7, bw - 7, 700, 9, WHITE)
    })
    const tpt = big ? 25 : 18, tl = tpt * PT * 1.14
    // "16 mm" não quebra no meio
    const title = wrap(f.name.replace(/(\d) (mm)/g, '$1\u00a0$2'), 800, tpt, w)
    add(tl * title.length + 1.5, y => title.forEach((l, i) => text(l.replace(/\u00a0/g, ' '), x, y + tl * (i + 0.8), 800, tpt, NAVY)))
    for (const [s, wt, pt, c] of [[f.spec, 600, 11, NAVY], [f.sizeHint, 500, 9.5, MID]] as [string | null | undefined, Weight, number, RGB][]) {
      if (!s) continue
      const ls = wrap(s, wt, pt, w), lh = pt * PT * 1.3
      add(lh * ls.length + 0.8, y => ls.forEach((l, i) => text(l, x, y + lh * (i + 0.8), wt, pt, c)))
    }
    const chips = () => {
      style(700, 10.5, NAVY)
      let cx = 0, cy = 0
      const pos = f.items.map(i => {
        const cw = Math.min(w, doc.getTextWidth(i.label) + 6)
        if (cx > 0 && cx + cw > w) { cx = 0; cy += 9 }
        const r = { l: i.label, x: cx, y: cy, w: cw }
        cx += cw + 1.8
        return r
      })
      add(cy + 7.2 + 3.5, y => pos.forEach(c => {
        rect(x + c.x, y + 3.5 + c.y, c.w, 7.2, CHIP, 2)
        fit(c.l, x + c.x + 3, y + 3.5 + c.y + 4.9, c.w - 6, 700, 10.5, NAVY)
      }))
    }
    const same = f.items.every(i => i.p.price === f.items[0].p.price)
    if (!prices) chips()
    else if (same) {
      add(f.items.length > 1 ? 17 : 13, y => {
        fit(brl(f.items[0].p.price), x, y + 11.5, w, 800, 25, NAVY)
        if (f.items.length > 1) text('em todos os tamanhos', x, y + 16.3, 500, 9.5, MID)
      })
      chips()
    } else {
      const used = out.reduce((s, p) => s + p.h, 0)
      const rh = Math.min(7.2, (maxH - used - 10) / f.items.length), pt = Math.min(11.5, rh * 1.85), tw = big ? 90 : w
      add(3 + rh * f.items.length, y => f.items.forEach((it, i) => {
        const ry = y + 3 + rh * i, v = brl(it.p.price)
        text(v, x + tw, ry + rh * 0.68, 800, pt, NAVY, 'right')
        const vw = doc.getTextWidth(v)
        fit(it.label, x, ry + rh * 0.68, tw - vw - 2, 600, pt, NAVY)
        line(x, ry + rh, x + tw)
      }))
    }
    const cs = f.items.map(i => cod(i.p))
    const ct = cs.length > 4 ? `Cód. ${cs[0]} a ${cs[cs.length - 1]}` : `Cód. ${cs.join(' · ')}`
    add(7, y => fit(ct, x, y + 6, w, 500, 8, MID))
    return out
  }
  const height = (p: Piece[]) => p.reduce((s, i) => s + i.h, 0)
  const draw = (ps: Piece[], y: number) => { for (const p of ps) { p.draw(y); y += p.h } }

  if (full) {
    // ── capa ──
    page()
    doc.addImage(cover!, 'JPEG', 0, 0, W, H, 'capa', 'NONE')
    const lp = doc.getImageProperties(logo)
    doc.addImage(logo, 'PNG', 16, 20, 74, 74 * lp.height / lp.width, 'logo', 'FAST')
    text('Catálogo', 16, 246, 900, 49, WHITE)
    text('de produtos', 16, 263.5, 900, 49, WHITE)
    text(`${prices ? 'Com tabela de valores · ' : ''}${date}`, 16, 275, 600, 13, WHITE)

    // ── sobre ──
    page()
    gradient(0, 38, [63, 93, 130], NAVY2)
    text('Sobre a ItaDog', M, 63, 800, 25, NAVY)
    const para = (s: string, x: number, y: number, max: number, pt: number, lh: number) => wrap(s, 500, pt, max).forEach((l, i) => text(l, x, y + lh * i, 500, pt, BODY))
    para('Indústria com mais de 20 anos de mercado, especializada na fabricação de acessórios para pets. Atendemos agropecuárias, pet shops e distribuidores em todo o Brasil, com foco em qualidade, segurança e parceria de longo prazo.', M, 75, 165, 12.5, 7)
    ;([['Fabricação própria', 'Produzimos internamente, garantindo controle de qualidade e reposição ágil para o lojista.'],
      ['Linha completa', 'Peitorais, guias, coleiras, camas, vestuário e acessórios, tudo em um só fornecedor.'],
      ['Parceria com o lojista', 'Condições comerciais pensadas para revenda, com margem e giro saudáveis.'],
      ['Feito no Brasil', 'Produção nacional, pronta-entrega e atendimento próximo por representante.']]).forEach(([t, s], i) => {
      const x = M + (i % 2) * 97, y = 118 + Math.floor(i / 2) * 34
      text(t, x, y, 800, 13, NAVY); para(s, x, y + 7, 85, 10.5, 5.6)
    })
    rect(M, 187, 182, 33, NAVY, 4)
    ;([['20+', 'anos de mercado'], [String(data.products.length), 'itens de linha'], [String(allCats.length), 'categorias'], ['BR', 'atendimento nacional']]).forEach(([n, l], i) => {
      text(n, M + 9 + i * 42, 204, 800, 25, [169, 212, 242]); text(l, M + 9 + i * 42, 211, 500, 9.5, WHITE)
    })
    footer()

    // ── categorias: 2 produtos por página ──
    cats.map(c => ({ ...c, families: c.families.filter(f => photos.has(f.id)) })).filter(c => c.families.length > 0).forEach((c, ci) => {
      for (let k = 0; k < c.families.length; k += 2) {
        page()
        const pair = c.families.slice(k, k + 2)
        let top = 13
        if (k === 0) {
          top = 43
          gradient(0, 43, [63, 93, 130], NAVY2)
          const desc = c.description ? wrap(c.description, 500, 10.5, 125).slice(0, 2) : []
          const ty = desc.length > 1 ? 18.5 : 21
          fit(c.name, M, ty, 140, 800, 30, WHITE)
          desc.forEach((l, i) => text(l, M, ty + 8.5 + i * 5.3, 500, 10.5, WHITE))
          text(String(ci + 1).padStart(2, '0'), W - M, 28, 900, 54, [92, 122, 160], 'right')
        } else {
          rect(0, 0, W, 13, NAVY2); text(c.name, M, 8, 700, 11, WHITE)
        }
        const y0 = top + 4, area = H - 14 - y0
        if (pair.length === 1) {
          const f = pair[0], ps = info(f, M, 182, 95, true), ih = height(ps)
          image(photos.get(f.id)!, M, y0 + 4, 182, area - ih - 14, 'JPEG', f.id)
          draw(ps, y0 + area - ih - 4)
        } else {
          const rh = area / 2
          pair.forEach((f, i) => {
            const y = y0 + rh * i
            if (i) line(M, y, W - M)
            image(photos.get(f.id)!, M, y + 4, 116, rh - 8, 'JPEG', f.id)
            const ps = info(f, 139, 57, rh - 6, false)
            draw(ps, y + Math.max(2, (rh - height(ps)) / 2))
          })
        }
        footer()
      }
    })
  }

  // ── tabela de valores ──
  const RH = 5.6, CW = 87.5
  type Row = { h: string } | CatalogProduct
  if (prices) {
    const rows: Row[] = []
    for (const c of cats) { rows.push({ h: c.name }); c.families.forEach(f => f.items.forEach(i => rows.push(i.p))) }
    // Produto do sistema que ainda não está em nenhum modelo entra aqui, para nada ficar sem preço
    if (cats.length === allCats.length) {
      const used = new Set(families.flatMap(f => f.items.map(i => i.p.id)))
      const rest = data.products.filter(p => !used.has(p.id)).sort((a, b) => a.code.localeCompare(b.code, 'pt-BR', { numeric: true }))
      if (rest.length) rows.push({ h: 'Outros produtos' }, ...rest)
    }
    const MAX = 43, cols: Row[][] = []
    let col: Row[] = [], cat = ''
    for (const r of rows) {
      const head = 'h' in r
      if (head) cat = r.h
      if (col.length >= MAX || (head && col.length >= MAX - 2)) { cols.push(col); col = head ? [] : [{ h: `${cat} (continuação)` }] }
      col.push(r)
    }
    if (col.length) cols.push(col)
    for (let k = 0; k < cols.length; k += 2) {
      page()
      text('Tabela de valores', M, 21, 800, 25, NAVY)
      text(`Preços por unidade, atualizados em ${date}`, M, 27, 500, 10, MID)
      cols.slice(k, k + 2).forEach((c, i) => {
        const x = M + i * (CW + 7)
        c.forEach((r, j) => {
          const y = 32 + j * RH
          if ('h' in r) { rect(x, y, CW, RH, NAVY); text(r.h, x + 1.5, y + 3.9, 700, 8, WHITE); return }
          text(cod(r), x + 1, y + 3.9, 500, 7.4, MID)
          fit(r.name, x + 9.5, y + 3.9, CW - 9.5 - 14, 600, 7.4, NAVY)
          text(num(r.price), x + CW - 1, y + 3.9, 800, 7.4, NAVY, 'right')
          line(x, y + RH, x + CW)
        })
      })
      footer()
    }
  }

  // ── kits ──
  const kitPage = (k: CatalogKit) => {
    const it = k.items.flatMap(i => { const p = byId.get(i.productId); return p ? [{ p, q: i.qty }] : [] })
    if (!it.length) return
    const cents = (i: { p: CatalogProduct; q: number }) => Math.round(i.p.price * i.q * 100)
    const sub = it.reduce((s, i) => s + cents(i), 0), disc = Math.round(sub * k.discountPercent / 100), tot = sub - disc
    page()
    text(k.name, M, 21, 800, 25, NAVY)
    text(`${it.length} itens, ${it.reduce((s, i) => s + i.q, 0)} peças`, M, 27, 500, 10, MID)
    const half = Math.ceil(it.length / 2), rh = Math.min(RH, 200 / (half + 1))
    ;[it.slice(0, half), it.slice(half)].forEach((c, i) => {
      const x = M + i * (CW + 7)
      rect(x, 32, CW, rh, NAVY)
      const hy = 32 + rh * 0.7
      text('Cód.', x + 1, hy, 700, 7, WHITE); text('Produto', x + 9.5, hy, 700, 7, WHITE)
      text('Qtd.', x + CW - 16, hy, 700, 7, WHITE, 'center'); text('Total', x + CW - 1, hy, 700, 7, WHITE, 'right')
      c.forEach((r, j) => {
        const y = 32 + rh * (j + 1), by = y + rh * 0.7
        text(cod(r.p), x + 1, by, 500, 7, MID)
        fit(r.p.name, x + 9.5, by, CW - 9.5 - 20, 600, 7, NAVY)
        text(String(r.q), x + CW - 16, by, 600, 7, NAVY, 'center')
        text(num(cents(r) / 100), x + CW - 1, by, 800, 7, NAVY, 'right')
        line(x, y + rh, x + CW)
      })
    })
    const y = 32 + rh * (half + 1) + 11, n = k.installmentDays.length, x2 = M + CW + 7
    if (n) {
      text('Condições de pagamento', M, y, 800, 10.5, NAVY)
      const base = Math.floor(tot / n)
      k.installmentDays.forEach((d, i) => {
        text(`${d} dias`, M, y + 7 * (i + 1), 500, 10, NAVY)
        text(brl((i === n - 1 ? tot - base * (n - 1) : base) / 100), M + CW, y + 7 * (i + 1), 700, 10, NAVY, 'right')
      })
    }
    text('Subtotal', x2, y, 500, 10, NAVY); text(brl(sub / 100), x2 + CW, y, 700, 10, NAVY, 'right')
    if (disc) { text(`Desconto de ${num(k.discountPercent).replace(/,?0+$/, '')}%`, x2, y + 7, 500, 10, NAVY); text(brl(disc / 100), x2 + CW, y + 7, 700, 10, NAVY, 'right') }
    rect(x2, y + 11, CW, 11, NAVY, 2)
    text('Total', x2 + 3.5, y + 18.2, 800, 12.5, WHITE); text(brl(tot / 100), x2 + CW - 3.5, y + 18.2, 800, 12.5, WHITE, 'right')
    footer()
  }
  if (prices && opt.kits) data.kits.forEach(kitPage)

  if (full) {
    // ── guia de tamanhos ──
    page()
    text('Guia de tamanhos', M, 25, 800, 25, NAVY)
    wrap('Medidas aproximadas para orientar a escolha. Pequenas variações podem ocorrer conforme o lote.', 500, 12.5, 165).forEach((l, i) => text(l, M, 36 + i * 7, 500, 12.5, BODY))
    const sizes = (title: string, y: number, rows: string[][]) => {
      text(title, M, y, 800, 14, NAVY)
      rows.forEach((r, i) => {
        const ry = y + 5 + i * 11
        if (!i) rect(M, ry, 182, 11, NAVY); else line(M, ry + 11, W - M)
        r.forEach((c, j) => text(c, M + 4 + j * 52, ry + 7, i ? (j ? 500 : 700) : 700, 11, i ? NAVY : WHITE))
      })
    }
    sizes('Peitorais: largura da fita', 62, [['Fita', 'Largura', 'Porte indicado'], ['Fita 15', '15 mm', 'Filhotes e raças pequenas'], ['Fita 20', '20 mm', 'Raças pequenas e médias'], ['Fita 25', '25 mm', 'Raças médias'], ['Fita 40', '40 mm', 'Raças grandes']])
    sizes('Suéteres: comprimento do dorso', 138, [['Tamanho', 'Comprimento', 'Porte indicado'], ['00 a 02', '18 a 24 cm', 'Filhotes e toy'], ['04 a 06', '26 a 30 cm', 'Pequeno'], ['08 a 10', '32 a 36 cm', 'Pequeno e médio'], ['12 a 14', '38 a 44 cm', 'Médio'], ['16', '48 cm ou mais', 'Médio e grande']])
    footer()

    // ── contracapa ──
    page()
    gradient(0, H, [38, 80, 130], [11, 45, 92])
    text('Faça seu pedido', 20, 73, 800, 35, WHITE)
    text('Atendemos lojistas e agropecuárias por representante.', 20, 84, 500, 12, WHITE)
    let y = 110
    const row = (l: string, ...v: string[]) => {
      text(l, 20, y, 500, 10.5, [183, 208, 236])
      v.forEach((s, i) => fit(s, 62, y + i * 7, 128, 700, 14, WHITE))
      y += 8 + v.length * 7
    }
    if (opt.repName) row('Representante', opt.repName)
    if (opt.repPhone) row('WhatsApp', opt.repPhone)
    row('Endereço', 'Rua Cesar Augusto Dalçoquio, 3576', 'Salseiros, Itajaí/SC')
    const lp2 = doc.getImageProperties(logo)
    const lh = 74 * lp2.height / lp2.width
    doc.addImage(logo, 'PNG', W - 20 - 74, H - 26 - lh, 74, lh, 'logo', 'FAST')
  }

  return { blob: doc.output('blob'), pages, missingPhotos }
}
