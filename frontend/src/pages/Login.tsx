import { useEffect, useState, type FormEvent } from 'react'
import { Eye, EyeOff, Lock, Moon, ShieldCheck, Sun } from 'lucide-react'
import { useSesion } from '../services/session'
import { Seg } from '../components/ui'
import StitchMark from '../components/StitchMark'
import type { Workspace } from '../types'

export default function Login() {
  const { login, modo, setModo } = useSesion()
  const [workspace, setWorkspace] = useState<Workspace>('campana')
  const [correo, setCorreo] = useState('')
  const [password, setPassword] = useState('')
  const [verPassword, setVerPassword] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    document.documentElement.dataset.theme = workspace
  }, [workspace])

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setEnviando(true)
    try {
      await login(correo.trim(), password, workspace)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setEnviando(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 20 }}>
      <div className="panel" style={{ width: '100%', maxWidth: 420 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
          <div className="brand" style={{ padding: 0 }}><StitchMark /><b>Vot</b></div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setModo(modo === 'claro' ? 'oscuro' : 'claro')}
            aria-label={modo === 'claro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
          >
            {modo === 'claro' ? <Moon size={18} /> : <Sun size={18} />}
          </button>
        </div>

        <h1 className="display" style={{ fontSize: '1.65rem', marginBottom: 4 }}>Iniciar sesión</h1>
        <p className="sub" style={{ marginBottom: 18 }}>
          Cada espacio se conecta a su propia base de datos aislada.
        </p>

        <form onSubmit={enviar} style={{ display: 'grid', gap: 14 }}>
          <div className="field">
            Espacio de trabajo
            <Seg<Workspace>
              label="Espacio de trabajo"
              value={workspace}
              onChange={setWorkspace}
              options={[
                { value: 'campana', label: 'Campaña' },
                { value: 'gobierno', label: 'Gobierno' },
              ]}
            />
            <small style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
              <ShieldCheck size={14} />Los datos de Campaña y Gobierno nunca se cruzan.
            </small>
          </div>

          <label className="field">
            Correo
            <input
              type="email"
              value={correo}
              onChange={e => setCorreo(e.target.value)}
              placeholder="usuario@ejemplo.mx"
              autoComplete="email"
              autoFocus
              required
            />
          </label>

          <label className="field">
            Contraseña
            <span className="pw">
              <input
                type={verPassword ? 'text' : 'password'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="pw-toggle"
                onClick={() => setVerPassword(v => !v)}
                aria-label={verPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                aria-pressed={verPassword}
                title={verPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              >
                {verPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </span>
          </label>

          {error && <div className="msg bad" role="alert">{error}</div>}

          <button className="btn primary block" disabled={enviando}>
            <Lock size={16} />{enviando ? 'Ingresando…' : 'Entrar'}
          </button>
        </form>

        {import.meta.env.DEV && (
          <div className="msg warn" style={{ marginTop: 16, fontSize: '0.82rem' }}>
            <strong>Entorno local (seed dev):</strong> <code>admin@ejemplo.mx</code>, <code>coord.centro@ejemplo.mx</code> o <code>cap01@ejemplo.mx</code> · clave <code>Demo1234!</code>
          </div>
        )}
      </div>
    </div>
  )
}
