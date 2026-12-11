import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { EditRequestPage } from "@/components/requests/edit-request-page";
import { bumpQueryCacheSessionGeneration, clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { RequestDocument, RequestEditor, RequestRenditionReport, RequestReceiptReview } from "@/types/requests";
import { makeEditor } from "./fixtures/editor-fixtures";
import { emptyRefund, refundProof as baseRefundProof, refundSource } from "@/test-utils/global-refund";
import { refundDraftFromRead } from "@/lib/global-refund-draft";
import { globalRefundReportSource } from "@/lib/global-refund";
import type { GlobalRefundCurrentRead, GlobalRefundMovementInput, PatchGlobalRefundEvidenceInput } from "@/types/global-refund";
import { guidedDetail, type RenditionGuidedSnapshot } from "@/lib/rendition-guided-preparation";

const probes = vi.hoisted(() => ({
  requestId: "editor-1",
  step: "review",
  push: vi.fn(),
  refetch: null as null | ((options?: { background?: boolean; force?: boolean }) => Promise<void>),
  refetchReport: null as null | (() => Promise<void>),
  refetchDocuments: null as null | (() => Promise<void>),
  reportSource: "",
  guidedSnapshot: undefined as RenditionGuidedSnapshot | undefined,
  publicationGate: null as Promise<void> | null,
  cardReadOnly: false,
}));

// Observa el contrato publicado por la tarjeta real sin sustituir sus recursos.
vi.mock("@/components/requests/structured-rendition-report-card", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/requests/structured-rendition-report-card")>();
  return { ...actual, StructuredRenditionReportCard: (props: Parameters<typeof actual.StructuredRenditionReportCard>[0]) =>
    <actual.StructuredRenditionReportCard {...props} readOnly={props.readOnly || probes.cardReadOnly} onChanged={async () => {
      await props.onChanged?.();
      await probes.publicationGate;
    }} onReadinessChange={(ready, messages, snapshot) => {
      probes.guidedSnapshot = snapshot;
      props.onReadinessChange?.(ready, messages, snapshot);
    }} /> };
});

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: probes.requestId }),
  useSearchParams: () => new URLSearchParams(`step=${probes.step}`),
  useRouter: () => ({ push: probes.push, replace: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/use-drive-projection-polling", () => ({ useDriveProjectionPolling: vi.fn() }));
// Solo observamos el refetch del caller real; no sustituimos su estado ni sus lecturas.
vi.mock("@/hooks/use-request-editor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-request-editor")>();
  return {
    ...actual,
    useRequestEditor: (id?: string) => {
      const result = actual.useRequestEditor(id);
      probes.refetch = result.refetch;
      return result;
    },
  };
});
vi.mock("@/hooks/use-requests", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/use-requests")>();
  return {
    ...actual,
    useRequestDocuments: (...args: Parameters<typeof actual.useRequestDocuments>) => {
      const result = actual.useRequestDocuments(...args);
      if (args[1]?.enabled !== false) probes.refetchDocuments = () => result.refetch({ background: true });
      return result;
    },
    useRequestRenditionReport: (id?: string, enabled = true) => {
      const result = actual.useRequestRenditionReport(id, enabled);
      if (enabled) {
        probes.refetchReport = () => result.refetch({ background: true });
    probes.reportSource = globalRefundReportSource(result.report);
      }
      return result;
    },
  };
});

const actor: AuthUser = {
  id: "owner", firstName: "Persona", lastName: "Prueba", email: null,
  documentNumber: "00000000", role: { code: "SOLICITANTE_EPE", name: "Solicitante" },
  onboardingCompleted: true, authSource: "LOCAL",
};

function editor(id = "editor-1"): RequestEditor {
  const source = makeEditor();
  return makeEditor({
    id, request_type: "ADVANCE_SETTLEMENT", status: "OBSERVED", related_request_id: "advance-1",
    concept: "Rendición de prueba", beneficiary_name: "Beneficiario original", bank_account: "001",
    relatedRequest: {
      id: "advance-1", request_code: "ANT-1", sequential_number: "1", request_type: "ADVANCE",
      status: "PAID", requested_amount: "120.00", currency: "PEN", concept: "Anticipo de prueba",
      requester_id: "owner", created_at: "2026-10-19T00:00:00Z",
    },
    allocations: source.allocations.map((allocation) => ({ ...allocation, payment_request_id: id })),
  });
}

function report(source: RequestEditor): RequestRenditionReport {
  const coverage = source.allocations.map((allocation) => {
    if (!allocation.id) throw new Error("El informe requiere el ID autoritativo de asignación");
    return {
      request_allocation_id: allocation.id, planned_amount: Number(allocation.amount),
      row_total_amount: 110, paid_base_amount: 120, rendered_amount: 110,
      expected_return_amount: 10, returned_amount: 0, excess_amount: 0,
      row_count: 1, has_rows: true, line_return: null, return_validation_status: "MISSING_PROOF",
    };
  });
  return {
    id: `report-${source.id}`, request_id: source.id, status: "OBSERVED", total_amount: 110, currency: "PEN",
    settlement_report_document_id: null, drive_sync_status: "SYNC_PENDING", drive_sync_error: null,
    submitted_at: null, exported_at: null,
    rows: [{
      id: "row-1", report_id: `report-${source.id}`, request_id: source.id,
      request_allocation_id: coverage[0].request_allocation_id, request_document_id: "receipt-doc",
      request_receipt_id: null, request_ocr_extraction_id: null, row_type: "MANUAL_EXTRA",
      purchase_date: "2026-10-19", provider_name: "Proveedor", receipt_number: null, detail: "Gasto de prueba",
      amount: 110, currency: "PEN", review_status: "SUBMIT_READY", source_snapshot: null,
      created_at: "2026-10-19T00:00:00Z", updated_at: "2026-10-19T00:00:00Z",
    }],
    totals: { total_amount: 110, by_allocation: coverage, missing_allocations: [] },
    allocation_coverage: coverage,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

function refundProof(id: string, overrides: Partial<RequestDocument> = {}) {
  return baseRefundProof(id, { upload_status: "PERMANENT", ...overrides });
}

function server() {
  let current = editor();
  let currentReport = report(current);
  let documents: RequestDocument[] = [];
  let receipts: RequestReceiptReview[] = [];
  let uploadGate: Promise<void> | null = null;
  let saveGate: Promise<void> | null = null;
  let rejectSave = false;
  let failDocumentRead = false;
  let failRefundRead = false;
  let refundReadGate: Promise<void> | null = null;
  let generationReadGate: Promise<void> | null = null;
  let nextGenerationReadGate: Promise<void> | null = null;
  let generationReportGate: Promise<void> | null = null;
  let rejectGeneration = false;
  let loseGenerationResponse = false;
  let global: GlobalRefundCurrentRead = { ...emptyRefund(), current_outcome: "RETURN", evidence_contract_version: 2,
    evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true }, required: "10.00", pending: "10.00", sources: [{ ...refundSource("C", "10.00"),
    budget_planning_line_id: "poa-1", org_unit_id: "unit-1", original_amount: "120.00", original_amount_pen: "120.00" }] };
  const calls: { path: string; search: string; method: string; body: RequestInit["body"]; reportSource: string }[] = [];
  function json(data: unknown) {
    return new Response(JSON.stringify({ data }), { headers: { "Content-Type": "application/json" } });
  }
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const { pathname: path, search } = new URL(String(input));
    const method = init?.method ?? "GET";
    calls.push({ path, search, method, body: init?.body, reportSource: probes.reportSource });
    if (path === "/requests/lookups/planning-lines/hydrate") return json({ items: [], unavailable_ids: [] });
    const root = `/requests/${current.id}`;
    if (path === root && search === "?view=editor") return json(current);
    if (path === `${root}/settlement-context`) return json({
      settlement: { id: current.id, request_code: current.request_code, sequential_number: current.sequential_number,
        request_type: current.request_type, status: current.status, requested_amount: current.requested_amount,
        currency: current.currency, concept: current.concept, related_request_id: current.related_request_id },
      original_advance: { id: "advance-1", request_code: "ANT-1", sequential_number: "1", requested_amount: "120.00",
        currency: "PEN", concept: "Anticipo de prueba", requester_id: "owner", beneficiary_name: "Beneficiario original",
        budget_planning_line_id: null, scheduled_rendition_at: null, paid_at: "2026-10-19T00:00:00Z",
        disbursed_at: null, amount_disbursed: "120.00" },
      payment: { id: "payment-1", paid_at: "2026-10-19T00:00:00Z", amount_paid: "120.00", proof_document_id: null,
        proof_pending: false, details_pending: false, operation_reference: "original-payment" },
      due_date: null, rexan: null, original_advance_documents: [], settlement_documents: documents,
    });
    if (path === `${root}/rendition-report/refunds` && method === "GET") {
      await generationReadGate; await refundReadGate;
      if (failRefundRead) { failRefundRead = false; return new Response(JSON.stringify({ message: "Lectura pendiente", statusCode: 503 }), { status: 503 }); }
      return json(global);
    }
    if (path === `${root}/rendition-report/refunds` && method === "PATCH") {
      await saveGate;
      if (rejectSave) return new Response(JSON.stringify({ message: "Guardado rechazado", statusCode: 400 }), { status: 400 });
      const body = JSON.parse(String(init?.body)) as PatchGlobalRefundEvidenceInput;
      // Contrato real: omitir no elimina; solo remove_movement_ids retira registros.
      const proposed = new Map(refundDraftFromRead(global).filter(row => !body.remove_movement_ids.includes(row.id)).map(row => [row.id, row]));
      body.movements.forEach(row => proposed.set(row.id, row));
      const movements = [...proposed.values()];
      const registered = movements.reduce((total, row) => total + Number(row.actual_amount), 0).toFixed(2);
      global = { ...global, refund_id: "refund", revision: String(Number(global.revision) + 1), registered, pending: (10 - Number(registered)).toFixed(2),
        can_finalize: registered === "10.00", can_generate_report: registered === "10.00", can_send: false,
        status: registered === "10.00" ? "COMPLETE" : "PENDING", export_blocker: registered === "10.00" ? null : "GLOBAL_REFUND_NOT_READY",
        sources: global.sources.map(source => {
           const amount = movements.flatMap(row => row.splits).filter(split => split.source_allocation_id === source.source_allocation_id)
            .reduce((total, split) => total + Number(split.amount), 0);
          return { ...source, registered_return_amount: amount.toFixed(2), remaining_return_amount: (Number(source.required_return_amount) - amount).toFixed(2) };
        }),
        movements: movements.map(row => ({ ...row, operation_reference: row.operation_reference ?? null,
          splits: row.splits.map(split => ({ ...split, justification: "justification" in split ? split.justification as string | null : null,
            justification_inherited: !("justification" in split) || split.justification === null, amount_pen: split.amount })) })) };
      currentReport = { ...currentReport, status: "DRAFT", settlement_report_document_id: null };
      return json({ revision: global.revision });
    }
    if (path === `${root}/rendition-report/validate`) {
      currentReport = { ...currentReport, status: "READY" };
      return json({ report: currentReport, ready: true, blockers: [] });
    }
    if (path === `${root}/rendition-report/generate`) {
      if (rejectGeneration) {
        global = { ...global, accepted_rows_coherent: false, coherence: { state: "DIFF", accepted_rows_coherent: false, rows: [] },
          can_finalize: false, can_generate_report: false, can_send: false };
        return new Response(JSON.stringify({ message: "GLOBAL_REFUND_SOURCE_NOT_COHERENT: Revisa las filas aceptadas", statusCode: 409 }), { status: 409 });
      }
      generationReadGate = nextGenerationReadGate;
      const document = refundProof("generated", { payment_request_id: current.id, document_category: "SETTLEMENT_REPORT", original_filename: "Informe.xlsx" });
      documents = [...documents, document];
      currentReport = { ...currentReport, status: "EXPORTED", settlement_report_document_id: document.id, drive_sync_status: "SYNCED" };
      global = { ...global, can_send: true, plan_fingerprint: "f".repeat(64), captured_plan_fingerprint: "f".repeat(64) };
      if (loseGenerationResponse) throw new TypeError("Failed to fetch: private transport detail");
      return json({ report: currentReport, document });
    }
    if (path === `${root}/rendition-report`) {
      if (currentReport.status === "EXPORTED") await generationReportGate;
      return json(currentReport);
    }
    if (path === `${root}/rendition-report/rows/manual` && method === "POST") {
      const body = JSON.parse(String(init?.body)) as { request_document_id: string; request_allocation_id: string; purchase_date: string; provider_name: string; detail: string; amount: number };
      const row: RequestRenditionReport["rows"][number] = { ...currentReport.rows[0], ...body, id: "manual-rhe-row", request_receipt_id: null, request_ocr_extraction_id: null,
        row_type: "MANUAL_EXTRA", source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: body.request_document_id, request_allocation_id: body.request_allocation_id, currency: current.currency } };
      const total = currentReport.totals.total_amount + row.amount;
      currentReport = { ...currentReport, rows: [...currentReport.rows, row], total_amount: total, totals: { ...currentReport.totals, total_amount: total } };
      return json(row);
    }
    if (path === `${root}/rendition-report/rows/manual-rhe-row` && method === "PATCH") {
      const body = JSON.parse(String(init?.body)) as Partial<RequestRenditionReport["rows"][number]>;
      const rows = currentReport.rows.map(row => row.id === "manual-rhe-row" ? { ...row, ...body } : row);
      const total = rows.reduce((sum, row) => sum + row.amount, 0);
      currentReport = { ...currentReport, rows, total_amount: total, totals: { ...currentReport.totals, total_amount: total } };
      return json(rows.find(row => row.id === "manual-rhe-row"));
    }
    if (path === `${root}/rendition-report/rows/fiscal-row` && method === "DELETE") {
      currentReport = { ...currentReport, rows: currentReport.rows.filter(row => row.id !== "fiscal-row"), total_amount: 10, totals: { ...currentReport.totals, total_amount: 10 } };
      return json({ success: true });
    }
    if (path === `${root}/receipts`) return json(receipts);
    if (path === `${root}/receipts/fiscal` && method === "PATCH") {
      const body = JSON.parse(String(init?.body)) as { request_allocation_id: string };
      receipts = receipts.map(review => ({ ...review, receipt: { ...review.receipt, ...body, confirmed_at: null, confirmed_by_id: null } }));
      return json(receipts[0]);
    }
    if (path === `${root}/receipts/fiscal/confirm` && method === "POST") {
      receipts = receipts.map(review => ({ ...review, receipt: { ...review.receipt, confirmed_at: "2026-10-23T00:00:00Z", confirmed_by_id: "owner" } }));
      return json(receipts[0]);
    }
    if (path === `${root}/rendition-report/rows/from-receipt/fiscal` && method === "POST") {
      const receipt = receipts[0].receipt;
      if (!receipt.request_allocation_id || !receipt.document_id) throw new Error("La inclusión requiere una POA y un documento guardados");
      const row: RequestRenditionReport["rows"][number] = { ...currentReport.rows[0], id: "fiscal-row", request_allocation_id: receipt.request_allocation_id,
         request_document_id: receipt.document_id, request_receipt_id: receipt.id, row_type: "OCR_RECEIPT", amount: 27, detail: "Gasto fiscal de prueba",
        source_snapshot: { source: "OCR_RECEIPT", receipt_id: receipt.id, document_id: receipt.document_id, request_allocation_id: receipt.request_allocation_id, currency: "PEN" } };
      currentReport = { ...currentReport, rows: [...currentReport.rows, row], total_amount: 37, totals: { ...currentReport.totals, total_amount: 37 } };
      return json(row);
    }
    if (path.endsWith("/documents") && method === "POST") {
      const requestId = path.split("/")[2];
      const body = init?.body;
      if (!(body instanceof FormData)) throw new Error("Se esperaba FormData");
      const file = body.get("file");
      if (!(file instanceof File)) throw new Error("Se esperaba un archivo");
      await uploadGate;
      const saved: RequestDocument = {
        id: `proof-${requestId}`, payment_request_id: requestId,
        request_allocation_id: body.get("scope_type") === "REQUEST" ? null : String(body.get("request_allocation_id")),
        scope_type: body.get("scope_type") === "REQUEST" ? "REQUEST" : "ALLOCATION",
        document_category: "RETURN_PROOF", original_filename: file.name, safe_filename: file.name,
        mime_type: file.type, size_bytes: file.size, upload_status: "PERMANENT", storage_provider: "DRIVE",
        created_at: "2026-10-20T00:00:00Z",
      };
      if (requestId === current.id) documents = [...documents, saved];
      return json(saved);
    }
    if (path === `${root}/documents`) {
      if (failDocumentRead) { failDocumentRead = false; return new Response(JSON.stringify({ message: "GET documentos falló", statusCode: 503 }), { status: 503 }); }
      return json(documents);
    }
    throw new Error(`Ruta no prevista en fixture: ${method} ${path}${search}`);
  });
  vi.stubGlobal("fetch", fetch);
  return {
    calls,
    failNextDocumentRead() { failDocumentRead = true; },
    failNextRefundRead() { failRefundRead = true; },
    pauseRefundRead() { const gate = deferred(); refundReadGate = gate.promise; return gate.resolve; },
    prepareGeneration() { global = { ...global, refund_id: "refund", can_finalize: true, can_generate_report: true, registered: "10.00", pending: "0.00" }; currentReport = { ...currentReport, status: "READY" }; },
    pauseGenerationRead() { const gate = deferred(); nextGenerationReadGate = gate.promise; return gate.resolve; },
    pauseGenerationReport() { const gate = deferred(); generationReportGate = gate.promise; return gate.resolve; },
    rejectGeneration() { rejectGeneration = true; },
    loseGenerationResponse() { loseGenerationResponse = true; },
    denyGeneration(value: false | undefined) {
      if (value === undefined) Reflect.deleteProperty(global, "can_generate_report");
      else global = { ...global, can_generate_report: value };
    },
    seedDocuments(next: RequestDocument[]) { documents = next; },
    seedRefund(next: GlobalRefundCurrentRead) { global = next; },
    seedReceipts(next: RequestReceiptReview[]) { receipts = next; },
    changeSourcePlan() { global = { ...global, plan_fingerprint: "d".repeat(64), source_fingerprint: "e".repeat(64), sources: [refundSource("D", "0.00"), ...global.sources] }; },
    refresh(next: RequestEditor, nextReport = currentReport) { current = next; currentReport = nextReport; },
    switchRequest(next: RequestEditor) { current = next; currentReport = report(next); documents = []; },
    pauseUpload() { const gate = deferred(); uploadGate = gate.promise; return gate.resolve; },
    pauseSave(fail = false) { const gate = deferred(); saveGate = gate.promise; rejectSave = fail; return gate.resolve; },
    get source() { return current; },
    get refund() { return global; },
  };
}

async function refreshParent() {
  await act(async () => { await probes.refetch?.({ background: true, force: true }); });
}

function refundReads(fixture: ReturnType<typeof server>) {
  return fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/refunds"));
}

function refundBank() {
  return within(screen.getByRole("region", { name: "Registro de operaciones bancarias" }));
}

function refundSave() {
  return refundBank().getByRole("button", { name: "Guardar devolución" });
}

function seedSavedBank(fixture: ReturnType<typeof server>) {
  fixture.seedRefund({ ...fixture.refund, refund_id: "refund", registered: "10.00", pending: "0.00",
    sources: fixture.refund.sources.map(source => ({ ...source, registered_return_amount: "10.00", remaining_return_amount: "0.00" })),
    movements: [{ id: "saved-bank", actual_amount: "10.00", operation_reference: null,
      justification: "Motivo bancario original", document_ids: ["existing"],
      document_coverage: [{ document_id: "existing", scope: "GLOBAL", source_allocation_ids: [] }],
      splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "10.00", amount_pen: "10.00",
        justification: null, justification_inherited: true }] }] });
}

async function openSavedBank(user: ReturnType<typeof userEvent.setup>) {
  await user.click(refundBank().getByRole("button", { name: "Gestionar transferencias" }));
  revealBankCorrections();
}

function revealBankCorrections() {
  const dialog = within(screen.getByRole("dialog", { name: /^(Transferencias bancarias|Detalles bancarios)$/ }));
  for (const button of dialog.queryAllByRole("button", { name: /^(Corregir importe|Indicar importe transferido)$/ })) fireEvent.click(button);
}

async function confirmSavedRemoval(user: ReturnType<typeof userEvent.setup>) {
  const dialog = within(screen.getByRole("dialog", { name: "Retirar transferencia" }));
  const confirm = dialog.getByRole("button", { name: "Confirmar quitar operación" });
  expect(confirm).toBeDisabled();
  fireEvent.change(dialog.getByRole("textbox", { name: "Motivo de retirada" }), { target: { value: "Registro equivocado, sin transferencia real" } });
  expect(confirm).toBeDisabled();
  await user.click(dialog.getByRole("checkbox", { name: "Confirmo que no corresponde a una transferencia bancaria real" }));
  expect(confirm).toBeEnabled();
  await user.click(confirm);
}

function setSourceNote(text: string, inherited = false) {
  fireEvent.click(refundBank().getByRole("button", { name: "Justificación línea C" }));
  const dialog = within(screen.getByRole("dialog", { name: "Justificación de la línea" }));
  if (inherited) {
    expect(dialog.getByText("Motivo registrado: Motivo bancario original")).toBeVisible();
    expect(dialog.queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Cambiar justificación" }));
  }
  fireEvent.change(dialog.getByLabelText("Justificación por fuente"), { target: { value: text } });
  fireEvent.click(dialog.getByRole("button", { name: "Aplicar al borrador" }));
}

function openProofSelector() { fireEvent.click(refundBank().getByRole("button", { name: "Seleccionar constancias generales" })); }
function closeProofSelector() { fireEvent.click(within(screen.getByRole("dialog", { name: "Constancias generales" })).getByRole("button", { name: "Cerrar selector" })); }

function generationActions() {
  return within(screen.getByTestId("rendition-generation-actions"));
}

async function findGenerate() {
  return within(await screen.findByTestId("rendition-generation-actions", {}, { timeout: 10000 })).findByRole("button", { name: "Generar informe" }, { timeout: 10000 });
}

function expectWriteAndSourceReadback(fixture: ReturnType<typeof server>, before: number, from: string, to: string) {
  // El recibo exige read-back aunque la fuente aún no haya cambiado. Publicar el
  // nuevo estado/Excel invalida esa fuente y exige otra lectura autoritativa.
  const reads = refundReads(fixture).slice(before);
  expect(reads).toHaveLength(2);
  expect(reads.map(call => JSON.parse(call.reportSource)[6])).toEqual([from, to]);
  expect(reads[0].reportSource).not.toBe(reads[1].reportSource);
}

async function openReturn() {
  const user = userEvent.setup();
  // Vaciar los efectos reales pendientes antes de observar su publicación.
  await act(async () => {});
  // Esperar primero la publicación de la lectura real evita consultar todo el
  // árbol accesible mientras los recursos del padre todavía están cargando.
  await waitFor(() => {
    expect(probes.guidedSnapshot?.requestId).toBe(probes.requestId);
    expect(probes.guidedSnapshot?.finance.required).toEqual(expect.any(String));
  });
  const bank = within(screen.getByRole("region", { name: "Registro de operaciones bancarias" }));
  await waitFor(() => expect(bank.getByRole("button", { name: "Justificación línea C" })).toBeEnabled());
  return user;
}

async function uploadInDocuments(view: ReturnType<typeof render>, user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(refundBank().getByRole("button", { name: "Ir al Paso 2 para adjuntar constancias" }));
  expect(probes.push).toHaveBeenLastCalledWith(`/requests/${probes.requestId}/edit?step=documents`);
  probes.step = "documents";
  view.rerender(<EditRequestPage />);
  const target = await screen.findByRole("region", { name: "Constancias de devolución general" });
  expect(target).toBeVisible();
  const fileInput = within(target).getByLabelText("Elegir constancia de devolución");
  await waitFor(() => expect(fileInput).toBeEnabled());
  await user.upload(fileInput, new File(["proof"], name, { type: name.endsWith(".png") ? "image/png" : "application/pdf" }));
  await user.click(within(target).getByRole("button", { name: "Adjuntar constancia" }));
  probes.step = "review";
  view.rerender(<EditRequestPage />);
  await openReturn();
}

describe("phase03: caller editor + RequestForm + tarjeta y recursos reales", () => {
  beforeEach(() => {
    probes.requestId = "editor-1";
    probes.step = "review";
    probes.push.mockClear();
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
    probes.refetch = null;
    probes.refetchReport = null;
    probes.refetchDocuments = null;
    probes.guidedSnapshot = undefined;
    probes.publicationGate = null;
    probes.cardReadOnly = false;
    clearQueryCache();
    useAuthStore.getState().setAuth(actor, "fixture-token", { sessionExpiresAt: "2099-01-01T00:00:00Z" });
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useAuthStore.getState().clearAuth();
    clearQueryCache();
  });

  it("yellow task E145: one click reveals Documents and focuses the authorized proof input without writes; full checklist replaced", async () => {
    const fixture = server();
    const source = editor();
    source.allocations = source.allocations.map(allocation => ({ ...allocation, amount: "300.00" }));
    source.relatedRequest = { ...source.relatedRequest!, requested_amount: "300.00" };
    const currentReport = report(source);
    currentReport.total_amount = 258;
    currentReport.rows[0].amount = 258;
    currentReport.totals.total_amount = 258;
    currentReport.allocation_coverage = currentReport.allocation_coverage.map(line => ({ ...line,
      planned_amount: 300, paid_base_amount: 300, row_total_amount: 258, rendered_amount: 258, expected_return_amount: 42 }));
    currentReport.totals.by_allocation = currentReport.allocation_coverage;
    fixture.refresh(source, currentReport);
    fixture.seedRefund({ ...emptyRefund(), required: "42.00", pending: "42.00", registered: "0.00",
      blockers: ["REFUND_COVERAGE_INCOMPLETE"], sources: [{ ...refundSource("C", "42.00"),
        budget_planning_line_id: "poa-1", org_unit_id: "unit-1", original_amount: "300.00", original_amount_pen: "300.00" }] });
    const user = userEvent.setup();
    const view = render(<EditRequestPage />);
    const panel = await screen.findByTestId("settlement-pending-panel");
    await within(panel).findByRole("button", { name: "Adjuntar constancia de devolución" }, { timeout: 10000 });
    await waitFor(() => expect(probes.guidedSnapshot?.proof?.persistedEligibleCount).toBe(0));
    expect(screen.queryByTestId("rendition-readiness-checklist")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ir al primer pendiente" })).not.toBeInTheDocument();
    const beforeNavigation = fixture.calls.length;
    await user.click(within(panel).getByRole("button", { name: "Adjuntar constancia de devolución" }));
    expect(probes.push).toHaveBeenCalledExactlyOnceWith("/requests/editor-1/edit?step=documents#global-return-proof-upload");
    probes.step = "documents";
    view.rerender(<EditRequestPage />);
    const region = await screen.findByRole("region", { name: "Constancias de devolución general" });
    expect(region).toBeVisible();
    expect(region.closest('[hidden], [aria-hidden="true"]')).toBeNull();
    const input = within(region).getByLabelText("Elegir constancia de devolución");
    await waitFor(() => { expect(input).toBeEnabled(); expect(input).toHaveFocus(); });
    expect(fixture.calls.slice(beforeNavigation).filter(call => call.method !== "GET")).toHaveLength(0);
  });

  it("guided mounted chain: proof → operation → amount → justification → proof link → save; precise navigation and passive full detail", async () => {
    const fixture = server();
    const user = userEvent.setup();
    const view = render(<EditRequestPage />);
    const panel = () => screen.getByTestId("settlement-pending-panel");
    await within(await screen.findByTestId("settlement-pending-panel")).findByRole("button", { name: "Adjuntar constancia de devolución" }, { timeout: 10000 });
    expect(screen.queryByTestId("rendition-readiness-checklist")).not.toBeInTheDocument();
    const reads = fixture.calls.length;
    await user.click(within(panel()).getByRole("button", { name: "Ver detalle" }));
    const detail = screen.getByRole("dialog", { name: "Tu avance" });
    expect(within(detail).getByRole("region", { name: "Bloqueos y advertencias del informe" })).toBeVisible();
    expect(within(detail).queryByRole("button", { name: /Adjuntar constancia|Registrar devolución|Ir a/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(fixture.calls).toHaveLength(reads);
    await waitFor(() => expect(probes.guidedSnapshot?.proof?.persistedEligibleCount).toBe(0));
    await user.click(within(panel()).getByRole("button", { name: "Adjuntar constancia de devolución" }));
    expect(probes.push).toHaveBeenLastCalledWith("/requests/editor-1/edit?step=documents#global-return-proof-upload");
    probes.step = "documents"; view.rerender(<EditRequestPage />);
    const proofs = screen.getByRole("region", { name: "Constancias de devolución general" });
    const input = within(proofs).getByLabelText("Elegir constancia de devolución");
    await waitFor(() => { expect(input).toBeEnabled(); expect(input).toHaveFocus(); });
    await user.upload(input, new File(["synthetic proof"], "guided.pdf", { type: "application/pdf" }));
    expect(within(panel()).queryByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" })).not.toBeInTheDocument();
    await user.click(within(proofs).getByRole("button", { name: "Adjuntar constancia" }));
    const register = await within(panel()).findByRole("button", { name: /Distribuir devolución/ });
    const savedProof = within(panel()).getByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" });
    expect(savedProof).toHaveTextContent("Paso 2");
    expect(within(savedProof).queryByRole("button")).not.toBeInTheDocument();
    await user.click(register);
    expect(probes.push).toHaveBeenLastCalledWith("/requests/editor-1/edit?step=review#global-refund-first-amount");
    probes.step = "review"; view.rerender(<EditRequestPage />);
    await waitFor(() => expect(screen.getByLabelText("Importe asignado C")).toHaveFocus());
    await user.type(screen.getByLabelText("Importe asignado C"), "10");
    await user.click(await within(panel()).findByRole("button", { name: "Completar justificación de devolución" }));
    expect(screen.getByRole("button", { name: "Justificación línea C" })).toHaveFocus();
    setSourceNote("Devolución de saldo de prueba");
    await user.click(await within(panel()).findByRole("button", { name: "Vincular constancia" }));
    expect(screen.getByRole("button", { name: "Seleccionar constancias generales" })).toHaveFocus();
    openProofSelector();
    await user.click(within(screen.getByRole("dialog")).getByRole("checkbox", { name: /guided.pdf/ }));
    closeProofSelector();
    await user.click(await within(panel()).findByRole("button", { name: "Guardar devolución" }));
    expect(document.getElementById("global-refund-save")).toHaveFocus();
    expect(fixture.calls.filter(call => call.method === "PATCH" && call.path.endsWith("/refunds"))).toHaveLength(0);
    await user.click(document.getElementById("global-refund-save")!);
    await within(panel()).findByRole("listitem", { name: "Devolución registrada: Completado" });
    expect(within(panel()).queryByRole("button", { name: "Devolución registrada" })).not.toBeInTheDocument();
    expect(within(panel()).getByText("Envío: Se comprobará al enviar")).toBeVisible();
    expect(fixture.calls.filter(call => call.method === "PATCH" && call.path.endsWith("/refunds"))).toHaveLength(1);
  }, 20000);

  it("guided current coverage: every canonical item appears once, unknown code opens passive detail without writes", async () => {
    const fixture = server();
    fixture.seedRefund({ ...emptyRefund(), required: "42.00", pending: "42.00", blockers: ["FUTURE_REVIEW_CODE"],
      sources: [refundSource("C", "42.00")] });
    const user = userEvent.setup();
    render(<EditRequestPage />);
    const panel = await screen.findByTestId("settlement-pending-panel");
    const review = await within(panel).findByRole("button", { name: "Revisar pendiente del informe" });
    const canonical = guidedDetail(probes.guidedSnapshot!.items);
    expect(canonical.some(item => item.code === "FUTURE_REVIEW_CODE")).toBe(true);
    expect(screen.queryByTestId("rendition-readiness-checklist")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ir al primer pendiente" })).not.toBeInTheDocument();
    const before = fixture.calls.length;
    await user.click(review);
    const dialog = screen.getByRole("dialog", { name: "Tu avance" });
    const detail = within(dialog).getByRole("region", { name: "Bloqueos y advertencias del informe" });
    const entries = within(detail).getAllByRole("listitem");
    expect(entries).toHaveLength(canonical.length);
    // Cada pendiente aparece una vez, en orden, con su título y su explicación; nunca con códigos ni ids internos.
    canonical.forEach((item, index) => {
      const entry = entries[index];
      expect(entry, JSON.stringify(item)).toHaveTextContent(item.title);
      expect(entry, JSON.stringify(item)).toHaveTextContent(item.description);
      expect(entry.querySelector("code"), JSON.stringify(item)).toBeNull();
      for (const internal of [item.code, item.rowId, item.documentId, item.allocationId]) {
        if (internal) expect(entry.textContent, JSON.stringify(item)).not.toContain(internal);
      }
    });
    expect(within(detail).queryByRole("button")).not.toBeInTheDocument();
    expect(fixture.calls.slice(before).filter(call => call.method !== "GET")).toHaveLength(0);
  });

  it.each(["42.00", "40.00", "0.00"])("guided server pending %s: saved proof routes to editor or actual Generate without writes", async pending => {
    const fixture = server();
    const source = editor();
    source.allocations = source.allocations.map(allocation => ({ ...allocation, amount: "300.00" }));
    source.relatedRequest = { ...source.relatedRequest!, requested_amount: "300.00" };
    const ready = pending === "0.00";
    const currentReport = report(source);
    currentReport.total_amount = 258;
    currentReport.rows[0].amount = 258;
    currentReport.totals.total_amount = 258;
    currentReport.allocation_coverage = currentReport.allocation_coverage.map(line => ({ ...line,
      planned_amount: 300, paid_base_amount: 300, row_total_amount: 258, rendered_amount: 258, expected_return_amount: 42 }));
    currentReport.totals.by_allocation = currentReport.allocation_coverage;
    currentReport.status = ready ? "READY" : "OBSERVED";
    fixture.refresh(source, currentReport);
    fixture.seedDocuments([refundProof("eligible-proof", { payment_request_id: source.id, upload_status: "PERMANENT" })]);
    fixture.seedRefund({ ...emptyRefund(), required: "42.00", registered: ready ? "42.00" : pending === "40.00" ? "2.00" : "0.00",
      pending, refund_id: ready ? "refund" : null, status: ready ? "COMPLETE" : "PENDING",
      export_blocker: ready ? null : "GLOBAL_REFUND_NOT_READY", can_finalize: ready, can_generate_report: ready,
      sources: [{ ...refundSource("C", "42.00"), registered_return_amount: ready ? "42.00" : "0.00", remaining_return_amount: pending }] });
    if (ready) probes.step = "documents";
    const user = userEvent.setup();
    const view = render(<EditRequestPage />);
    const panel = await screen.findByTestId("settlement-pending-panel");
    const task = await within(panel).findByRole("button", { name: ready ? "Generar informe"
      : pending === "40.00" ? /Distribuir devolución: faltan S\/\s*40/ : /Distribuir devolución: S\/\s*42/ });
    const proof = within(panel).getByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" });
    expect(proof).toHaveTextContent("Paso 2");
    expect(within(proof).queryByRole("button")).not.toBeInTheDocument();
    expect(within(panel).getAllByRole("listitem").filter(item => item.textContent?.includes("Adjuntar constancia de devolución"))).toHaveLength(1);
    if (ready) expect(within(panel).getByRole("listitem", { name: "Devolución registrada: Completado" })).toHaveTextContent("Paso 3");
    const before = fixture.calls.length;
    expect(task).toHaveTextContent("Paso 3");
    await user.click(task);
    if (ready) {
      expect(probes.push).toHaveBeenCalledWith(expect.stringContaining("?step=review#rendition-generate"));
      probes.step = "review";
      view.rerender(<EditRequestPage />);
    }
    const target = ready ? await findGenerate() : document.getElementById("global-refund-first-amount");
    expect(target).toBeVisible();
    await waitFor(() => expect(target).toHaveFocus());
    if (ready) {
      expect(target).toBeEnabled();
      expect(screen.getByTestId("settlement-preparation-view-generate-and-submit")).toContainElement(target);
      expect(screen.getByTestId("settlement-preparation-view-generate-and-submit")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Sí, generar informe" })).not.toBeInTheDocument();
    }
    expect(fixture.calls.slice(before).filter(call => call.method !== "GET")).toHaveLength(0);
    expect(within(panel).getByText("Envío: Se comprobará al enviar")).toBeVisible();
  });

  it("dos manuales: Guardar gasto publica 2/4 y 20 sin F5; informe solo lectura y edición desde Documentos", async () => {
    const fixture = server();
    const ids = [1, 2, 3, 4].map(index => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
    const source = editor();
    source.allocations = ids.map((id, index) => ({ ...source.allocations[0], id, sort_order: index,
      planning_line: { ...source.allocations[0].planning_line!, line_code: `POA-${index + 1}` } }));
    const initialReport = report(source);
    initialReport.rows[0] = { ...initialReport.rows[0], amount: 10, purchase_date: "2026-10-22",
      source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: "receipt-doc", request_allocation_id: ids[0], currency: "PEN" } };
    initialReport.total_amount = 10; initialReport.totals.total_amount = 10;
    fixture.refresh(source, initialReport);
    fixture.seedDocuments([
      refundProof("receipt-doc", { payment_request_id: source.id, document_category: "CASH_RECEIPT", upload_status: "PERMANENT", request_allocation_id: null }),
      refundProof("rhe-doc", { payment_request_id: source.id, document_category: "PROFESSIONAL_FEE_RECEIPT", upload_status: "PERMANENT", request_allocation_id: null, original_filename: "manual-rhe.pdf" }),
      ...[1, 2, 3].map(index => refundProof(`fiscal-${index}`, { payment_request_id: source.id, upload_status: "PERMANENT", document_category: index === 2 ? "SALES_RECEIPT" : "INVOICE", request_allocation_id: ids[index] })),
    ]);
    const reading: RequestReceiptReview = { receipt: { id: "historical-rhe", request_id: source.id, document_id: "rhe-doc", request_allocation_id: null,
      receipt_type: "FEE_RECEIPT", issuer_document_type: null, issuer_document_number: null, issuer_name: null, series: null, number: null,
      issue_date: null, amount: null, currency: null, duplicate_status: "POSSIBLE_DUPLICATE", ocr_status: "REQUIRES_REVIEW", corrected_fields: null,
      confirmed_at: null, confirmed_by_id: null }, latest_extraction: null, duplicate_candidates: [], duplicate_classification_reason: "UNRECOGNIZED_DOCUMENT" };
    fixture.seedReceipts([reading, ...[1, 2, 3].map(index => ({ ...reading, duplicate_classification_reason: null, receipt: { ...reading.receipt,
      id: `fiscal-${index}`, document_id: `fiscal-${index}`, request_allocation_id: ids[index], receipt_type: index === 2 ? "SALES_RECEIPT" as const : "INVOICE" as const,
      currency: "PEN" as const, duplicate_status: "CLEAR" as const } }))]);
    probes.step = "documents";
    const view = render(<EditRequestPage />);
    const user = userEvent.setup();
    const included = () => screen.getByRole("status", { name: "líneas POA incluidas en el informe" });
    const assigned = () => screen.getByRole("status", { name: "líneas POA con sustento asignado" });
    await waitFor(() => expect(assigned()).toHaveTextContent("4/4"), { timeout: 5000 });
    expect(included()).toHaveTextContent("1/4");
    const manualCount = () => screen.getByRole("status", { name: "Gastos manuales registrados" });
    expect(manualCount()).toHaveTextContent("1/2");
    await user.click(screen.getByRole("combobox", { name: "POA de manual-rhe.pdf" }));
    await user.click(screen.getByRole("option", { name: /Línea 3:/ }));
    expect(included()).toHaveTextContent("1/4");
    expect(manualCount()).toHaveTextContent("1/2");
    await user.click(screen.getByRole("button", { name: "Registrar gasto" }));
    const dialog = screen.getByRole("dialog", { name: "Registrar gasto" });
    expect(within(dialog).getByText(/Al guardar, este gasto se incluye/)).toBeVisible();
    for (const [label, value] of [["Fecha *", "2026-10-23"], ["Proveedor o beneficiario *", "Beneficiario de prueba"], ["Concepto del gasto *", "Gasto RHE"], ["Monto *", "10"]]) {
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    }
    const reads = fixture.calls.filter(call => call.path.endsWith("/rendition-report") && call.method === "GET").length;
    await user.click(within(dialog).getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(included()).toHaveTextContent("2/4"));
    expect(assigned()).toHaveTextContent("4/4");
    expect(manualCount()).toHaveTextContent("2/2");
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/20\.00/);
    // Publicación del informe y snapshot independiente del guard post-save.
    expect(fixture.calls.filter(call => call.path.endsWith("/rendition-report") && call.method === "GET")).toHaveLength(reads + 2);
    expect(fixture.calls.filter(call => call.method === "POST" && call.path.includes("/rows/"))).toHaveLength(1);
    probes.step = "review"; view.rerender(<EditRequestPage />);
    const row = (await screen.findByText("Gasto RHE")).closest("tr")!;
    expect(within(row).queryByRole("button", { name: /Editar|Quitar/ })).not.toBeInTheDocument();
    probes.step = "documents"; view.rerender(<EditRequestPage />);
    const editButtons = await screen.findAllByRole("button", { name: "Editar gasto" });
    await user.click(editButtons[1]);
    const editDialog = screen.getByRole("dialog", { name: "Editar gasto" });
    fireEvent.change(within(editDialog).getByLabelText("Monto *"), { target: { value: "5" } });
    await user.click(within(editDialog).getByRole("button", { name: "Guardar gasto" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(included()).toHaveTextContent("2/4");
    expect(manualCount()).toHaveTextContent("2/2");
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/15\.00/);
    expect(fixture.calls.filter(call => call.method === "PATCH" && call.path.endsWith("/rows/manual-rhe-row"))).toHaveLength(1);
    expect(fixture.calls.filter(call => call.method === "DELETE")).toHaveLength(0);
  }, 20000);

  it("dos etapas POA: padre real publica PATCH y confirmación sin inclusión automática; Agregar incluye 27", async () => {
    const fixture = server();
    const ids = [1, 2, 3, 4].map(index => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`);
    const source = editor();
    source.allocations = ids.map((id, index) => ({ ...source.allocations[0], id, sort_order: index, planning_line: { ...source.allocations[0].planning_line!, line_code: `POA-${index + 1}` } }));
    const initialReport = report(source);
    initialReport.rows[0] = { ...initialReport.rows[0], amount: 10, source_snapshot: { source: "MANUAL_EXTRA", provenance: "FILE_MANUAL_V1", document_id: "receipt-doc", request_allocation_id: ids[0], currency: "PEN" } };
    initialReport.totals.total_amount = 10;
    fixture.refresh(source, initialReport);
    fixture.seedDocuments([
      refundProof("receipt-doc", { payment_request_id: source.id, document_category: "CASH_RECEIPT", upload_status: "PERMANENT", request_allocation_id: ids[0], original_filename: "manual.pdf" }),
      refundProof("fiscal-doc", { payment_request_id: source.id, document_category: "INVOICE", upload_status: "PERMANENT", request_allocation_id: null, original_filename: "fiscal.pdf" }),
    ]);
    fixture.seedReceipts([{ receipt: { id: "fiscal", request_id: source.id, document_id: "fiscal-doc", request_allocation_id: null,
      receipt_type: "INVOICE", issuer_document_type: "RUC", issuer_document_number: "20123456789", issuer_name: "Proveedor",
      series: "F001", number: "1", issue_date: "2026-10-19", amount: 27, currency: "PEN", duplicate_status: "UNIQUE", ocr_status: "SUCCESS",
      corrected_fields: null, confirmed_at: null, confirmed_by_id: null }, latest_extraction: null, duplicate_candidates: [] }]);
    probes.step = "documents";
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(<EditRequestPage />); });
    const user = userEvent.setup();
    const progress = within(screen.getByTestId("settlement-pending-panel"));
    const assigned = () => progress.getByRole("status", { name: "líneas POA con sustento asignado" });
    const included = () => progress.getByRole("status", { name: "líneas POA incluidas en el informe" });
    await waitFor(() => expect(assigned()).toHaveTextContent("1/4"));
    const fiscalCount = () => progress.getByRole("status", { name: "Comprobantes fiscales confirmados" });
    expect(fiscalCount()).toHaveTextContent("0/1");
    await user.click(await screen.findByRole("combobox", { name: "POA de fiscal.pdf" }));
    await user.click(screen.getByRole("option", { name: /Línea 2:/ }));
    await user.click(screen.getByRole("button", { name: "Guardar POA de fiscal.pdf" }));
    await waitFor(() => expect(assigned()).toHaveTextContent("2/4"));
    await waitFor(() => expect(included()).toHaveTextContent("1/4"));
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/10\.00/);
    await user.click(screen.getByRole("button", { name: "Confirmar datos" }));
    await user.click(await screen.findByRole("button", { name: /Confirmar para informe/i }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(assigned()).toHaveTextContent("2/4"));
    await waitFor(() => expect(fiscalCount()).toHaveTextContent("1/1"));
    await waitFor(() => expect(included()).toHaveTextContent("1/4"));
    expect(fixture.calls.filter(call => call.method === "POST" && call.path.startsWith("/requests/editor-1/")).map(call => call.path)).toEqual(["/requests/editor-1/receipts/fiscal/confirm"]);
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/10\.00/);
    probes.step = "review"; view.rerender(<EditRequestPage />);
    const add = await screen.findByRole("button", { name: "Agregar al informe" });
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    await waitFor(() => expect(included()).toHaveTextContent("2/4"));
    expect(assigned()).toHaveTextContent("2/4");
    expect(fiscalCount()).toHaveTextContent("1/1");
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/37\.00/);
    expect(fixture.calls.filter(call => call.method === "POST" && call.path.includes("rows/from-receipt"))).toHaveLength(1);
    // La vía fiscal conserva «Quitar del informe» para reparar la inclusión; no es FILE_MANUAL_V1.
    const repairRow = screen.getByText("Gasto fiscal de prueba").closest("tr")!;
    await user.click(within(repairRow).getByRole("button", { name: "Quitar del informe" }));
    await user.click(within(screen.getByRole("dialog", { name: "Quitar fila del informe" })).getByRole("button", { name: "Quitar fila" }));
    await waitFor(() => expect(included()).toHaveTextContent("1/4"));
    expect(screen.getByText("Incluido en informe").nextSibling).toHaveTextContent(/10\.00/);
  });

  it("C2b shared Step2 upload updates Step3 choices without resetting bank draft or duplicate financial reads", async () => {
    const fixture = server();
    seedSavedBank(fixture);
    fixture.seedDocuments([refundProof("existing", { payment_request_id: "editor-1", original_filename: "Anterior.pdf" })]);
    const view = render(<EditRequestPage />);
    const user = await openReturn();
    await openSavedBank(user);
    fireEvent.change(screen.getByLabelText("Referencia operación 1"), { target: { value: "00025" } });
    await user.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.change(screen.getByLabelText("Importe asignado C"), { target: { value: "10" } });
    setSourceNote("Saldo no utilizado", true);
    openProofSelector();
    expect(screen.getByRole("checkbox", { name: /Anterior.pdf/ })).toBeChecked();
    closeProofSelector();
    expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ir al Paso 2 para adjuntar constancias" }));
    probes.step = "documents"; view.rerender(<EditRequestPage />);
    const readsBefore = fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/refunds")).length;
    const docsBefore = fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/documents")).length;
    await user.upload(await screen.findByLabelText("Elegir constancia de devolución"), new File(["proof"], "Nueva.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    await within(screen.getByRole("region", { name: "Constancias de devolución general" })).findByText("Nueva.pdf");
    await waitFor(() => expect(screen.getByText(/Archivo adjunto; no se ha registrado/)).toBeInTheDocument());
    expect(fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/documents"))).toHaveLength(docsBefore + 1);
    expect(fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/refunds"))).toHaveLength(readsBefore);
    probes.step = "review"; view.rerender(<EditRequestPage />);
    await openReturn();
    openProofSelector();
    const newChoice = await screen.findByRole("checkbox", { name: /Nueva.pdf/ });
    expect(newChoice).not.toBeChecked(); expect(screen.getByRole("checkbox", { name: /Anterior.pdf/ })).toBeChecked();
    closeProofSelector();
    expect(screen.getByLabelText("Importe asignado C")).toHaveValue("10");
    fireEvent.click(screen.getByRole("button", { name: "Justificación línea C" }));
    expect(screen.getByLabelText("Justificación por fuente")).toHaveValue("Saldo no utilizado");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(within(screen.getByRole("table", { name: "Distribución de la devolución por fuente original" })).getByText("Saldo no utilizado")).toBeVisible();
    await openSavedBank(user);
    expect(screen.getByLabelText("Referencia operación 1")).toHaveValue("00025");
    expect(screen.getByLabelText("Importe transferencia 1")).toHaveValue("10.00");
    expect(screen.getByLabelText("Justificación operación 1")).toHaveValue("Motivo bancario original");
    await user.click(screen.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.change(screen.getByLabelText("Importe asignado C"), { target: { value: "10" } });
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
    expect(fixture.calls.filter(call => call.method === "POST" && call.path.endsWith("/documents"))).toHaveLength(1);
    expect(fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/refunds"))).toHaveLength(1);
  });

  it("C2b confirmed upload with failed readback retries only GET and retains its filename", async () => {
    const fixture = server(); probes.step = "documents";
    render(<EditRequestPage />); const user = userEvent.setup();
    const input = await screen.findByLabelText("Elegir constancia de devolución", {}, { timeout: 10000 });
    await waitFor(() => expect(input).toBeEnabled());
    fixture.failNextDocumentRead();
    await user.upload(input, new File(["proof"], "Confirmada.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    await screen.findByText(/La constancia se guardó/);
    expect(screen.getByText("Confirmada.pdf")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Actualizar Documentos sin adjuntar de nuevo" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Actualizar Documentos sin adjuntar de nuevo" })).not.toBeInTheDocument());
    expect(fixture.calls.filter(call => call.method === "POST" && call.path.endsWith("/documents"))).toHaveLength(1);
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
  });

  it("C2b PATCH and generation read back the write and changed report source before readiness", async () => {
    const fixture = server();
    fixture.seedDocuments([refundProof("existing", { payment_request_id: "editor-1", original_filename: "Anterior.pdf" })]);
    render(<EditRequestPage />); const user = userEvent.setup();
    const amount = await screen.findByLabelText("Importe asignado C");
    await waitFor(() => expect(amount).toBeEnabled());
    fireEvent.change(amount, { target: { value: "10" } });
    setSourceNote("Saldo no utilizado");
    openProofSelector();
    await user.click(screen.getByRole("checkbox", { name: /Anterior.pdf/ }));
    closeProofSelector();
    expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
    const counts = () => ["/refunds", "/rendition-report"].map(suffix => fixture.calls.filter(call => call.method === "GET" && call.path.endsWith(suffix)).length);
    const before = counts();
    await user.click(refundSave());
    await screen.findByText("Devolución guardada");
    expect(counts()).toEqual([before[0] + 2, before[1] + 1]);
    expectWriteAndSourceReadback(fixture, before[0], "OBSERVED", "DRAFT");
    await user.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    const generate = await findGenerate();
    await waitFor(() => expect(generate).toBeEnabled());
    const beforeGenerate = counts();
    await user.click(generate);
    await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    await waitFor(() => expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(1));
    await waitFor(() => expect(counts()).toEqual([beforeGenerate[0] + 2, beforeGenerate[1] + 1]));
    expectWriteAndSourceReadback(fixture, beforeGenerate[0], "READY", "EXPORTED");
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(1);
    expect(fixture.calls.some(call => /line-returns/.test(call.path))).toBe(false);
    await waitFor(() => expect(screen.queryByText(/Informe generado desactualizado:/)).not.toBeInTheDocument());
  });

  it("owner 4+6 save stays clean across real parent/report/document refresh, removal is explicit and discard restores", async () => {
    // Reconsultar regiones tras cada montaje; los diálogos viven en un portal.
    const bank = () => within(screen.getByRole("region", { name: "Registro de operaciones bancarias" }));
    const bankButton = (name: string) => bank().getByRole("button", { name });
    const transfers = () => within(screen.getByRole("dialog", { name: /^(Transferencias bancarias|Detalles bancarios)$/ }));
    const fixture = server();
    fixture.seedDocuments(["proof1", "proof2"].map(id => refundProof(id, { payment_request_id: "editor-1", original_filename: `${id}.pdf` })));
    // Dos depósitos reales ya registrados: no se habilita el creador retirado.
    fixture.seedRefund({ ...fixture.refund, refund_id: "refund", registered: "10.00", pending: "0.00",
      sources: fixture.refund.sources.map(source => ({ ...source, registered_return_amount: "10.00", remaining_return_amount: "0.00" })),
      movements: ["4.00", "6.00"].map((amount, index) => ({ id: `bank-${index + 1}`, actual_amount: amount,
        operation_reference: null, justification: `Transferencia ${index + 1}`, document_ids: [`proof${index + 1}`],
        document_coverage: [{ document_id: `proof${index + 1}`, scope: "GLOBAL" as const, source_allocation_ids: [] }],
        splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount, amount_pen: amount,
          justification: `Transferencia ${index + 1}`, justification_inherited: false }] })) });
    let view!: ReturnType<typeof render>;
    // Completa la carga informe → devolución → publicación antes de consultar readiness.
    await act(async () => { view = render(<EditRequestPage />); });
    const user = await openReturn();
    await user.click(bankButton("Gestionar transferencias"));
    const initialTransfers = transfers();
    revealBankCorrections();
    for (const [index, amount] of ["4", "6"].entries()) {
      fireEvent.change(initialTransfers.getByLabelText(`Importe transferencia ${index + 1}`), { target: { value: amount } });
      fireEvent.change(initialTransfers.getByLabelText(`Justificación operación ${index + 1}`), { target: { value: `Transferencia ${index + 1}` } });
      fireEvent.change(initialTransfers.getByLabelText(`Referencia operación ${index + 1}`), { target: { value: `000${index + 1}` } });
    }
    await user.click(initialTransfers.getByRole("button", { name: "Volver a la tabla" }));
    await user.click(bankButton("Guardar devolución"));
    await screen.findByText("Devolución guardada");
    const patches = () => fixture.calls.filter(call => call.method === "PATCH" && call.path.endsWith("/refunds"));
    const original = JSON.parse(String(patches()[0].body)) as { movements: GlobalRefundMovementInput[]; remove_movement_ids: string[] };
    expect(original.movements.map(row => row.actual_amount).sort()).toEqual(["4.00", "6.00"]);
    expect(original.movements.map(row => row.document_ids)).toEqual([["proof1"], ["proof2"]]);
    const expectClean = () => {
      expect(fixture.refund.movements.map(row => row.actual_amount).sort()).toEqual(["4.00", "6.00"]);
      const currentBank = bank();
      expect(within(currentBank.getByRole("table", { name: "Distribución de la devolución por fuente original" })).getAllByText("S/ 10.00")).toHaveLength(2);
      expect(screen.queryByText("Cambios sin guardar")).not.toBeInTheDocument();
      expect(currentBank.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
      expect(currentBank.queryByRole("button", { name: "Descartar cambios" })).not.toBeInTheDocument();
    };
    const clean = async () => {
      await waitFor(expectClean);
      await user.click(bankButton("Gestionar transferencias"));
      const dialog = transfers();
      revealBankCorrections();
      expect(dialog.getAllByLabelText(/^Importe transferencia /).map(input => (input as HTMLInputElement).value).sort()).toEqual(["4.00", "6.00"]);
      await user.click(dialog.getByRole("button", { name: "Volver a la tabla" }));
    };
    await clean();
    await refreshParent();
    await act(async () => { await probes.refetchReport?.(); await probes.refetchDocuments?.(); });
    await clean();
    // El montaje nuevo recibe la misma base guardada, no un borrador vacío.
    probes.step = "documents"; view.rerender(<EditRequestPage />);
    await screen.findByLabelText("Elegir constancia de devolución");
    probes.step = "review"; view.rerender(<EditRequestPage />);
    await within(await screen.findByRole("region", { name: "Registro de operaciones bancarias" })).findByRole("button", { name: "Gestionar transferencias" }); await clean();
    // Una nueva fuente vacía transitoriamente el recurso GET; nunca autoriza un clear.
    const finishRead = fixture.pauseRefundRead(); fixture.failNextRefundRead();
    fixture.refresh(fixture.source, { ...report(fixture.source), rows: report(fixture.source).rows.map(row => ({ ...row, detail: "Fuente actualizada" })) });
    await act(async () => { await probes.refetchReport?.(); });
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("button", { name: "Guardar devolución" })).not.toBeInTheDocument();
    expect(fixture.refund.movements.map(row => row.actual_amount).sort()).toEqual(["4.00", "6.00"]);
    await act(async () => finishRead());
    await within(screen.getByRole("region", { name: "Devolución general del anticipo" })).findByText(/No pudimos leer el estado de devolución global/);
    expect(screen.queryByText("Cambios sin guardar")).not.toBeInTheDocument();
    await user.click(within(screen.getByRole("region", { name: "Devolución general del anticipo" })).getByRole("button", { name: "Consultar estado de devolución" }));
    await clean();
    const removeSix = async () => {
      await user.click(bankButton("Gestionar transferencias"));
      const dialog = transfers();
      revealBankCorrections();
      expect(dialog.getByLabelText("Importe transferencia 1")).toHaveValue("4.00");
      expect(dialog.getByLabelText("Importe transferencia 2")).toHaveValue("6.00");
      expect(dialog.getByLabelText("Referencia operación 1")).toHaveValue("0001");
      expect(dialog.getByLabelText("Referencia operación 2")).toHaveValue("0002");
      await user.click(dialog.getByRole("button", { name: "Quitar transferencia 2" }));
    };
    await removeSix();
    await confirmSavedRemoval(user);
    await user.click(transfers().getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByText(/Se quitará al guardar 1 operación/)).toBeInTheDocument();
    await user.click(bankButton("Descartar cambios")); await clean();
    expect(patches()).toHaveLength(1);
    await removeSix();
    await confirmSavedRemoval(user);
    await user.click(transfers().getByRole("button", { name: "Volver a la tabla" }));
    await user.click(bankButton("Guardar devolución"));
    await screen.findByText("Devolución guardada");
    expect(patches()).toHaveLength(2);
    const removal = JSON.parse(String(patches()[1].body));
    expect(removal).toMatchObject({ expected_refund_revision: "1", expected_report_revision: "a".repeat(64),
      movements: [original.movements.find(row => row.actual_amount === "4.00")],
      remove_movement_ids: [original.movements.find(row => row.actual_amount === "6.00")!.id],
      retirement_confirmations: [{ movement_id: original.movements.find(row => row.actual_amount === "6.00")!.id, reason: "Registro equivocado, sin transferencia real", confirmed_not_bank_transfer: true }] });
    const summary = screen.getByRole("region", { name: "Devolución general del anticipo" });
    expect(within(summary).getByText("Total registrado").nextElementSibling).toHaveTextContent("4.00");
    expect(within(summary).getByText("Total pendiente").nextElementSibling).toHaveTextContent("6.00");
    fireEvent.change(bank().getByLabelText("Importe asignado C"), { target: { value: "0" } });
    await user.click(bankButton("Gestionar transferencias"));
    await user.click(transfers().getByRole("button", { name: "Quitar transferencia 1" }));
    expect(screen.getByRole("dialog", { name: "Retirar transferencia" })).toHaveTextContent("Se quitarán todas las operaciones");
    await confirmSavedRemoval(user);
    await user.click(transfers().getByRole("button", { name: "Volver a la tabla" }));
    expect(screen.getByText(/Se quitarán todas las operaciones guardadas/)).toHaveAttribute("role", "alert");
    expect(bankButton("Guardar devolución")).toBeEnabled();
    await user.click(bankButton("Guardar devolución"));
    await screen.findByText("Devolución guardada");
    expect(patches()).toHaveLength(3);
    expect(JSON.parse(String(patches()[2].body))).toMatchObject({ movements: [], remove_movement_ids: [original.movements.find(row => row.actual_amount === "4.00")!.id],
      retirement_confirmations: [{ movement_id: original.movements.find(row => row.actual_amount === "4.00")!.id, reason: "Registro equivocado, sin transferencia real", confirmed_not_bank_transfer: true }] });
    expect(screen.queryByText("Cambios sin guardar")).not.toBeInTheDocument();
    expect(fixture.calls.filter(call => call.method === "DELETE" || call.method === "POST" && call.path.startsWith("/requests/editor-1"))).toHaveLength(0);
  }, 20000);

  it("C2b never publishes generated readiness while the authoritative stamp read is pending", async () => {
    const fixture = server(); fixture.prepareGeneration();
    const finishRead = fixture.pauseGenerationRead();
    render(<EditRequestPage />); const user = userEvent.setup();
    const generate = await findGenerate();
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate); await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    // Single-flight refund reads: the initial read plus one read of the new source, never two at once.
    await waitFor(() => expect(refundReads(fixture)).toHaveLength(2));
    expect(screen.getByRole("button", { name: "Enviar corrección" })).toBeDisabled();
    expect(screen.getByText("Verificando la vigencia del informe generado.")).toBeInTheDocument();
    await act(async () => finishRead());
    await waitFor(() => expect(screen.queryByText(/Informe generado desactualizado:/)).not.toBeInTheDocument());
    expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(1);
    // El cambio de fuente puede retirar el GET anterior o completar antes del
    // read-back explícito. Solo se admite esa lectura adicional del mismo sello.
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Informe generado correctamente"));
    await waitFor(() => expect(probes.guidedSnapshot?.generatedAligned).toBe(true));
    expectWriteAndSourceReadback(fixture, 1, "READY", "EXPORTED");
    const reads = refundReads(fixture);
    expect([3, 4]).toContain(reads.length);
    expect(reads.slice(0, 3).map(call => JSON.parse(call.reportSource)[6])).toEqual(["READY", "READY", "EXPORTED"]);
    for (const read of reads.slice(3)) expect(read.reportSource).toBe(reads[2].reportSource);
    expect(reads.every(call => call.path === "/requests/editor-1/rendition-report/refunds")).toBe(true);
    expect(probes.guidedSnapshot?.finance.canSend).toBe(true);
  });

  it("sincroniza generación EXACT con informe y G2 demorados sin creador manual ni segundo POST", async () => {
    const fixture = server(); fixture.prepareGeneration();
    fixture.seedRefund({ ...emptyRefund(), refund_id: "refund", revision: "3", required: "0.00", registered: "0.00", pending: "0.00",
      status: "READY", blockers: [], can_finalize: true, can_generate_report: true, can_send: false,
      captured_plan_fingerprint: "b".repeat(64), export_blocker: "GLOBAL_REFUND_EXPORT_STALE", sources: [refundSource("C", "0.00")] });
    const finishReport = fixture.pauseGenerationReport();
    const finishRefund = fixture.pauseGenerationRead();
    render(<EditRequestPage />); const user = userEvent.setup();
    const generate = await findGenerate();
    await waitFor(() => expect(generate).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Registrar un gasto manual" })).not.toBeInTheDocument();
    await user.click(generate); await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    await waitFor(() => {
      const generatedAt = fixture.calls.findIndex(call => call.path.endsWith("/generate"));
      expect(generatedAt).toBeGreaterThan(-1);
      expect(fixture.calls.slice(generatedAt + 1).some(call => call.path.endsWith("/rendition-report"))).toBe(true);
    });
    expect(screen.getByRole("button", { name: "Enviar corrección" })).toBeDisabled();
    await act(async () => finishReport());
    await waitFor(() => expect(refundReads(fixture).length).toBeGreaterThan(1));
    expect(screen.queryByText(/Informe generado desactualizado:/)).not.toBeInTheDocument();
    await act(async () => finishRefund());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Informe generado correctamente"));
    await waitFor(() => expect(probes.guidedSnapshot?.generatedAligned).toBe(true));
    expect(probes.guidedSnapshot?.finance).toMatchObject({ noRefundRequired: true, pending: "0.00", canSend: true });
    expect(fixture.refund.plan_fingerprint).toBe("f".repeat(64));
    expect(screen.queryByRole("button", { name: "Reintentar sincronización" })).not.toBeInTheDocument();
    expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(1);
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
  });

  it.each(["solicitud", "actor", "sesión", "solo lectura"])("original-context fence real hooks: publicación pendiente cambia %s sin refresco financiero extranjero", async change => {
    const fixture = server(); fixture.prepareGeneration();
    const publication = deferred(); probes.publicationGate = publication.promise;
    const view = render(<EditRequestPage />); const user = userEvent.setup();
    const generate = await findGenerate();
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate); await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    await waitFor(() => expect(probes.reportSource).toContain("EXPORTED"));
    // La publicación padre sigue pendiente, no el transporte del POST.
    await waitFor(() => expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(1));
    if (change === "solicitud") { fixture.switchRequest(editor("editor-2")); probes.requestId = "editor-2"; }
    if (change === "actor") act(() => useAuthStore.getState().setAuth({ ...actor, id: "other-actor" }, "other-token", { sessionExpiresAt: "2099-01-01T00:00:00Z" }));
    if (change === "sesión") act(() => bumpQueryCacheSessionGeneration());
    if (change === "solo lectura") probes.cardReadOnly = true;
    view.rerender(<EditRequestPage />);
    await waitFor(() => expect(probes.guidedSnapshot?.requestId).toBe(probes.requestId));
    // Deja terminar las lecturas legítimas del contexto nuevo antes de liberar A.
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const reads = refundReads(fixture).length;
    vi.mocked(toast.error).mockClear(); vi.mocked(toast.success).mockClear();
    await act(async () => publication.resolve());
    expect(refundReads(fixture)).toHaveLength(reads);
    expect(toast.success).not.toHaveBeenCalled(); expect(toast.error).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Reintentar sincronización" })).not.toBeInTheDocument();
    expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(1);
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
  });

  it("C2b generation source conflict reads fresh blockers, keeps canonical error and never retries POST", async () => {
    const fixture = server(); fixture.prepareGeneration(); fixture.rejectGeneration();
    render(<EditRequestPage />); const user = userEvent.setup();
    const generate = await findGenerate();
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate); await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    // El prefijo técnico no se muestra: el usuario ve un texto en español y el código aparte.
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Código: GLOBAL_REFUND_SOURCE_NOT_COHERENT")));
    expect(vi.mocked(toast.error).mock.calls.flat().join(" ")).not.toContain("GLOBAL_REFUND_SOURCE_NOT_COHERENT:");
    await waitFor(() => expect(generationActions().getByRole("button", { name: "Generar informe" })).toBeDisabled());
    expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(1);
    expect(fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/refunds"))).toHaveLength(2);
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
  });

  it("original-context fence real hooks: cambio financiero concurrente conserva stale del servidor sin regenerar", async () => {
    const fixture = server(); fixture.prepareGeneration();
    const finishRead = fixture.pauseGenerationRead();
    render(<EditRequestPage />); const user = userEvent.setup();
    const generate = await findGenerate();
    await waitFor(() => expect(generate).toBeEnabled());
    await user.click(generate); await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    await waitFor(() => expect(refundReads(fixture)).toHaveLength(2));
    fixture.seedRefund({ ...fixture.refund, plan_fingerprint: "d".repeat(64), can_send: false, can_generate_report: false,
      can_finalize: false, reconciliation_required: true, export_blocker: "GLOBAL_REFUND_EXPORT_STALE" });
    await act(async () => finishRead());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Informe generado correctamente"));
    expect(probes.guidedSnapshot?.generatedAligned).toBe(false);
    expect(probes.guidedSnapshot?.finance).toMatchObject({ canSend: false, reconciliationRequired: true });
    expect(screen.getByRole("button", { name: "Enviar corrección" })).toBeDisabled();
    expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(1);
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
  });

  it.each([false, undefined] as const)("C2b can_generate_report=%s alone denies generation despite coherent finalizable state", async (capability) => {
    const fixture = server(); fixture.prepareGeneration(); fixture.denyGeneration(capability);
    render(<EditRequestPage />);
    const generate = await findGenerate();
    expect(generate).toBeDisabled();
    fireEvent.click(generate);
    expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(0);
  });

  it("C2b lost generation response is uncertain after server commit and refreshes reads only", async () => {
    const fixture = server(); fixture.prepareGeneration(); fixture.loseGenerationResponse();
    fixture.seedDocuments([refundProof("existing", { payment_request_id: "editor-1", original_filename: "Anterior.pdf" })]);
    const view = render(<EditRequestPage />); const user = userEvent.setup();
    const generate = await findGenerate();
    await waitFor(() => expect(generate).toBeEnabled());
    const documentsBefore = fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/documents")).length;
    await user.click(generate); await user.click(screen.getByRole("button", { name: "Sí, generar informe" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/resultado es incierto/)));
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringContaining("private transport detail"));
    expect(fixture.calls.filter(call => call.path.endsWith("/generate"))).toHaveLength(1);
    expect(refundReads(fixture)).toHaveLength(3);
    expectWriteAndSourceReadback(fixture, 1, "READY", "EXPORTED");
    expect(fixture.calls.filter(call => call.method === "GET" && call.path.endsWith("/documents"))).toHaveLength(documentsBefore + 1);
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
    probes.step = "documents"; view.rerender(<EditRequestPage />);
    await screen.findByText("Anterior.pdf");
    await screen.findByText("Informe.xlsx");
  });

  it("mantiene el mismo input y el borrador durante metadata nueva, carga y rotación de token", async () => {
    const fixture = server();
    seedSavedBank(fixture);
    fixture.seedDocuments([refundProof("existing", { payment_request_id: "editor-1" })]);
    const finishUpload = fixture.pauseUpload();
    const view = render(<EditRequestPage />);
    const user = await openReturn();
    await openSavedBank(user);
    const transfers = within(screen.getByRole("dialog", { name: "Detalles bancarios" }));
    fireEvent.change(transfers.getByLabelText("Referencia operación 1"), { target: { value: "00025" } });
    await user.click(transfers.getByRole("button", { name: "Volver a la tabla" }));
    const amount = refundBank().getByLabelText("Importe asignado C");
    fireEvent.change(amount, { target: { value: "10" } });
    setSourceNote("Texto inicial", true);
    expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
    await uploadInDocuments(view, user, "constancia.pdf");
    // El Paso 2 remonta la tabla: no reutilizar el contenedor de la visita anterior.
    const bank = refundBank();
    fireEvent.click(bank.getByRole("button", { name: "Justificación línea C" }));
    const note = within(screen.getByRole("dialog", { name: "Justificación de la línea" }));
    const restoredInput = note.getByLabelText("Justificación por fuente");
    await waitFor(() => expect(restoredInput).toBeEnabled());
    fireEvent.change(restoredInput, { target: { value: "Texto mientras se carga" } });
    expect(restoredInput).toHaveValue("Texto mientras se carga");
    const resourceGets = (resource: string) => fixture.calls.filter((call) => call.path.endsWith(`/${resource}`) && call.method === "GET").length;
    const readsBefore = ["documents", "receipts", "rendition-report"].map(resourceGets);
    fixture.refresh({ ...fixture.source, updated_at: "2026-10-20T12:00:00Z" });
    await refreshParent();
    expect(note.getByLabelText("Justificación por fuente")).toBe(restoredInput);
    expect(restoredInput).toHaveValue("Texto mientras se carga");
    expect(["documents", "receipts", "rendition-report"].map(resourceGets)).toEqual(readsBefore);
    // El refresh real desliza el vencimiento de sesión; sigue siendo la misma sesión.
    act(() => useAuthStore.getState().setAuth(actor, "rotated-token", { sessionExpiresAt: "2099-01-08T00:00:00Z" }));
    await waitFor(() => expect(note.getByLabelText("Justificación por fuente")).toBe(restoredInput));
    const readsAfterRotation = ["documents", "receipts", "rendition-report"].map(resourceGets);
    expect(readsAfterRotation).toEqual([readsBefore[0] + 1, readsBefore[1] + 1, readsBefore[2] + 2]);
    await act(async () => finishUpload());
    // La lectura causal de fuente durante rotación retira el uploader anterior.
    // Su respuesta tardía no publica; el recurso real relee el archivo confirmado.
    expect(note.getByLabelText("Justificación por fuente")).toHaveValue("Texto mientras se carga");
    expect(screen.queryByRole("checkbox", { name: /constancia.pdf/ })).not.toBeInTheDocument();
    expect(["documents", "receipts", "rendition-report"].map(resourceGets)).toEqual(readsAfterRotation);
    await act(async () => { await probes.refetchDocuments?.(); });
    fireEvent.click(note.getByRole("button", { name: "Aplicar al borrador" }));
    openProofSelector();
    const proof = await within(screen.getByRole("dialog", { name: "Constancias generales" })).findByRole("checkbox", { name: /constancia.pdf/ });
    expect(proof).not.toBeChecked();
    closeProofSelector();
    fireEvent.click(bank.getByRole("button", { name: "Justificación línea C" }));
    const reopenedNote = within(screen.getByRole("dialog", { name: "Justificación de la línea" }));
    expect(reopenedNote.getByLabelText("Justificación por fuente")).toHaveValue("Texto mientras se carga");
    fireEvent.click(reopenedNote.getByRole("button", { name: "Cancelar" }));
    expect(bank.getByLabelText("Importe asignado C")).toHaveValue("10");
    expect(within(bank.getByRole("table", { name: "Distribución de la devolución por fuente original" })).getByText("Texto mientras se carga")).toBeVisible();
    await openSavedBank(user);
    const reopenedTransfers = within(screen.getByRole("dialog", { name: "Detalles bancarios" }));
    expect(reopenedTransfers.getByLabelText("Referencia operación 1")).toHaveValue("00025");
    expect(reopenedTransfers.getByLabelText("Importe transferencia 1")).toHaveValue("10.00");
    expect(reopenedTransfers.getByLabelText("Justificación operación 1")).toHaveValue("Motivo bancario original");
    await user.click(reopenedTransfers.getByRole("button", { name: "Volver a la tabla" }));
    fireEvent.change(bank.getByLabelText("Importe asignado C"), { target: { value: "10" } });
    // Tagging relee al rotar token; la respuesta del uploader retirado no relee.
    // La recuperación usa un solo GET documental, sin repetir el POST.
    expect(["documents", "receipts", "rendition-report"].map(resourceGets)).toEqual([
      readsBefore[0] + 2, readsBefore[1] + 1, readsBefore[2] + 2,
    ]);
    // Carga inicial + lectura explícita; la rotación del token no cambia la sesión.
    expect(fixture.calls.filter((call) => call.search === "?view=editor")).toHaveLength(2);
    expect(fixture.calls.filter((call) => call.method === "PATCH")).toHaveLength(0);
    expect(fixture.calls.filter((call) => call.method === "POST" && call.path.endsWith("/documents"))).toHaveLength(1);
    expect(fixture.calls.some((call) => call.path === "/requests/editor-1" && !call.search)).toBe(false);
  });

  it.each(["solicitud", "nuevo login", "logout"])("aísla texto y carga tardía al cambiar %s en el caller real", async (change) => {
    const fixture = server();
    const finishUpload = fixture.pauseUpload();
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(<EditRequestPage />); });
    const user = await openReturn();
    setSourceNote("Texto anterior");
    await uploadInDocuments(view, user, "anterior.pdf");
    if (change === "solicitud") {
      fixture.switchRequest(editor("editor-2"));
      probes.requestId = "editor-2";
      await act(async () => { view.rerender(<EditRequestPage />); });
    } else if (change === "nuevo login") {
      // Login del mismo actor sin pasar por la pantalla de logout: clearAuth y la sesión nueva juntos.
      await act(async () => {
        useAuthStore.getState().clearAuth();
        useAuthStore.getState().setAuth(actor, "next-session", { sessionExpiresAt: "2099-02-01T00:00:00Z" });
      });
    } else {
      act(() => useAuthStore.getState().clearAuth());
      expect(screen.queryByRole("button", { name: "Justificación línea C" })).not.toBeInTheDocument();
      act(() => useAuthStore.getState().setAuth(actor, "new-login", { sessionExpiresAt: "2099-02-01T00:00:00Z" }));
    }
    await openReturn();
    await user.click(within(screen.getByRole("region", { name: "Registro de operaciones bancarias" })).getByRole("button", { name: "Justificación línea C" }));
    const note = within(screen.getByRole("dialog", { name: "Justificación de la línea" }));
    const changeNote = note.queryByRole("button", { name: "Cambiar justificación" });
    if (changeNote) await user.click(changeNote);
    const input = note.getByLabelText("Justificación por fuente");
    expect(input).toHaveValue("");
    fireEvent.change(input, { target: { value: "Texto nuevo" } });
    const callsBefore = fixture.calls.length;
    await act(async () => finishUpload());
    expect(input).toHaveValue("Texto nuevo");
    expect(screen.queryByRole("checkbox", { name: /anterior.pdf/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Justificación por fuente transferencia 2")).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Adjuntar constancia de devolución: Completado" })).not.toBeInTheDocument();
    expect(fixture.calls).toHaveLength(callsBefore);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("conserva IDs de fuente original al reordenar POA destino y bloquea el borrador ante un plan nuevo", async () => {
    const fixture = server();
    fixture.seedDocuments([refundProof("source-proof", { payment_request_id: "editor-1", original_filename: "Fuente.pdf" })]);
    await act(async () => { render(<EditRequestPage />); });
    const user = await openReturn();
    const bank = refundBank();
    setSourceNote("Solo para source-C");
    fireEvent.change(bank.getByLabelText("Importe asignado C"), { target: { value: "10" } });
    openProofSelector();
    await user.click(within(screen.getByRole("dialog", { name: "Constancias generales" })).getByRole("checkbox", { name: /Fuente.pdf/ }));
    closeProofSelector();
    expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
    expect(bank.getByRole("button", { name: "Guardar devolución" })).toBeEnabled();
    const original = fixture.source;
    const added = { ...original.allocations[0], id: "allocation-saved", budget_planning_line_id: "poa-saved" };
    const next = { ...original, updated_at: "2026-10-20T12:00:00Z", beneficiary_name: "Beneficiario servidor", bank_account: "002", allocations: [added, original.allocations[0]] };
    fixture.refresh(next, report(next));
    await refreshParent();
    await act(async () => { await probes.refetchReport?.(); });
    fireEvent.click(bank.getByRole("button", { name: "Justificación línea C" }));
    const note = within(screen.getByRole("dialog", { name: "Justificación de la línea" }));
    expect(note.getByLabelText("Justificación por fuente")).toHaveValue("Solo para source-C");
    fireEvent.click(note.getByRole("button", { name: "Cancelar" }));
    expect(bank.getByLabelText("Importe asignado C")).toHaveValue("10");
    expect(bank.getByText(/Motivo de la transferencia.*Solo para source-C/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Distribución allocation-saved operación 1")).not.toBeInTheDocument();
    const removed = { ...next, allocations: [added] };
    fixture.refresh(removed, report(removed));
    await refreshParent();
    await act(async () => { await probes.refetchReport?.(); });
    expect(bank.getByLabelText("Importe asignado C")).toHaveValue("10");
    expect(bank.getByText(/Motivo de la transferencia.*Solo para source-C/)).toBeInTheDocument();
    await waitFor(() => expect(bank.getByRole("button", { name: "Guardar devolución" })).toBeEnabled());
    fixture.changeSourcePlan();
    // La lectura sigue al cambio de fuente del informe; no hay refresco extra en el footer normal.
    const updatedReport = report(removed);
    fixture.refresh(removed, { ...updatedReport, rows: updatedReport.rows.map(row => ({ ...row, detail: "Fuente actualizada" })) });
    await act(async () => { await probes.refetchReport?.(); });
    expect(await screen.findByText(/Cambió la versión del servidor/)).toBeInTheDocument();
    expect(bank.getByText(/Motivo de la transferencia.*Solo para source-C/)).toBeInTheDocument();
    expect(bank.getByLabelText("Importe asignado C")).toHaveValue("10");
    expect(within(bank.getByRole("table", { name: "Distribución de la devolución por fuente original" })).getByText("1 general(es) · 0 específica(s)")).toBeVisible();
    expect(bank.getByRole("button", { name: "Seleccionar constancias generales" })).toBeDisabled();
    expect(bank.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
    await user.click(bank.getByRole("button", { name: "Descartar cambios" }));
    fireEvent.click(bank.getByRole("button", { name: "Justificación línea C" }));
    const resetNote = within(screen.getByRole("dialog", { name: "Justificación de la línea" }));
    expect(resetNote.getByLabelText("Justificación por fuente")).toHaveValue("");
    fireEvent.click(resetNote.getByRole("button", { name: "Cancelar" }));
    expect(bank.getByLabelText("Importe asignado D")).toHaveValue("");
    expect(bank.getByLabelText("Importe asignado C")).toHaveValue("");
  });

  it.each([false, true])("respeta bloqueo durante guardado y conserva borrador si rollback=%s", async (rollback) => {
    const fixture = server();
    fixture.seedDocuments([refundProof("existing", { payment_request_id: "editor-1" })]);
    const finishSave = fixture.pauseSave(rollback);
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(<EditRequestPage />); });
    const user = await openReturn();
    setSourceNote("Texto enviado");
    fireEvent.change(screen.getByLabelText("Importe asignado C"), { target: { value: "10" } });
    expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
    await uploadInDocuments(view, user, "guardado.pdf");
    const bank = refundBank();
    openProofSelector();
    await user.click(await within(screen.getByRole("dialog", { name: "Constancias generales" })).findByRole("checkbox", { name: /guardado.pdf/ }));
    closeProofSelector();
    await user.click(bank.getByRole("button", { name: "Guardar devolución" }));
    await waitFor(() => expect(fixture.calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(bank.getByRole("button", { name: "Justificación línea C" })).toBeDisabled();
    fixture.refresh({ ...fixture.source, updated_at: "2026-10-20T13:00:00Z" });
    await refreshParent();
    await act(async () => finishSave());
    await screen.findByText(rollback ? "No se pudo registrar la devolución. Consulta el estado y revisa los datos antes de continuar." : "Devolución guardada");
    expect(bank.getByLabelText("Importe asignado C")).toHaveValue(rollback ? "10" : "10.00");
    expect(within(bank.getByRole("table", { name: "Distribución de la devolución por fuente original" })).getByText("Texto enviado")).toBeVisible();
    if (rollback) expect(bank.getByRole("button", { name: "Justificación línea C" })).toBeDisabled();
    else {
      expect(bank.getByRole("button", { name: "Justificación línea C" })).toBeEnabled();
      fireEvent.click(bank.getByRole("button", { name: "Justificación línea C" }));
      const note = within(screen.getByRole("dialog", { name: "Justificación de la línea" }));
      expect(note.getByLabelText("Justificación por fuente")).toHaveValue("Texto enviado");
      fireEvent.click(note.getByRole("button", { name: "Cancelar" }));
    }
    const saves = fixture.calls.filter((call) => call.method === "PATCH");
    expect(saves).toHaveLength(1);
    expect(saves[0].path).toBe("/requests/editor-1/rendition-report/refunds");
    expect(JSON.parse(String(saves[0].body))).toEqual({
      expected_report_revision: "a".repeat(64), expected_refund_revision: "0", idempotency_key: expect.stringMatching(/^[0-9a-f-]{36}$/), remove_movement_ids: [], evidence_contract_version: 2,
      movements: [{ id: expect.stringMatching(/^[0-9a-f-]{36}$/), actual_amount: "10.00", justification: "Texto enviado", document_ids: ["proof-editor-1"],
        splits: [{ source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "10.00", justification: "Texto enviado" }],
        document_coverage: [{ document_id: "proof-editor-1", scope: "GLOBAL", source_allocation_ids: [] }] }],
    });
    expect(fixture.calls.some(call => call.path.includes("line-returns"))).toBe(false);
    expect(fixture.calls.filter((call) => call.method === "POST" && call.path.endsWith("/documents"))).toHaveLength(1);
  });

  it.each(["SUBMITTED", "PAID"] as const)("retira el editor cuando la lectura autoritativa cambia a %s", async (status) => {
    const fixture = server();
    const finishUpload = fixture.pauseUpload();
    const view = render(<EditRequestPage />);
    const user = await openReturn();
    setSourceNote("Borrador anterior al cierre");
    await uploadInDocuments(view, user, "tardia.pdf");
    fixture.refresh({ ...fixture.source, status });
    await refreshParent();
    expect(screen.getByText("La solicitud no puede editarse")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Justificación línea C" })).not.toBeInTheDocument();
    await act(async () => finishUpload());
    expect(toast.success).not.toHaveBeenCalled();
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(0);
  });

  it("G2 mantiene elección REQUEST durante carga en paso 2 y quitar operación conserva archivos e historial", async () => {
    const fixture = server();
    const oldProof: RequestDocument = {
      id: "old-proof", payment_request_id: "editor-1", request_allocation_id: "allocation-1", scope_type: "ALLOCATION",
      document_category: "RETURN_PROOF", original_filename: "diagram.jpg", safe_filename: "diagram.jpg", mime_type: "image/jpeg", size_bytes: 1,
      storage_provider: "DRIVE", upload_status: "PERMANENT", created_at: "2026-10-19",
    };
    const currentProof = refundProof("current-proof", { payment_request_id: "editor-1", original_filename: "Actual.pdf" });
    fixture.seedDocuments([oldProof, currentProof]);
    const finish = fixture.pauseUpload();
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(<EditRequestPage />); });
    const user = await openReturn();
    openProofSelector();
    expect(screen.queryByRole("checkbox", { name: /diagram.jpg/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /Actual.pdf/ }));
    closeProofSelector();
    setSourceNote("Texto persistente");
    fireEvent.change(screen.getByLabelText("Importe asignado C"), { target: { value: "10" } });
    expect(screen.queryByRole("button", { name: "Completar distribución operación 1" })).not.toBeInTheDocument();
    await uploadInDocuments(view, user, "team_monkey.png");
    fireEvent.click(screen.getByRole("button", { name: "Justificación línea C" }));
    const restoredInput = screen.getByLabelText("Justificación por fuente");
    expect(restoredInput).toHaveValue("Texto persistente");
    await user.type(restoredInput, " durante carga");
    await act(async () => finish());
    expect(restoredInput).toHaveValue("Texto persistente durante carga");
    fireEvent.click(screen.getByRole("button", { name: "Aplicar al borrador" }));
    openProofSelector();
    const uploaded = await screen.findByRole("checkbox", { name: /team_monkey.png/ });
    expect(uploaded).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Actual.pdf/ })).toBeChecked();
    expect(within(screen.getByTestId("structured-rendition-report-card")).queryByLabelText("Elegir constancia de devolución")).not.toBeInTheDocument();
    expect(fixture.calls.filter((call) => call.method === "PATCH")).toHaveLength(0);
    await user.click(uploaded);
    closeProofSelector();
    await user.click(refundSave());
    await screen.findByText("Devolución guardada");
    const bank = within(screen.getByRole("region", { name: "Registro de operaciones bancarias" }));
    const transfers = () => within(screen.getByRole("dialog", { name: "Detalles bancarios" }));
    fireEvent.change(bank.getByLabelText("Importe asignado C"), { target: { value: "0" } });
    await user.click(bank.getByRole("button", { name: "Gestionar transferencias" }));
    await user.click(transfers().getByRole("button", { name: "Quitar transferencia 1" }));
    expect(fixture.calls.filter((call) => call.method === "DELETE")).toHaveLength(0);
    await user.click(within(screen.getByRole("dialog", { name: "Retirar transferencia" })).getByRole("button", { name: "Conservar operación" }));
    expect(fixture.calls.filter((call) => call.method === "DELETE")).toHaveLength(0);
    await user.click(transfers().getByRole("button", { name: "Volver a la tabla" }));
    openProofSelector();
    expect(screen.getByRole("checkbox", { name: /Actual.pdf/ })).toBeChecked();
    closeProofSelector();
    await user.click(bank.getByRole("button", { name: "Gestionar transferencias" }));
    await user.click(transfers().getByRole("button", { name: "Quitar transferencia 1" }));
    await confirmSavedRemoval(user);
    expect(screen.queryByLabelText("Justificación operación 1")).not.toBeInTheDocument();
    await user.click(transfers().getByRole("button", { name: "Volver a la tabla" }));
    expect(fixture.calls.filter(call => call.method === "PATCH")).toHaveLength(1);
    await user.click(bank.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    const patches = fixture.calls.filter(call => call.method === "PATCH");
    expect(patches).toHaveLength(2);
    const initial = JSON.parse(String(patches[0].body)) as { movements: GlobalRefundMovementInput[] };
    expect(JSON.parse(String(patches[1].body))).toEqual({ expected_report_revision: "a".repeat(64), expected_refund_revision: "1",
      idempotency_key: expect.stringMatching(/^[0-9a-f-]{36}$/), evidence_contract_version: 2, movements: [], remove_movement_ids: [initial.movements[0].id],
      reconcile_plan_fingerprint: "b".repeat(64), command_intent: "RETIREMENT_ONLY",
      retirement_confirmations: [{ movement_id: initial.movements[0].id, reason: "Registro equivocado, sin transferencia real", confirmed_not_bank_transfer: true }] });
    expect(fixture.calls.filter(call => call.method === "DELETE")).toHaveLength(0);
    expect(fixture.calls.some(call => call.path.includes("line-returns"))).toBe(false);
    probes.step = "documents";
    view.rerender(<EditRequestPage />);
    const group = screen.getByTestId("settlement-return-proof-group");
    expect(within(group).getByText("diagram.jpg")).toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: /Eliminar|Adjuntar/ })).not.toBeInTheDocument();
    const general = screen.getByRole("region", { name: "Constancias de devolución general" });
    expect(within(general).getByText("team_monkey.png")).toBeInTheDocument();
    expect(within(general).getByText("Actual.pdf")).toBeInTheDocument();
    expect(fixture.calls.filter((call) => call.method === "POST" && call.path === "/requests/editor-1/documents")).toHaveLength(1);
    const body = fixture.calls.find(call => call.method === "POST" && call.path.endsWith("/documents"))?.body as FormData;
    expect(body.get("scope_type")).toBe("REQUEST");
    expect(body.has("request_allocation_id")).toBe(false);
    expect(body.has("document_purpose")).toBe(false);
    expect(fixture.calls.filter(call => call.path.endsWith("/receipts") && call.method !== "GET")).toHaveLength(0);
  }, 15000);
});
