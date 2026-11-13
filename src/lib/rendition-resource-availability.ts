/** Una colección vacía sólo es concluyente después de su lectura en el ámbito actual. */
export interface RenditionCollectionRead {
  hasFetched?: boolean;
  isLoading?: boolean;
  isRefreshing?: boolean;
  error: Error | null;
}

export function isRenditionCollectionReady(resource: RenditionCollectionRead): boolean {
  return resource.hasFetched === true && !resource.isLoading && !resource.isRefreshing && !resource.error;
}
