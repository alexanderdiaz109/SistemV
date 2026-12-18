import { Navigate, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import Layout from './components/Layout'
import { useSesion, type Permiso } from './services/session'
import Dashboard from './pages/Dashboard'
import Events from './pages/Events'
import Capture from './pages/Capture'
import MapPage from './pages/MapPage'
import People from './pages/People'
import Users from './pages/Users'
import Login from './pages/Login'
import Profile from './pages/Profile'

function Protegida({ perm, children }: { perm: Permiso; children: ReactNode }) {
  const { can } = useSesion()
  return can(perm) ? <>{children}</> : <Navigate to="/eventos" replace />
}

export default function App() {
  const { autenticado, cargando } = useSesion()

  if (cargando) {
    return <p className="muted" style={{ padding: 32, textAlign: 'center' }}>Verificando sesión…</p>
  }
  if (!autenticado) {
    return <Login />
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Protegida perm="dashboard"><Dashboard /></Protegida>} />
        <Route path="/eventos" element={<Protegida perm="eventos:capturar"><Events /></Protegida>} />
        <Route path="/eventos/:id/captura" element={<Protegida perm="eventos:capturar"><Capture /></Protegida>} />
        <Route path="/mapa" element={<Protegida perm="mapa"><MapPage /></Protegida>} />
        <Route path="/personas" element={<Protegida perm="personas"><People /></Protegida>} />
        <Route path="/usuarios" element={<Protegida perm="usuarios"><Users /></Protegida>} />
        <Route path="/perfil" element={<Profile />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
