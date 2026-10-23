import { describe, expect, it } from "vitest";
import { getOtherDocumentBusinessMetadata, getRequestDocumentBusinessDisplayName, getRequestDocumentDisplayName } from "@/lib/requests";
import type { RequestDocument } from "@/types/requests";

function document(overrides: Partial<RequestDocument> = {}): RequestDocument {
  return {
    id: "doc-1", payment_request_id: "request-1", document_category: "OTHER",
    original_filename: "diagram.jpg", safe_filename: "safe.jpg", mime_type: "image/jpeg",
    size_bytes: 4, upload_status: "PERMANENT", storage_provider: "DRIVE", created_at: "2026-10-20T00:00:00Z",
    ...overrides,
  };
}

describe("phase03 3.3: nombre comercial documental solo para presentación", () => {
  it.each([
    { request_other_document_v1: { display_name: "Acta de reunión", display_filename: "Acta de reunión.jpg", title_source: "CUSTOM" } },
    { request_other_document_v1: { display_name: "Informe.PNG", title_source: "CUSTOM" } },
    { supplier_document_v2: { display_name: "Anexo Ñ & O'Connor #2", original_filename: "diagram.jpg" } },
    { request_other_document_v1: { display_name: "  Reunión ágil  ", title_source: "CUSTOM" } },
    { request_other_document_v1: { display_name: "<img onerror='alert(1)'>", title_source: "CUSTOM" } },
    { request_other_document_v1: { title_source: "ORIGINAL_FILENAME", original_filename: "original.jpg" } },
    { request_other_document_v1: { display_name: 42 } },
    null,
    undefined,
  ])("reutiliza exactamente el parser existente y conserva el filename original: %j", (metadata) => {
    const source = document({ metadata_json: metadata });
    const before = structuredClone(source);
    expect(getRequestDocumentBusinessDisplayName(source)).toBe(getOtherDocumentBusinessMetadata(source).displayName);
    expect(getRequestDocumentDisplayName(source)).toBe("diagram.jpg");
    expect(source).toEqual(before);
  });

  it.each(["INVOICE", "SALES_RECEIPT", "RECEIPT", "QUOTATION", "CONTRACT", "RETURN_PROOF", "UNKNOWN"])("ignora metadata de nombre OTHER para categoría %s", (category) => {
    const source = document({ document_category: category as RequestDocument["document_category"], metadata_json: { request_other_document_v1: { display_filename: "No reemplazar.jpg" } } });
    expect(getRequestDocumentBusinessDisplayName(source)).toBe("diagram.jpg");
  });

  it("usa el nombre comercial confirmado sin añadir ni duplicar extensiones", () => {
    expect(getRequestDocumentBusinessDisplayName(document({ metadata_json: { request_other_document_v1: { display_name: "documentodeprueba", display_filename: "documentodeprueba.jpg" } } }))).toBe("documentodeprueba.jpg");
    expect(getRequestDocumentBusinessDisplayName(document({ metadata_json: { request_other_document_v1: { display_name: "Acta.PNG" } } }))).toBe("Acta.PNG");
  });
});
