import { describe, expect, it } from "vitest";

import { ApiRequestError } from "@/lib/api-client";
import { API_ERROR_GENERIC_MESSAGE, getApiErrorMessage, getApiErrorMessages } from "@/lib/requests";

const UUID = "3f2a9c1e-8b7d-4e6f-9a0b-1c2d3e4f5a6b";

function apiError(status: number, message: string | string[], code?: string): ApiRequestError {
  return new ApiRequestError(status, {
    statusCode: status, message, error: "Error", timestamp: "2026-11-16T00:00:00.000Z",
    path: "/requests/req-1/rendition-report/refunds", ...(code ? { code } : {}),
  } as ConstructorParameters<typeof ApiRequestError>[1]);
}

function expectNoMachineText(messages: string[]): void {
  for (const message of messages.filter(item => !item.startsWith("Código: "))) {
    expect(message).not.toMatch(/[A-Z]{2,}_[A-Z_]+/);
    expect(message).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
    expect(message).not.toMatch(/\b(the|must|required|reload|exception|server|servidor|fuente|concilia)\b/i);
  }
}

describe("API error safety net", () => {
  it("translates a code the server sent as the message of a generic 409", () => {
    const messages = getApiErrorMessages(apiError(409, "GLOBAL_REFUND_NOT_EDITABLE", "CONFLICT"));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("La devolución ya no se puede cambiar");
    expectNoMachineText(messages);
  });

  it("replaces an unknown code with the Spanish fallback and keeps the code only as support text", () => {
    expect(getApiErrorMessages(apiError(409, "SOME_NEW_RULE_FAILED", "CONFLICT"))).toEqual([
      API_ERROR_GENERIC_MESSAGE, "Código: SOME_NEW_RULE_FAILED",
    ]);
    expect(API_ERROR_GENERIC_MESSAGE).toBe(
      "No pudimos completar la acción. Recarga la página y, si vuelve a pasar, avisa a Finanzas (GIOF).",
    );
  });

  it("replaces a code-prefixed message with the fallback and the prefix code", () => {
    expect(getApiErrorMessages(apiError(409, "SOME_LEGACY_STATE: Hay registros anteriores", "CONFLICT"))).toEqual([
      API_ERROR_GENERIC_MESSAGE, "Código: SOME_LEGACY_STATE",
    ]);
  });

  it("never shows a UUID from the server", () => {
    expect(getApiErrorMessages(apiError(409, `La fila ${UUID} no coincide`, "ROW_MISMATCH_X"))).toEqual([
      API_ERROR_GENERIC_MESSAGE, "Código: ROW_MISMATCH_X",
    ]);
  });

  it.each([
    [409, "A registered payment is required.", "UNKNOWN_BUSINESS_CONFLICT", ["Código: UNKNOWN_BUSINESS_CONFLICT"]],
    [409, "Conflict Exception", "UNKNOWN_CONFLICT", ["Código: UNKNOWN_CONFLICT"]],
    [409, "payment must be registered before uploading", undefined, []],
    [500, "Internal server error", undefined, []],
  ])("replaces English-only text (%s %s)", (status, message, code, support) => {
    expect(getApiErrorMessages(apiError(status, message, code))).toEqual([API_ERROR_GENERIC_MESSAGE, ...support]);
  });

  it("does not show the generic status code the HTTP filter adds", () => {
    expect(getApiErrorMessages(apiError(409, "Current global refund evidence requires review", "CONFLICT"))).toEqual([
      API_ERROR_GENERIC_MESSAGE,
    ]);
  });

  it("keeps a good Spanish message from the server", () => {
    expect(getApiErrorMessages(apiError(409, "La fuente cambió. Recarga el comprobante.", "UNKNOWN_CONFLICT"))).toEqual([
      "La fuente cambió. Recarga el comprobante.",
    ]);
    expect(getApiErrorMessages(apiError(400, ["Campo requerido", "Monto inválido"]))).toEqual(["Campo requerido", "Monto inválido"]);
  });

  it("collapses several technical lines into one fallback", () => {
    expect(getApiErrorMessages(apiError(400, ["SOME_RULE_A", "SOME_RULE_B"], "BAD_REQUEST"))).toEqual([
      API_ERROR_GENERIC_MESSAGE, "Código: SOME_RULE_A",
    ]);
  });

  it("hides a browser transport error behind the fallback", () => {
    expect(getApiErrorMessages(new TypeError("Failed to fetch"))).toEqual([API_ERROR_GENERIC_MESSAGE]);
    expect(getApiErrorMessages(new Error("Conflicto desconocido"))).toEqual(["Conflicto desconocido"]);
  });

  it.each([
    "GLOBAL_REFUND_NOT_EDITABLE", "GLOBAL_REFUND_REPORT_NOT_EDITABLE", "GLOBAL_REFUND_NOT_READY", "GLOBAL_REFUND_REVISION_STALE",
    "GLOBAL_REFUND_PLAN_CHANGED", "GLOBAL_REFUND_GENERATED_STALE", "GLOBAL_REFUND_PROOF_REQUIRED", "GLOBAL_REFUND_PROOF_INELIGIBLE",
    "GLOBAL_REFUND_PROOF_REUSED", "GLOBAL_REFUND_PROOF_LINKED", "GLOBAL_REFUND_COVERAGE_REQUIRED", "GLOBAL_REFUND_OVER_REGISTERED",
    "GLOBAL_REFUND_SPLIT_SUM_MISMATCH", "GLOBAL_REFUND_SOURCE_CAP_EXCEEDED", "GLOBAL_REFUND_LINE_NOTE_REQUIRED",
    "GLOBAL_REFUND_POSITIVE_AMOUNT_REQUIRED", "GLOBAL_REFUND_ACCESS_DENIED", "GLOBAL_REFUND_EXPORT_PENDING",
    "GLOBAL_REFUND_LEGACY_REVIEW_REQUIRED", "GLOBAL_REFUND_SOMETHING_NEW",
    "RECEIPT_SOURCE_STALE", "RECEIPT_SOURCE_REPAIR_REQUIRED", "RECEIPT_SOURCE_NOT_INCLUDED", "RECEIPT_OCR_BUSY",
    "REXAN_REFUND_RECONCILIATION_REQUIRED", "REXAN_REFUND_TRANSITION_STALE", "REXAN_REFUND_SOURCE_UNAVAILABLE",
    "REXAN_REFUND_BANK_RECONCILIATION_REQUIRED",
    "SETTLEMENT_FUNDING_UNAVAILABLE", "SETTLEMENT_FUNDING_CURRENT_REPORT_CONFLICT", "SETTLEMENT_FUNDING_SOMETHING_NEW",
    "NO_RETURN_EVIDENCE", "DOCUMENT_FILE_EMPTY", "DOCUMENT_CATEGORY_NOT_ALLOWED_FOR_REQUEST",
    "DUPLICATE_REVIEW_STALE", "DUPLICATE_REVIEW_LOCKED", "DUPLICATE_REVIEW_INVALID",
  ])("explains %s in plain Spanish whether it comes as code or as message", (code) => {
    const byCode = getApiErrorMessages(apiError(409, "Reload the current receipt and retry", code));
    const byMessage = getApiErrorMessages(apiError(409, code, "CONFLICT"));
    expect(byCode[0]).not.toBe(API_ERROR_GENERIC_MESSAGE);
    expect(byMessage).toEqual(byCode);
    expectNoMachineText(byCode);
  });

  it.each([
    ["NO_RETURN_EVIDENCE", "Para generar el informe, primero registra la devolución del dinero que no usaste. Adjunta la constancia en el paso 2 «Registra comprobantes» › «Constancias de devolución general» y regístrala en el paso 3 «Genera y envía» › «Distribuir devolución». Después vuelve a generar el informe."],
    ["GLOBAL_REFUND_NOT_READY", "Para enviar, primero termina de registrar la devolución en el paso 3."],
    ["RECEIPT_OCR_BUSY", "Todavía estamos leyendo el comprobante. Espera unos segundos."],
    ["GLOBAL_REFUND_SOMETHING_NEW", "La devolución cambió. Recarga la página."],
  ])("shows the server's own Spanish message for the mapped code %s as-is", (code, message) => {
    expect(getApiErrorMessages(apiError(409, message, code))).toEqual([message]);
  });

  it("uses the mapped text when the server sends an empty, English or code-like message for a mapped code", () => {
    for (const message of ["", "Current global refund evidence requires review", "NO_RETURN_EVIDENCE", "Backend message", "Foreign"]) {
      const messages = getApiErrorMessages(apiError(409, message, "NO_RETURN_EVIDENCE"));
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain("paso 2 «Registra comprobantes»");
      expect(messages[0]).not.toContain("Documentos");
    }
  });

  it("does not take English text that contains «no» for Spanish", () => {
    const englishWithNo = "Work item is no longer editable in this pool";
    expect(getApiErrorMessages(apiError(409, englishWithNo, "GIOF_LIFECYCLE_CONFLICT"))).toEqual([
      "Este trabajo no está disponible para edición en su estado actual. Actualiza la bandeja.",
    ]);
    expect(getApiErrorMessages(apiError(409, englishWithNo, "UNKNOWN_LIFECYCLE_RULE"))).toEqual([
      API_ERROR_GENERIC_MESSAGE, "Código: UNKNOWN_LIFECYCLE_RULE",
    ]);
    expect(getApiErrorMessages(new Error(englishWithNo))).toEqual([API_ERROR_GENERIC_MESSAGE]);
  });

  it("keeps a genuine Spanish server message for a specific mapped code", () => {
    const serverMessage = "Este trabajo ya no está en tu bandeja. Actualiza la bandeja para ver su estado.";
    expect(getApiErrorMessages(apiError(409, serverMessage, "GIOF_LIFECYCLE_CONFLICT"))).toEqual([serverMessage]);
  });

  it.each([
    [400, "La referencia, constancia y tipo de cambio final deben confirmarse atómicamente.", "PAYMENT_DETAILS_INCOMPLETE"],
    [409, "Los montos no coincidían con el informe vigente.", "AMOUNTS_CHANGED"],
    [409, "Ya existe un área con nombre 'Unidad de Análisis'.", "AREA_NAME_TAKEN"],
    [409, "Otros cambios podrían perderse. Actualiza la bandeja antes de seguir.", "GIOF_LIFECYCLE_CONFLICT"],
  ])("keeps a Spanish server message whose accented words contain English letters (%s)", (status, message, code) => {
    expect(getApiErrorMessages(apiError(status, message, code))).toEqual([message]);
  });

  it("says there is no money to return for GLOBAL_REFUND_RETURN_REQUIRED, as the server means", () => {
    expect(getApiErrorMessages(apiError(400, "Refund proof is not required", "GLOBAL_REFUND_RETURN_REQUIRED"))).toEqual([
      "Esta rendición no tiene dinero por devolver, así que no necesita una constancia de devolución.",
    ]);
  });

  it.each([
    ["SESSION_REJECTED", "Tu sesión terminó. Vuelve a iniciar sesión."],
    ["SESSION_UNAVAILABLE", "No pudimos conectar. Revisa tu conexión y vuelve a intentarlo."],
  ])("explains an ended session (%s) without a support code", (code, message) => {
    expect(getApiErrorMessages(apiError(401, "Session expired", code))).toEqual([message]);
  });

  it("names any file, not a payment proof, when the upload is too large", () => {
    const message = getApiErrorMessage(apiError(413, "Document file exceeds the maximum allowed size", "DOCUMENT_FILE_TOO_LARGE"));
    expect(message).toBe("El archivo supera el máximo permitido de 10 MB.");
  });
});
