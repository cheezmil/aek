import { errorCode, errorMessage } from './errors.js'

type Ok<T> = { ok: true; data: T }
type Err = { ok: false; error: { code: string; message: string; details?: unknown } }
export type Result<T> = Ok<T> | Err

export function ok<T>(data: T): Ok<T> {
  return { ok: true, data }
}

export function err(code: string, message: string, details?: unknown): Err {
  return { ok: false, error: { code, message, details } }
}
