import type { RequestEditor } from "@/types/requests";
import type { QueryCachePolicy } from "@/lib/query-cache";
import { QUERY_TAGS } from "@/lib/query-tags";

export const editorKey = (namespace: string, id: string) => [`${namespace}:request-editor:${id}`] as const;
export const editorTags = [QUERY_TAGS.REQUESTS, QUERY_TAGS.GIOF_WORK];
export function editorPolicy(data: RequestEditor): QueryCachePolicy {
  const expiry = data.giof_work?.lease?.expiresAt;
  return { editor: true, expiresAt: expiry ? (Number.isFinite(Date.parse(expiry)) ? Date.parse(expiry) : Date.now()) : undefined };
}
