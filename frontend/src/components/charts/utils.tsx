import { useEffect, useRef, useState, type ReactNode } from 'react'

/** Ancho disponible de un contenedor (se actualiza al redimensionar). */
export function useSize<T extends HTMLElement>(inicial = 640) {
  const ref = useRef<T>(null)
  const [w, setW] = useState(inicial)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const mide = () => setW(Math.max(220, Math.floor(el.clientWidth)))
    mide()
    const ro = new ResizeObserver(mide)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

/** Marcas "redondas" para un eje que empieza en 0. */
export function niceTicks(max: number, n = 4): number[] {
  if (max <= 0) return [0, 1]
  const raw = max / n
  const mag = 10 ** Math.floor(Math.log10(raw))
  const paso = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? raw
  const out: number[] = []
  for (let v = 0; v < max + paso * 0.999; v += paso) out.push(Math.round(v * 100) / 100)
  return out
}

/** Etiqueta de ejes: completa bajo 10 mil, compacta después. */
export const eje = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)} mil` : new Intl.NumberFormat('es-MX').format(v))

/** Texto blanco o casi negro según la luminosidad del relleno. */
export function textoSobre(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#0b0b0b' : '#ffffff'
}

/** Globo de información; se mantiene dentro del contenedor. */
export function Tip({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  return <div className="tip" role="status" style={{ left: `clamp(80px, ${x}px, calc(100% - 80px))`, top: y }}>{children}</div>
}
