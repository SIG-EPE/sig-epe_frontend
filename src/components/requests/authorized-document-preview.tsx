"use client";

import { useEffect, useRef, useState } from "react";
import { ApiRequestError, type ApiDownloadResult } from "@/lib/api-client";

interface AuthorizedDocumentPreviewProps {
  resourceKey: string;
  load: (signal: AbortSignal) => Promise<ApiDownloadResult>;
}

interface Preview {
  url: string;
  mime: string;
}

// La clave representa una autorización/recurso, nunca el token literal ni los campos editables.
export function AuthorizedDocumentPreview(props: AuthorizedDocumentPreviewProps) {
  return <ActivePreview key={props.resourceKey} {...props} />;
}

function ActivePreview({ load }: AuthorizedDocumentPreviewProps) {
  const loader = useRef(load);
  loader.current = load;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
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
          throw new Error("unsupported");
        }
        url = URL.createObjectURL(result.blob);
        // También libera una URL huérfana si se invalida durante la publicación.
        if (!active || controller.signal.aborted) { release(); return; }
        setPreview({ url, mime });
      } catch (caught) {
        if (!active || controller.signal.aborted) return;
        release();
        setError(caught instanceof ApiRequestError && [403, 404].includes(caught.status)
          ? "El documento no está disponible para esta revisión."
          : "No se pudo mostrar el documento. Solo se admiten PDF, JPEG o PNG.");
      }
    })();
    return () => { active = false; controller.abort(); release(); };
  }, []);

  if (error) return <p role="alert" className="p-4 text-sm text-muted-foreground">{error} Puedes seguir corrigiendo los datos.</p>;
  if (!preview) return <p role="status" className="p-4 text-sm">Cargando documento…</p>;
  return preview.mime === "application/pdf" ? (
    <iframe title="Vista del documento actual" src={preview.url} tabIndex={0}
      referrerPolicy="no-referrer" className="h-[55dvh] min-h-64 w-full md:h-full" />
  ) : (
    <img alt="Documento actual" src={preview.url} className="max-h-[55dvh] w-full object-contain md:max-h-none"
      onError={() => {
        releaseRef.current();
        setPreview(null);
        setError("No se pudo mostrar la imagen del documento.");
      }} />
  );
}
