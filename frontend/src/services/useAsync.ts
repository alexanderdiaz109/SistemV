import { useCallback, useEffect, useState } from 'react'

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let vivo = true
    setLoading(true)
    fn().then(d => { if (vivo) { setData(d); setLoading(false) } })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  const recargar = useCallback(() => setTick(t => t + 1), [])
  return { data, loading, recargar }
}
