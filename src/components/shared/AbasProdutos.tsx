import { NavLink } from 'react-router-dom'
import { cn } from '@/utils'

export default function AbasProdutos() {
  return (
    <div className="flex gap-1 border-b border-slate-200">
      {[{ to: '/admin/produtos', label: 'Produtos' }, { to: '/admin/produtos/catalogo', label: 'Catálogo' }].map(t => (
        <NavLink key={t.to} to={t.to} end className={({ isActive }) => cn('px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors',
          isActive ? 'border-primary-600 text-primary-600' : 'border-transparent text-slate-500 hover:text-slate-700')}>{t.label}</NavLink>
      ))}
    </div>
  )
}
