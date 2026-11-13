"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUploadRequestDocument } from "@/hooks/use-requests";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { getApiErrorMessage, validateRequestDocumentFile } from "@/lib/requests";
import { REQUEST_DOCUMENT_CATEGORY, REQUEST_DOCUMENT_SCOPE_TYPE, type RequestDocument } from "@/types/requests";

interface ReturnProofUploadBaseProps {
  requestId: string;
  onSaved: (document: RequestDocument) => void;
  onRefresh: () => Promise<void>;
  disabled?: boolean;
}
type ReturnProofUploadProps = ReturnProofUploadBaseProps & (
  | { scope?: typeof REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION; allocationId: string }
  | { scope: typeof REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST; allocationId?: never }
);

interface SelectedProof {
  file: File;
  key: string;
}

// El padre monta una instancia por solicitud, actor, permiso y línea vigentes.
export function ReturnProofUpload({ requestId, scope = REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION, allocationId, onSaved, onRefresh, disabled = false }: ReturnProofUploadProps) {
  const mutation = useUploadRequestDocument();
  const [selected, setSelected] = useState<SelectedProof | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshPending, setRefreshPending] = useState(false);
  const selectionRef = useRef<SelectedProof | null>(null);
  const mountedRef = useRef(false);
  const inFlightRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const session = getQueryCacheAuthNamespace();
  const identity = JSON.stringify([session, requestId, scope, allocationId ?? null]);
  const epoch = useRef({ identity });
  if (epoch.current.identity !== identity) epoch.current = { identity };
  useEffect(() => {
    selectionRef.current = null; setSelected(null); setMessage(null); setError(null); setRefreshPending(false); setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
  }, [identity]);

  async function refresh(): Promise<void> {
    const captured = epoch.current;
    try {
      await onRefresh();
      if (mountedRef.current && epoch.current === captured && session === getQueryCacheAuthNamespace()) {
        setRefreshPending(false); setError(null);
      }
    } catch {
      if (mountedRef.current && epoch.current === captured && session === getQueryCacheAuthNamespace()) {
        setRefreshPending(true);
        setError("La constancia se guardó. No pudimos actualizar la información; actualiza Documentos sin volver a adjuntarla.");
      }
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!busy) return;
    function beforeUnload(event: BeforeUnloadEvent): void {
      event.preventDefault();
      event.returnValue = "La constancia se está adjuntando.";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [busy]);

  async function attach(): Promise<void> {
    const choice = selectionRef.current;
    if (!choice || inFlightRef.current || disabled) return;
    const fileError = validateRequestDocumentFile(choice.file, REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF);
    if (fileError) { setError(fileError); return; }
    inFlightRef.current = true;
    setBusy(true);
    setError(null);
    setMessage(null);
    const captured = epoch.current;
    const isCurrent = () => mountedRef.current && epoch.current === captured && session === getQueryCacheAuthNamespace();
    try {
      const document = await mutation.uploadDocument(requestId, {
        file: choice.file,
        document_category: REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
        ...(scope === REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST
          ? { scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST }
          : { scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION, request_allocation_id: allocationId }),
        idempotency_key: choice.key,
      });
      if (!isCurrent()) return;
      if (document.payment_request_id !== requestId || document.scope_type !== scope ||
          (scope === REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST ? document.request_allocation_id != null : document.request_allocation_id !== allocationId) ||
          document.document_purpose === "EXTRA" || document.document_category !== REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF || document.deleted_at) {
        setError("No pudimos confirmar la constancia de este ámbito. Actualiza Documentos antes de continuar.");
        return;
      }
      onSaved(document);
      if (selectionRef.current === choice) {
        selectionRef.current = null;
        setSelected(null);
        if (inputRef.current) inputRef.current.value = "";
      }
      setMessage("Archivo adjunto; no se ha registrado una devolución. Selecciona la constancia en el paso 3.");
      await refresh();
    } catch (cause) {
      if (isCurrent()) setError(getApiErrorMessage(cause));
    } finally {
      inFlightRef.current = false;
      if (isCurrent()) setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <Input ref={inputRef} aria-label="Elegir constancia de devolución" type="file" disabled={disabled}
        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        onChange={(event) => {
          const file = event.target.files?.[0];
          const next = file ? { file, key: crypto.randomUUID() } : null;
          selectionRef.current = next;
          setSelected(next);
          setError(file ? validateRequestDocumentFile(file, REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF) : null);
          setMessage(null);
        }} />
      <Button type="button" variant="outline" size="sm" disabled={disabled || !selected || busy || Boolean(validateRequestDocumentFile(selected.file, REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF))}
        onClick={() => void attach()}>{busy ? "Adjuntando constancia…" : "Adjuntar constancia"}</Button>
      {busy && <p role="status" className="text-xs text-muted-foreground">Adjuntando constancia. No cierres esta página hasta que finalice.</p>}
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {refreshPending && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>Actualizar Documentos sin adjuntar de nuevo</Button>}
    </div>
  );
}
