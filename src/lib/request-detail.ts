import { api } from "@/lib/api-client";
import type { RequestDetail } from "@/types/requests";

export function getRequestDetail(id: string, signal?: AbortSignal): Promise<RequestDetail> {
  return api.get<RequestDetail>(`/requests/${id}?view=detail`, { signal });
}
