"use client";

import { useQuery, type UseQueryOptions } from "@tanstack/react-query";
import { API_URL } from "@/config/env";

export type ApiState<T> = {
  data: T | undefined;
  error: Error | null;
  loading: boolean;
  /** False when NEXT_PUBLIC_API_URL is unset: callers should render an honest "not configured" state. */
  configured: boolean;
  refetch: () => void;
};

export const apiConfigured = API_URL.length > 0;

export function apiUrl(path: string): string {
  return `${API_URL.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Machine-readable error code from the API envelope (`{ ok: false, error: { code, message } }`), when present. */
    public readonly code?: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!apiConfigured) throw new ApiError("Orrery API is not configured (NEXT_PUBLIC_API_URL is unset).", 0);
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers },
  });
  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    throw new ApiError(`Unexpected response from ${path} (${res.status}).`, res.status);
  }
  if (!res.ok) {
    const msg = (body as { error?: { message?: string; code?: string } | string } | undefined)?.error;
    throw new ApiError(
      typeof msg === "string" ? msg : (msg?.message ?? `Request failed (${res.status}).`),
      res.status,
      typeof msg === "object" && typeof msg?.code === "string" ? msg.code : undefined,
    );
  }
  // Accept both raw payloads and { data } envelopes.
  if (body && typeof body === "object" && "data" in (body as Record<string, unknown>) && Object.keys(body as object).length <= 3) {
    return (body as { data: T }).data;
  }
  return body as T;
}

/**
 * GET a path from the Orrery Railway API with react-query caching.
 * Returns `configured: false` (and never fetches) when NEXT_PUBLIC_API_URL is unset.
 */
export function useApi<T>(
  path: string | null,
  opts?: Omit<UseQueryOptions<T, Error>, "queryKey" | "queryFn" | "enabled"> & { enabled?: boolean },
): ApiState<T> {
  const { enabled = true, ...rest } = opts ?? {};
  const q = useQuery<T, Error>({
    queryKey: ["orrery-api", path],
    queryFn: () => apiFetch<T>(path as string),
    enabled: apiConfigured && !!path && enabled,
    staleTime: 15_000,
    ...rest,
  });
  return {
    data: q.data,
    error: q.error,
    loading: apiConfigured && !!path && enabled && q.isPending,
    configured: apiConfigured,
    refetch: () => void q.refetch(),
  };
}
