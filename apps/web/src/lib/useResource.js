'use client'
import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Loads async data with loading / error state and a reload function.
 * `deps` decides when to refetch. Stale responses are ignored.
 * `options.initial`: data the server already rendered. The first render shows it (no loading state,
 * so server HTML has the real content and nothing shifts on hydration) and the first fetch is skipped;
 * a later change of `deps` or `reload()` fetches as usual.
 */
export function useResource(loader, deps = [], options = {}) {
  const hasInitial = options.initial != null
  const [state, setState] = useState(() => (hasInitial ? { data: options.initial, error: null, loading: false } : { data: null, error: null, loading: true }))
  const skipFirst = useRef(hasInitial)
  const seq = useRef(0)
  const run = useCallback(() => {
    const id = ++seq.current
    setState((s) => ({ ...s, loading: true, error: null }))
    return Promise.resolve().then(loader)
      .then((data) => { if (id === seq.current) setState({ data, error: null, loading: false }); return data })
      .catch((error) => { if (id === seq.current) setState({ data: null, error, loading: false }) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => {
    if (skipFirst.current) { skipFirst.current = false; return }
    run()
  }, [run])
  return { ...state, reload: run, setData: (data) => setState((s) => ({ ...s, data: typeof data === 'function' ? data(s.data) : data })) }
}

/** Helper for forms: maps ApiError details to { field: message }. */
export const fieldErrors = (error) => Object.fromEntries((error?.details || []).filter((d) => d.field).map((d) => [d.field, d.message]))
