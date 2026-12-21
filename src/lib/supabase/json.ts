import type { Json } from '@/types/database';

/** Pragmatic casts between plain TS objects and the Supabase Json type. */
export function asJson(value: unknown): Json {
  return value as Json;
}

export function fromJson<T>(value: Json | null | undefined, fallback: T): T {
  return (value as T | null | undefined) ?? fallback;
}
