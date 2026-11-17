import { describe, expect, it } from "vitest";
import { guidedDetail, hasGuidedChecklistCoverage, projectRenditionGuidance, readPersistedRefundProof,
  type RefundDraftGuidance, type RenditionGuidedItem, type RenditionGuidedSnapshot } from "@/lib/rendition-guided-preparation";
import { SETTLEMENT_PREPARATION_STEP as STEP } from "@/lib/settlement-preparation-vm";
import { emptyRefund, refundProof, refundSource } from "@/test-utils/global-refund";

function snapshot(overrides: Partial<RenditionGuidedSnapshot> = {}): RenditionGuidedSnapshot {
  return { requestId: "request", context: {}, frame: "1", items: [], canEdit: true, canWriteRefund: true,
    canGenerate: false, generated: false, generatedAligned: false,
    proof: { loading: false, persistedEligibleCount: 0 },
    finance: { loading: false, error: null, known: true, coherent: true, legacyBlocked: false,
      reconciliationRequired: false, noRefundRequired: false, required: "42.00", pending: "42.00", currency: "PEN",
      eligibleProofCount: 0, canFinalize: false, canSend: false }, ...overrides };
}
function item(code: string, overrides: Partial<RenditionGuidedItem> = {}): RenditionGuidedItem {
  return { id: code, code, title: "Pendiente", description: "Motivo completo del servidor", responsible: "Solicitante", status: "blocker", ...overrides };
}

describe("proyección guiada sin autoridad ni escrituras", () => {
  it.each(["TEMPORARY", "SYNC_PENDING", "SYNCED", "FAILED", "deleted", "foreign", "purpose", "allocation", "category"])("lectura documental excluye %s", kind => {
    const document = refundProof("proof", { upload_status: "PERMANENT" });
    if (["TEMPORARY", "SYNC_PENDING", "SYNCED", "FAILED"].includes(kind)) document.upload_status = kind;
    if (kind === "deleted") document.deleted_at = "2026-10-27";
    if (kind === "foreign") document.payment_request_id = "foreign";
    if (kind === "purpose") document.document_purpose = "EXTRA";
    if (kind === "allocation") { document.scope_type = "ALLOCATION"; document.request_allocation_id = "line"; }
    if (kind === "category") document.document_category = "INVOICE";
    expect(readPersistedRefundProof("request", [document], true, false, emptyRefund()).persistedEligibleCount).toBe(0);
  });

  it("constancia REQUEST persistida es independiente de finanzas; ALLOCATION exige vínculo y fuente actuales", () => {
    const requestProof = refundProof("proof", { upload_status: "PERMANENT" });
    expect(readPersistedRefundProof("request", [requestProof, requestProof], true, false, null).persistedEligibleCount).toBe(1);
    const allocationProof = { ...requestProof, scope_type: "ALLOCATION", request_allocation_id: "line" };
    expect(readPersistedRefundProof("request", [allocationProof], true, false, null).persistedEligibleCount).toBeNull();
    const baseline = emptyRefund();
    baseline.sources = [refundSource("C")];
    baseline.movements = [{ id: "saved", actual_amount: "42.00", justification: "Saldo", operation_reference: null,
      document_ids: [allocationProof.id], splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "42.00", amount_pen: "42.00" }] }];
    expect(readPersistedRefundProof("request", [allocationProof], true, false, baseline).persistedEligibleCount).toBe(1);
    baseline.sources = [];
    expect(readPersistedRefundProof("request", [allocationProof], true, false, baseline).persistedEligibleCount).toBe(0);
  });

  it.each(["loading", "refreshing", "error", "missing"])("documentos %s son desconocidos aunque quede una constancia anterior", kind => {
    const current = snapshot();
    current.proof = readPersistedRefundProof("request", [refundProof("old", { upload_status: "PERMANENT" })], false,
      kind === "loading" || kind === "refreshing", null);
    const result = projectRenditionGuidance(current);
    expect(result.proof?.state).toBe(kind === "loading" || kind === "refreshing" ? "checking" : "review");
    expect(result.proof?.label).toBe("Verificar constancia de devolución");
    expect(result.proof?.action?.targetId).not.toBe("global-return-proof-upload");
    if (kind === "error" || kind === "missing") expect(result.proof?.action).toMatchObject({ targetId: "documents", targetStep: STEP.REGISTER_RECEIPTS });
    expect(result.refund.action).toBeUndefined();
  });

  it("borrador local nunca completa constancia; finanzas desconocidas no borran un documento actual", () => {
    const current = snapshot();
    current.draft = { context: current.context, requestId: "request", reason: "save", targetId: "save", explanation: "Sin guardar" };
    expect(projectRenditionGuidance(current).proof?.state).toBe("pending");
    current.proof!.persistedEligibleCount = 1;
    Object.assign(current.finance, { known: false, error: "503" });
    expect(projectRenditionGuidance(current).proof?.state).toBe("complete");
    expect(projectRenditionGuidance(current).refund.state).toBe("review");
  });

  it("42 pendientes: constancia Paso 2 → registro Paso 3 → guardado autoritativo → generar", () => {
    const current = snapshot();
    let projection = projectRenditionGuidance(current);
    expect(projection.proof?.label).toBe("Adjuntar constancia de devolución");
    expect(projection.proof?.action).toMatchObject({ targetStep: STEP.REGISTER_RECEIPTS, targetId: "global-return-proof-upload" });
    expect(projection.refund.label).toMatch(/Distribuir devolución.*42/);
    expect(projection.refund.action).toBeUndefined();
    expect(projection.report.action).toBeUndefined();
    expect(projection.report.explanation).toBe("Antes de generar, registra la devolución.");
    current.finance.eligibleProofCount = 1;
    current.proof!.persistedEligibleCount = 1;
    projection = projectRenditionGuidance(current);
    expect(projection.refund.label).toMatch(/Distribuir devolución: S\/\s*42/);
    expect(projection.refund.action?.targetId).toBe("global-refund-first-amount");
    expect(projection.proof).toMatchObject({ state: "complete" });
    expect(projection.proof?.action).toBeUndefined();
    expect(projection.refund.action?.targetStep).toBe(STEP.GENERATE_AND_SUBMIT);
    current.finance.pending = "0.00"; current.finance.canFinalize = true; current.canGenerate = true;
    projection = projectRenditionGuidance(current);
    expect(projection.refund.state).toBe("complete");
    expect(projection.report.action).toMatchObject({ targetId: "rendition-generate", targetStep: STEP.GENERATE_AND_SUBMIT });
    expect(projection.send.state).not.toBe("complete");
  });

  it("no exige adjuntar constancia con G2 desconocido y luego reconoce EXACT sin devolución", () => {
    const current = snapshot();
    Object.assign(current.finance, { known: false, loading: true });
    expect(projectRenditionGuidance(current).proof).toMatchObject({ state: "checking", label: "Verificar constancia de devolución" });
    expect(projectRenditionGuidance(current).proof?.action).toBeUndefined();
    Object.assign(current.finance, { loading: false, error: "Lectura pendiente" });
    expect(projectRenditionGuidance(current).proof?.state).toBe("review");
    Object.assign(current.finance, { known: true, error: null, noRefundRequired: true, required: "0.00", pending: "0.00", canFinalize: true });
    expect(projectRenditionGuidance(current).proof).toBeNull();
  });

  it.each([
    ["amount", "Completar importe de devolución"], ["justification", "Completar justificación de devolución"],
    ["proof", "Vincular constancia"], ["distribution", "Revisar distribución"], ["save", "Guardar devolución"],
    ["review", "Revisar cambios de devolución"], ["unavailable", "Consultar estado de devolución"],
  ] as const)("borrador %s guía pero nunca acredita cobertura", (reason, label) => {
    const current = snapshot(); current.finance.eligibleProofCount = 1;
    const draft: RefundDraftGuidance = { context: current.context, requestId: current.requestId, reason,
      targetId: "specific-control", explanation: "Motivo del editor", operationId: "operation" };
    const projected = projectRenditionGuidance(current, draft);
    expect(projected.refund).toMatchObject({ label, state: "review", action: { targetId: "specific-control" } });
    expect(projected.report.action).toBeUndefined();
    expect(projected.send.state).not.toBe("complete");
    expect(current.finance.pending).toBe("42.00"); expect(current.canGenerate).toBe(false);
  });

  it("descarta borradores de otra solicitud y de una época anterior de la misma solicitud", () => {
    const current = snapshot();
    for (const mismatch of [{ context: {}, requestId: current.requestId }, { context: current.context, requestId: "other" }]) {
      const result = projectRenditionGuidance(current, { ...mismatch, reason: "save", targetId: "old-save", explanation: "Viejo" });
      expect(result.proof?.label).toBe("Adjuntar constancia de devolución");
      expect(result.refund.label).toMatch(/Distribuir devolución/);
    }
  });

  it("EXACT coherente cero no exige constancia ni inventa permiso de envío", () => {
    const current = snapshot();
    Object.assign(current.finance, { required: "0.00", pending: "0.00", noRefundRequired: true, canFinalize: true, canSend: null });
    current.canGenerate = true;
    const result = projectRenditionGuidance(current);
    expect(result.refund).toMatchObject({ label: "No requiere devolución", state: "complete" });
    expect(result.refund.action).toBeUndefined(); expect(result.report.action?.targetId).toBe("rendition-generate");
    expect(result.proof).toBeNull();
    expect(result.send).toMatchObject({ label: "Se comprobará al enviar", state: "review" });
  });

  it("guardado parcial 2 de 42 conserva pendientes 40", () => {
    const current = snapshot(); Object.assign(current.finance, { pending: "40.00", eligibleProofCount: 1 });
    current.proof!.persistedEligibleCount = 1;
    expect(projectRenditionGuidance(current).refund.label).toMatch(/Distribuir devolución: faltan S\/\s*40/);
    expect(projectRenditionGuidance(current).proof?.state).toBe("complete");
  });

  it.each(["DIFF", "UNKNOWN", "SOURCE_CHANGED", "CAS_STALE"])("fuente %s nunca dirige a adjuntar constancia", code => {
    const current = snapshot(); current.finance.coherent = false;
    current.items = [item(code, { description: "La fuente requiere revisión" })];
    const result = projectRenditionGuidance(current);
    expect(result.refund.label).toBe("Revisar fuente y datos del informe");
    expect(result.refund.action?.targetStep).toBe(STEP.GENERATE_AND_SUBMIT);
    expect(result.detail).toEqual(current.items);
  });

  it("error 503 consulta mediante el control de lectura, nunca No aplica", () => {
    const current = snapshot(); Object.assign(current.finance, { known: false, error: "No se pudo consultar" });
    const result = projectRenditionGuidance(current);
    expect(result.refund).toMatchObject({ label: "Consultar estado de devolución", state: "review", action: { targetId: "global-refund-refresh" } });
    expect(result.refund.explanation).toBe("No se pudo consultar");
  });

  it("legacy protegido y solo lectura no muestran acciones de escritura", () => {
    const current = snapshot({ canWriteRefund: false }); current.finance.legacyBlocked = true;
    expect(projectRenditionGuidance(current).refund.action).toBeUndefined();
    expect(projectRenditionGuidance(current).refund.label).toMatch(/responsable autorizado/);
    current.finance.legacyBlocked = false; current.canEdit = false;
    const result = projectRenditionGuidance(current);
    expect(result.refund.action).toBeUndefined(); expect(result.report.action).toBeUndefined();
    expect(result.refund.explanation).toMatch(/solo lectura/);
  });

  it.each(["ALLOCATION_WITHOUT_ROWS", "MISSING_ALLOCATION_COVERAGE", "UNCONFIRMED_RECEIPTS_PENDING", "UNCONFIRMED_RECEIPT_EVIDENCE"])("%s conserva contexto POA y destino documentos", code => {
    const current = snapshot({ items: [item(code, { allocationId: "line-A", documentId: "document" })] });
    const result = projectRenditionGuidance(current);
    expect(result.pending[0].action).toMatchObject({ targetStep: STEP.REGISTER_RECEIPTS, targetId: "settlement-documents-line-A", allocationId: "line-A" });
    expect(result.detail[0].documentId).toBe("document");
  });

  it.each(["LINE_RETURN_REQUIRED", "LINE_RETURN_PROOF_REQUIRED", "LINE_RETURN_JUSTIFICATION_REQUIRED", "LINE_RETURN_AMOUNT_MISMATCH", "FUTURE_UNKNOWN_CODE"])("%s permanece en detalle y tiene fallback", code => {
    const current = snapshot({ items: [item(code, { rowId: "row" })] });
    const result = projectRenditionGuidance(current);
    expect(result.pending[0]).toMatchObject({ label: "Revisar pendiente del informe", explanation: current.items[0].description });
    expect(result.detail[0]).toMatchObject({ code, rowId: "row" });
  });

  it("pendiente administrativo requiere la fuente real y responsable, no prueba bancaria", () => {
    const current = snapshot({ items: [item("LINE_RETURN_MISSING_EXECUTION")] });
    expect(projectRenditionGuidance(current).pending[0].label).toBe("Revisar fuente del anticipo con GIOF");
  });

  it("paridad incluye advertencias, informativos y mismo código para distintas POA", () => {
    const warning = item("BUDGET", { status: "warning", allocationId: "A" });
    const current = snapshot({ items: [warning, { ...warning, id: "other", allocationId: "B" },
      item("validation-ok", { status: "ok" }), item("UNKNOWN"), { ...warning }] });
    const result = projectRenditionGuidance(current);
    expect(result.detail).toHaveLength(4); expect(hasGuidedChecklistCoverage(current, result)).toBe(true);
    expect(hasGuidedChecklistCoverage(current, { ...result, detail: result.detail.filter(entry => entry.status !== "warning") })).toBe(false);
    expect(hasGuidedChecklistCoverage(current, { ...result, context: {} })).toBe(false);
    expect(hasGuidedChecklistCoverage(current, { ...result, frame: "old" })).toBe(false);
    expect(guidedDetail(current.items)).toEqual(result.detail);
  });

  it("archivo generado desactualizado y can_send false no pintan verde el envío", () => {
    const current = snapshot({ generated: true, canGenerate: true });
    const result = projectRenditionGuidance(current);
    expect(result.report).toMatchObject({ label: "Generar informe actualizado", state: "pending" });
    current.generatedAligned = true;
    expect(projectRenditionGuidance(current).send.state).toBe("review");
    current.finance.canSend = true;
    expect(projectRenditionGuidance(current).send.state).toBe("complete");
  });

  it("un borrador nuevo impide que capacidades anteriores pinten cobertura o envío verde", () => {
    const current = snapshot({ generated: true, generatedAligned: true, canGenerate: true });
    Object.assign(current.finance, { canFinalize: true, canSend: true });
    current.draft = { context: current.context, requestId: current.requestId, reason: "save", targetId: "global-refund-save", explanation: "Sin guardar" };
    const result = projectRenditionGuidance(current);
    expect(result.refund.state).toBe("review"); expect(result.report.state).toBe("pending");
    expect(result.report.action).toBeUndefined();
    expect(result.send.state).toBe("review");
  });
});

describe("guided copy in plain language", () => {
  const systemJargon = /servidor|control existente|lectura actual/;

  it("names a covered return «Devolución registrada» without system jargon", () => {
    const result = projectRenditionGuidance(snapshot({ finance: { ...snapshot().finance, canFinalize: true, pending: "0.00" } }));
    expect(result.refund).toMatchObject({ label: "Devolución registrada", state: "complete" });
    expect(result.refund.explanation).not.toMatch(systemJargon);
  });

  it("tells the requester they can generate and send without system jargon", () => {
    const ready = projectRenditionGuidance(snapshot({ canGenerate: true }));
    expect(ready.report.explanation).toBe("Ya puedes generar el informe.");
    expect(ready.report.action?.message).toBe("Ya puedes generar el informe.");
    const aligned = projectRenditionGuidance(snapshot({ generated: true, generatedAligned: true, finance: { ...snapshot().finance, canSend: true } }));
    const pendingSend = projectRenditionGuidance(snapshot());
    for (const text of [aligned.send.explanation, pendingSend.send.explanation]) expect(text).not.toMatch(systemJargon);
  });
});
