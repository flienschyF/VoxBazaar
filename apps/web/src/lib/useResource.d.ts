export interface Resource<T> {
  data: T | null
  error: any
  loading: boolean
  reload: () => Promise<T | undefined>
  setData: (data: T | ((prev: T | null) => T)) => void
}
export function useResource<T = any>(loader: () => T | Promise<T>, deps?: unknown[], options?: { initial?: T | null }): Resource<T>
export function fieldErrors(error: unknown): Record<string, string>
