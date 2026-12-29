import { useCallback } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import VisorCentral from './VisorCentral'

const PAGINAS: Record<string, { arquivo: string; titulo: string }> = {
  central: { arquivo: 'admin/central.html', titulo: 'Central Itadog' },
  area: { arquivo: 'rep/area.html', titulo: 'Como o representante vê' },
  acompanhamento: { arquivo: 'admin/acompanhamento.html', titulo: 'Acompanhamento do representante' },
  lojas: { arquivo: 'admin/lojas.html', titulo: 'Lojas por região' },
  regioes: { arquivo: 'admin/regioes.html', titulo: 'Análise das regiões' },
  simulador: { arquivo: 'admin/simulador.html', titulo: 'Simulador de ganho' },
  plano: { arquivo: 'admin/plano.html', titulo: 'Modelo financeiro' },
  raiox: { arquivo: 'admin/raio-x.html', titulo: 'Raio-x das contas' },
}

// O administrador não entra nas telas /rep: abre a equivalente dele
const DO_REP: Record<string, string> = { '/rep': '/admin', '/rep/produtos': '/admin/produtos', '/rep/catalogo': '/admin/produtos/catalogo' }
const rotaDoApp = (c: string) => DO_REP[c] ?? c

export default function AdminCentral() {
  const { pagina = 'central' } = useParams()
  const rota = useCallback((n: string) => (n === 'central' ? '/admin/central' : PAGINAS[n] ? `/admin/central/${n}` : null), [])
  const p = PAGINAS[pagina]
  if (!p) return <Navigate to="/admin/central" replace />
  return (
    <VisorCentral key={pagina} arquivo={p.arquivo} pagina={pagina} dono="empresa" pastas={['admin', 'rep']} titulo={p.titulo} rotaDaPagina={rota} rotaDoApp={rotaDoApp}
      voltar={pagina === 'central' ? { para: '/admin', texto: 'Itadog Sales' } : { para: '/admin/central#' + (sessionStorage.getItem('central-secao-central') ?? ''), texto: 'Central' }} />
  )
}
