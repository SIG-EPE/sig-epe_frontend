import { api } from "@/lib/api-client";
import type { CreateRequestDto, RequestEditor, UpdateRequestDto } from "@/types/requests";

// Opt-in exclusivo del editor; los consumidores FULL conservan sus endpoints.
export function getRequestEditor(id: string, signal?: AbortSignal): Promise<RequestEditor> {
  return api.get<RequestEditor>(`/requests/${id}?view=editor`, { signal });
}

export function createDraftEditor(dto: CreateRequestDto): Promise<RequestEditor> {
  return api.post<RequestEditor>("/requests?view=editor", dto);
}

export function updateDraftEditor(id: string, dto: UpdateRequestDto): Promise<RequestEditor> {
  return api.patch<RequestEditor>(`/requests/${id}?view=editor`, dto);
}
