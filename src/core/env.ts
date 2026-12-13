import type { Clock } from './types.js'

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}

/** Development mode: NODE_ENV !== 'production', or import.meta.env.DEV. */
export function detectDev(): boolean {
  try {
    const env = (import.meta as { env?: { DEV?: boolean; MODE?: string } }).env
    if (env && typeof env.DEV === 'boolean') return env.DEV
  } catch {
    /* import.meta.env not available */
  }
  try {
    if (typeof process !== 'undefined' && process.env) return process.env.NODE_ENV !== 'production'
  } catch {
    /* no process */
  }
  return false
}

export const isBrowser = () => typeof window !== 'undefined' && typeof document !== 'undefined'

export function safeLocalStorage(): Storage | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined
    const k = '__psst_probe__'
    localStorage.setItem(k, '1')
    localStorage.removeItem(k)
    return localStorage
  } catch {
    return undefined
  }
}
