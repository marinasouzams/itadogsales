import { useCallback } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import VisorCentral from './VisorCentral'

export default function RepArea() {
  const { user } = useAuth()
  const rota = useCallback(() => null, [])
  if (!user) return null
  return (
    <VisorCentral arquivo="rep/area.html" pagina="area" dono={user.id} pastas={['rep']} titulo="Minha área" rotaDaPagina={rota}
      voltar={{ para: '/rep', texto: 'Início' }} />
  )
}
