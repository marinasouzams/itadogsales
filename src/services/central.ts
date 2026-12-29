import { supabase } from '@/lib/supabase'

const db = () => { if (!supabase) throw new Error('Sistema não configurado.'); return supabase }
const BUCKET = 'central'

export type Publico = 'admin' | 'rep'
export type Material = { id: string; title: string; note: string; audience: Publico; link: string | null; file_path: string | null }

export async function baixarPagina(caminho: string) {
  const { data, error } = await db().storage.from(BUCKET).download(caminho)
  if (error || !data) throw new Error('Não consegui abrir esta página. Confira a internet e se o seu acesso está liberado.')
  return data.text()
}

/** Links temporários (12 h) dos arquivos que o usuário pode ver */
export async function linksDosArquivos(pastas: Publico[]) {
  const nomes = (await Promise.all(pastas.map(async p => {
    const { data, error } = await db().storage.from(BUCKET).list(p, { limit: 1000 })
    if (error) throw new Error('Não consegui carregar os arquivos.')
    return (data ?? []).filter(f => f.id && !f.name.endsWith('.html')).map(f => `${p}/${f.name}`)
  }))).flat()
  if (!nomes.length) return {} as Record<string, string>
  const { data, error } = await db().storage.from(BUCKET).createSignedUrls(nomes, 12 * 3600)
  if (error) throw new Error('Não consegui carregar os arquivos.')
  const links: Record<string, string> = {}
  for (const d of data ?? []) if (d.path && d.signedUrl) links[d.path] = d.signedUrl
  return links
}

export async function lerEstado(page: string, owner: string) {
  const { data, error } = await db().from('central_state').select('data, updated_at').eq('page', page).eq('owner', owner).maybeSingle()
  if (error) throw new Error('Não consegui carregar o que já foi marcado.')
  return { dados: (data?.data ?? {}) as Record<string, string>, versao: (data?.updated_at ?? null) as string | null }
}

/** Grava só se ninguém mudou em outro aparelho desde a última leitura. Devolve null quando mudou. */
export async function gravarEstado(page: string, owner: string, dados: Record<string, string>, versao: string | null) {
  const t = db().from('central_state')
  const { data, error } = versao
    ? await t.update({ data: dados }).eq('page', page).eq('owner', owner).eq('updated_at', versao).select('updated_at')
    : await t.insert({ page, owner, data: dados }).select('updated_at')
  if (error?.code === '23505') return null
  if (error) throw new Error(error.message)
  return (data?.[0]?.updated_at ?? null) as string | null
}

export async function listarMateriais() {
  const { data, error } = await db().from('central_materials').select('*').order('created_at')
  if (error) throw new Error('Não consegui carregar os materiais.')
  return (data ?? []) as Material[]
}

const nomeSeguro = (n: string) => {
  const i = n.lastIndexOf('.'), limpo = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()
  return `${limpo(i > 0 ? n.slice(0, i) : n).slice(0, 60) || 'arquivo'}${i > 0 ? '.' + limpo(n.slice(i + 1)) : ''}`
}

export async function criarMaterial(m: { title: string; note: string; audience: Publico; link?: string; file?: File }) {
  let file_path: string | null = null
  if (m.file) {
    file_path = `${m.audience}/${Date.now()}-${nomeSeguro(m.file.name)}`
    const { error } = await db().storage.from(BUCKET).upload(file_path, m.file, { contentType: m.file.type || undefined })
    if (error) throw new Error(/size|large/i.test(error.message) ? 'O arquivo passa de 25 MB.' : 'Não consegui enviar o arquivo.')
  }
  const { error } = await db().from('central_materials').insert({ title: m.title, note: m.note, audience: m.audience, link: m.file ? null : m.link, file_path })
  if (error) {
    if (file_path) await db().storage.from(BUCKET).remove([file_path])
    throw new Error('Não consegui salvar o material.')
  }
}

export async function apagarMaterial(m: Material) {
  const { data, error } = await db().from('central_materials').delete().eq('id', m.id).select('id')
  if (error || !data?.length) throw new Error('Não consegui apagar.')
  if (m.file_path) await db().storage.from(BUCKET).remove([m.file_path])
}

/** Conteúdo novo da central. O nome diz a pasta: admin__central.html vai para admin/central.html */
export async function publicarArquivo(f: File) {
  const m = f.name.match(/^(admin|rep)__([\w.-]+)$/)
  if (!m) throw new Error(`${f.name}: o nome precisa começar com admin__ ou rep__`)
  const { error } = await db().storage.from(BUCKET).upload(`${m[1]}/${m[2]}`, f, { upsert: true, cacheControl: '0', contentType: f.type || undefined })
  if (error) throw new Error(`${f.name}: ${error.message}`)
}

export async function acessosLiberados() {
  const { data, error } = await db().from('central_access').select('user_id')
  if (error) throw new Error('Não consegui carregar os acessos.')
  return (data ?? []).map(d => d.user_id as string)
}

export async function mudarAcesso(userId: string, liberar: boolean) {
  const { error } = liberar
    ? await db().from('central_access').upsert({ user_id: userId }, { ignoreDuplicates: true })
    : await db().from('central_access').delete().eq('user_id', userId)
  if (error) throw new Error('Não consegui mudar o acesso.')
}

export async function temAreaDoRepresentante(userId: string) {
  const { data } = await db().from('central_access').select('user_id').eq('user_id', userId).maybeSingle()
  return Boolean(data)
}
