"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiRequestError, type ApiDownloadResult } from "@/lib/api-client";

interface AuthorizedDocumentPreviewProps {
  resourceKey: string;
  load: (signal: AbortSignal) => Promise<ApiDownloadResult>;
}

interface Preview {
  url: string;
  mime: string;
}

interface PreviewError {
  message: string;
  retry: boolean;
}

/** The file arrived but it is not a PDF, JPEG or PNG: retrying would not help. */
class UnsupportedDocumentError extends Error {}

function previewError(caught: unknown): PreviewError {
  if (caught instanceof ApiRequestError && [403, 404].includes(caught.status))
    return { message: "El documento no está disponible para esta revisión.", retry: false };
  if (caught instanceof UnsupportedDocumentError
    || caught instanceof ApiRequestError && caught.body.code === "INVALID_DOCUMENT_RESPONSE")
    return { message: "No se pudo mostrar el documento. Solo se admiten PDF, JPEG o PNG.", retry: false };
  return { message: "No se pudo cargar el documento.", retry: true };
}

// La clave representa una autorización/recurso, nunca el token literal ni los campos editables.
export function AuthorizedDocumentPreview(props: AuthorizedDocumentPreviewProps) {
  return <ActivePreview key={props.resourceKey} {...props} />;
}

function ActivePreview({ load }: AuthorizedDocumentPreviewProps) {
  const loader = useRef(load);
  loader.current = load;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<PreviewError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const releaseRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let url: string | null = null;
    const release = () => {
      if (url) URL.revokeObjectURL(url);
      url = null;
    };
    releaseRef.current = release;
    void (async () => {
      try {
        const result = await loader.current(controller.signal);
        if (!active || controller.signal.aborted) return;
        const mime = result.blob.type;
        if (!["application/pdf", "image/jpeg", "image/png"].includes(mime)) {
          throw new UnsupportedDocumentError("unsupported");
        }
        url = URL.createObjectURL(result.blob);
        // También libera una URL huérfana si se invalida durante la publicación.
        if (!active || controller.signal.aborted) { release(); return; }
        setPreview({ url, mime });
      } catch (caught) {
        if (!active || controller.signal.aborted) return;
        release();
        setError(previewError(caught));
      }
    })();
    return () => { active = false; controller.abort(); release(); };
  }, [attempt]);

  if (error) return (
    <div className="space-y-2 p-4">
      <p role="alert" className="text-sm text-muted-foreground">{error.message} Puedes seguir corrigiendo los datos.</p>
      {error.retry ? <Button type="button" variant="outline" size="sm" onClick={() => { setError(null); setAttempt(value => value + 1); }}>Reintentar</Button> : null}
    </div>
  );
  if (!preview) return <p role="status" className="p-4 text-sm">Cargando documento…</p>;
  return preview.mime === "application/pdf" ? (
    <iframe title="Vista del documento actual" src={preview.url} tabIndex={0}
      referrerPolicy="no-referrer" className="h-[55dvh] min-h-64 w-full md:h-full" />
  ) : (
    <img alt="Documento actual" src={preview.url} className="max-h-[55dvh] w-full object-contain md:max-h-none"
      onError={() => {
        releaseRef.current();
        setPreview(null);
        setError({ message: "No se pudo mostrar la imagen del documento.", retry: false });
      }} />
  );
}
