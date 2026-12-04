export type ServerResult<T = any> = { data?: T; notFound?: boolean; error?: boolean }
export function serverGet<T = any>(path: string, revalidate?: number): Promise<ServerResult<T>>
