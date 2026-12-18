import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Landmark, Lock, Mail, Megaphone, Moon, ShieldCheck, Sun } from 'lucide-react'
import { useSesion } from '../services/session'
import { PasswordInput } from '../components/ui'
import StitchMark from '../components/StitchMark'
import type { Workspace } from '../types'

const ESPACIOS: { value: Workspace; label: string; desc: string; icon: typeof Megaphone }[] = [
  { value: 'campana', label: 'Campaña', desc: 'Eventos y simpatizantes', icon: Megaphone },
  { value: 'gobierno', label: 'Gobierno', desc: 'Atención ciudadana', icon: Landmark },
]

export default function Login() {
  const { login, modo, setModo } = useSesion()
  const [workspace, setWorkspace] = useState<Workspace>('campana')
  const [correo, setCorreo] = useState('')
  const [password, setPassword] = useState('')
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
    <div className="login">
      <header className="login-hero">
        <button
          type="button"
          className="login-modo"
          onClick={() => setModo(modo === 'claro' ? 'oscuro' : 'claro')}
          aria-label={modo === 'claro' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
        >
          {modo === 'claro' ? <Moon size={18} /> : <Sun size={18} />}
        </button>
        <div className="login-marca">
          <span className="login-logo"><StitchMark size={44} /></span>
          <b>Vot</b>
        </div>
        <p className="login-lema">Registro de asistentes en campo, rápido y seguro.</p>
      </header>

      <main className="login-hoja">
        <h1 className="display">Bienvenido</h1>
        <p className="sub">Entra con la cuenta que te dio tu administrador.</p>

        <form onSubmit={enviar} className="login-form">
          <fieldset className="login-espacios">
            <legend>Espacio de trabajo</legend>
            {ESPACIOS.map(e => (
              <label key={e.value} className={`login-espacio${workspace === e.value ? ' on' : ''}`}>
                <input type="radio" name="espacio" value={e.value} checked={workspace === e.value} onChange={() => setWorkspace(e.value)} />
                <span className="le-ico"><e.icon size={20} /></span>
                <span className="le-txt"><strong>{e.label}</strong><small>{e.desc}</small></span>
              </label>
            ))}
          </fieldset>

          <label className="field login-campo">
            Correo
            <span className="login-input">
              <Mail size={18} className="li-ico" aria-hidden="true" />
              <input
                type="email"
                value={correo}
                onChange={e => setCorreo(e.target.value)}
                placeholder="usuario@ejemplo.mx"
                autoComplete="email"
                inputMode="email"
                required
              />
            </span>
          </label>

          <label className="field login-campo">
            Contraseña
            <span className="login-input">
              <Lock size={18} className="li-ico" aria-hidden="true" />
              <PasswordInput
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="Tu contraseña"
                required
              />
            </span>
          </label>

          {error && <div className="msg bad" role="alert">{error}</div>}

          <button className="btn primary block login-entrar" disabled={enviando}>
            {enviando ? <><span className="login-spin" aria-hidden="true" />Ingresando…</> : <>Entrar<ArrowRight size={18} /></>}
          </button>
        </form>

        <p className="login-nota"><ShieldCheck size={14} />Los datos de Campaña y Gobierno están en bases separadas y nunca se cruzan.</p>

        {import.meta.env.DEV && (
          <div className="msg warn" style={{ marginTop: 4, fontSize: '0.82rem' }}>
            <strong>Entorno local (seed dev):</strong> <code>admin@ejemplo.mx</code>, <code>coord.centro@ejemplo.mx</code> o <code>cap01@ejemplo.mx</code> · clave <code>Demo1234!</code>
          </div>
        )}
      </main>
    </div>
  )
}
