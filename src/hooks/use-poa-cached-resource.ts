"use client";

import { useCachedResource, type CachedResourceOptions } from "@/hooks/use-cached-resource";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";

interface PrivateResult<T> { session: string; value: T }

// Protección local POA; el contrato global de force/refetch sigue en fase 3.
export function usePoaCachedResource<T>(options: CachedResourceOptions<T>, version: string) {
  useAuthStore((state) => state.user);
  const session = getQueryCacheAuthNamespace();
  const resource = useCachedResource<PrivateResult<T>>({
    ...options,
    key: [...options.key, version, session],
    queryFn: async (signal) => {
      const value = await options.queryFn(signal);
      if (signal.aborted || session !== getQueryCacheAuthNamespace()) {
        throw new DOMException("Lectura POA obsoleta", "AbortError");
      }
      return { session, value };
    },
  });
  return { ...resource, data: resource.data?.session === session ? resource.data.value : null };
}
