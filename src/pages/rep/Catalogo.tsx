import { useEffect } from 'react'
import RepLayout from '@/layouts/RepLayout'
import GeradorCatalogo from '@/components/shared/GeradorCatalogo'

export default function RepCatalogo() {
  // O botão fica no meio do Início: sem isso a tela abriria já rolada
  useEffect(() => { window.scrollTo(0, 0) }, [])
  return (
    <RepLayout title="Catálogo" showBack>
      <div className="px-4 py-4 max-w-lg mx-auto"><GeradorCatalogo /></div>
    </RepLayout>
  )
}
