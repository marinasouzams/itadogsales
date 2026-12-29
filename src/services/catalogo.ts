/**
 * CATÁLOGO — modelos (foto + tamanhos) e preços.
 * O preço vem sempre de `products`, na hora de gerar.
 */
import { supabase } from '@/lib/supabase'

export interface CatalogProduct { id: string; code: string; name: string; price: number }
export interface CatalogCategory { id: string; name: string; description?: string | null }
export interface CatalogFamily {
  id: string
  categoryId: string
  name: string
  spec?: string | null
  sizeHint?: string | null
  badge?: string | null
  photoUrl?: string | null
  active: boolean
  items: { productId: string; label: string }[]
}
export interface CatalogKit {
  id: string
  name: string
  discountPercent: number
  installmentDays: number[]
  items: { productId: string; qty: number }[]
}
export interface CatalogData {
  generatedAt: string
  products: CatalogProduct[]
  categories: CatalogCategory[]
  families: CatalogFamily[]
  kits: CatalogKit[]
}

function client() {
  if (!supabase) throw new Error('Sistema não configurado.')
  return supabase
}

/** Leitura por RPC (POST): o cache offline do app só guarda GET, então nunca devolve preço antigo. */
export async function getCatalogData(): Promise<CatalogData> {
  const { data, error } = await client().rpc('catalog_data')
  if (error || !data) throw new Error('Não foi possível buscar os preços. Confira a internet e tente de novo.')
  const d = data as CatalogData
  return { ...d, products: d.products.map(p => ({ ...p, price: Number(p.price) || 0 })) }
}

export async function saveCatalogFamily(family: Omit<CatalogFamily, 'id'> & { id?: string }): Promise<void> {
  const { error } = await client().rpc('catalog_save_family', { p: family })
  if (!error) return
  if (error.code === '23505') throw new Error('Um dos produtos já está em outro modelo do catálogo.')
  throw new Error(`Não foi possível salvar: ${error.message}`)
}

/** Reduz a foto (o PDF precisa ficar leve para o WhatsApp) e tira a sobra branca em volta. */
async function preparePhoto(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode().catch(() => { throw new Error('Não consegui abrir essa imagem. Use uma foto JPG ou PNG.') })
    const MAX = 1100
    const pre = Math.min(1, 2200 / Math.max(img.naturalWidth, img.naturalHeight))
    const w = Math.round(img.naturalWidth * pre), h = Math.round(img.naturalHeight * pre)
    const src = document.createElement('canvas')
    src.width = w; src.height = h
    const sx = src.getContext('2d', { willReadFrequently: true })!
    sx.fillStyle = '#fff'; sx.fillRect(0, 0, w, h)
    sx.drawImage(img, 0, 0, w, h)

    const px = sx.getImageData(0, 0, w, h).data
    let x0 = w, x1 = -1, y0 = h, y1 = -1
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4
      if (Math.min(px[i], px[i + 1], px[i + 2]) < 235) {
        if (x < x0) x0 = x; if (x > x1) x1 = x
        if (y < y0) y0 = y; if (y > y1) y1 = y
      }
    }
    if (x1 < 0) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1 }
    const pad = Math.round(Math.max(w, h) * 0.02)
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad)
    const cw = Math.min(w, x1 + pad + 1) - x0, ch = Math.min(h, y1 + pad + 1) - y0

    const k = Math.min(1, MAX / Math.max(cw, ch))
    const out = document.createElement('canvas')
    out.width = Math.max(1, Math.round(cw * k)); out.height = Math.max(1, Math.round(ch * k))
    const ox = out.getContext('2d')!
    ox.imageSmoothingQuality = 'high'
    ox.drawImage(src, x0, y0, cw, ch, 0, 0, out.width, out.height)
    return await new Promise<Blob>((ok, no) =>
      out.toBlob(b => b ? ok(b) : no(new Error('Não consegui preparar a foto.')), 'image/jpeg', 0.86))
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function uploadCatalogPhoto(file: File): Promise<string> {
  const blob = await preparePhoto(file)
  // Nome novo a cada envio: ninguém fica com a foto antiga guardada no celular
  const path = `${crypto.randomUUID()}.jpg`
  const bucket = client().storage.from('catalog-photos')
  const { error } = await bucket.upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
  if (error) throw new Error(`Não foi possível enviar a foto: ${error.message}`)
  return bucket.getPublicUrl(path).data.publicUrl
}

/** Salva o WhatsApp no perfil de quem está logado, para já vir preenchido na próxima vez. */
export async function saveMyPhone(userId: string, phone: string): Promise<void> {
  await client().from('profiles').update({ phone }).eq('id', userId)
}
