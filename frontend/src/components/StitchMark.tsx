/** Marca de Vot: una "V" bordada en punto de cruz. */
const CELDAS: [number, number][] = [[0, 0], [4, 0], [0, 1], [4, 1], [1, 2], [3, 2], [2, 3]]

export default function StitchMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={(size * 24) / 30} viewBox="0 0 30 24" role="img" aria-label="Vot" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      {CELDAS.map(([c, r]) => {
        const x = c * 6, y = r * 6
        return <path key={`${c}-${r}`} d={`M${x + 1.3} ${y + 1.3}L${x + 4.7} ${y + 4.7}M${x + 4.7} ${y + 1.3}L${x + 1.3} ${y + 4.7}`} />
      })}
    </svg>
  )
}
