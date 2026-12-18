import { useState, type FormEvent } from 'react'
import { Check, ChevronRight, KeyRound, LogOut, ShieldCheck } from 'lucide-react'
import { NOMBRE_ROL, useSesion } from '../services/session'
import { api } from '../services/api'
import { iniciales } from '../services/format'
import { Modal, PasswordInput } from '../components/ui'
import { TEMAS } from '../theme'

/** Perfil de la cuenta: quién es, en qué espacio trabaja, y las opciones de la cuenta. */
export default function Profile() {
  const { usuario, correo, rol, workspace, tema, setTema, logout } = useSesion()
  const [passAbierto, setPassAbierto] = useState(false)

  return (
    <div className="perfil">
      <section className="panel perfil-tarjeta">
        <span className="perfil-avatar" aria-hidden="true">{iniciales(usuario)}</span>
        <div className="perfil-datos">
          <h1 className="display">{usuario}</h1>
          <span className="sub">{correo}</span>
          <div className="perfil-chips">
            <span className="chip">{NOMBRE_ROL[rol]}</span>
            <span className="chip"><ShieldCheck size={13} />{workspace === 'campana' ? 'Campaña' : 'Gobierno'}</span>
          </div>
        </div>
      </section>

      <section className="panel perfil-temas" aria-labelledby="titulo-temas">
        <h3 id="titulo-temas">Tema</h3>
        <div className="temas" role="radiogroup" aria-labelledby="titulo-temas">
          {TEMAS.map(t => {
            const [fondo, tarjeta, texto, acento] = t.muestra
            const elegido = tema === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={elegido}
                className={`tema${elegido ? ' on' : ''}`}
                onClick={() => setTema(t.id)}
              >
                <span className={`tema-muestra${t.id === 'auto' ? ' auto' : ''}`} style={{ background: fondo }} aria-hidden="true">
                  <span className="tm-tarjeta" style={{ background: tarjeta }}>
                    <i style={{ background: texto }} /><i style={{ background: texto, width: '55%' }} />
                    <b style={{ background: acento }} />
                  </span>
                  {elegido && <span className="tm-check"><Check size={14} strokeWidth={3} /></span>}
                </span>
                <span className="tema-txt"><strong>{t.nombre}</strong><small>{t.desc}</small></span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="panel perfil-opciones" aria-label="Opciones de la cuenta">
        <button type="button" className="perfil-op" onClick={() => setPassAbierto(true)}>
          <KeyRound size={20} /><span>Cambiar contraseña</span><ChevronRight size={18} className="perfil-flecha" />
        </button>
        <button type="button" className="perfil-op peligro" onClick={() => void logout()}>
          <LogOut size={20} /><span>Cerrar sesión</span>
        </button>
      </section>

      <p className="muted perfil-nota">Los datos de Campaña y Gobierno están en bases separadas y nunca se cruzan.</p>

      {passAbierto && <CambiarPasswordModal onClose={() => setPassAbierto(false)} />}
    </div>
  )
}

function CambiarPasswordModal({ onClose }: { onClose: () => void }) {
  const [actual, setActual] = useState('')
  const [nueva, setNueva] = useState('')
  const [confirma, setConfirma] = useState('')
  const [error, setError] = useState('')
  const [listo, setListo] = useState(false)

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (nueva.length < 8) return setError('La nueva contraseña debe tener al menos 8 caracteres.')
    if (nueva !== confirma) return setError('Las contraseñas nuevas no coinciden.')
    try {
      await api.cambiarMiPassword(actual, nueva)
      setListo(true)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Modal title="Cambiar contraseña" onClose={onClose}>
      {listo ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="msg ok">Contraseña actualizada correctamente.</div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="btn primary" onClick={onClose}>Cerrar</button>
          </div>
        </div>
      ) : (
        <form onSubmit={enviar} style={{ display: 'grid', gap: 14 }}>
          <label className="field">Contraseña actual
            <PasswordInput value={actual} onChange={e => setActual(e.target.value)} autoComplete="current-password" autoFocus required />
          </label>
          <label className="field">Contraseña nueva (mín. 8 caracteres)
            <PasswordInput value={nueva} onChange={e => setNueva(e.target.value)} minLength={8} autoComplete="new-password" required />
          </label>
          <label className="field">Confirmar contraseña nueva
            <PasswordInput value={confirma} onChange={e => setConfirma(e.target.value)} minLength={8} autoComplete="new-password" required />
          </label>
          {error && <div className="msg bad" role="alert">{error}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button className="btn primary">Actualizar contraseña</button>
          </div>
        </form>
      )}
    </Modal>
  )
}
