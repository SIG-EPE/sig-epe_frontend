import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { StructuredRenditionReportCard } from "@/components/requests/structured-rendition-report-card";
import { useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport, useRequestRenditionReportActions } from "@/hooks/use-requests";
import { RequestDocumentsCard } from "@/components/requests/request-documents-card";
import { RequestDetailPage } from "@/components/requests/request-detail-page";
import { ROLE_CODE } from "@/lib/constants";
import { bindGiofLeaseCredential, clearGiofLeaseCredentials } from "@/lib/giof-work-lease-session";
import { clearQueryCache } from "@/lib/query-cache";
import { formatRequestCurrency as formatCurrency } from "@/lib/requests";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { PaymentRequest, RequestAllocation, RequestDocument, RequestPayment, RequestReceiptReview, RequestRenditionReport, RequestRenditionRow } from "@/types/requests";
import { makeDetail } from "./fixtures/detail-fixtures";
import { emptyRefund, refundSource, refundProof } from "@/test-utils/global-refund";
import type { GlobalRefundCurrentRead } from "@/types/global-refund";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "settlement" }), useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/hooks/use-giof-work", () => ({ useAutoAcquireGiofWorkLease: () => ({ release: vi.fn(), captureCommittedActionCompletion: () => vi.fn() }) }));
vi.mock("@/hooks/use-drive-projection-polling", () => ({ useDriveProjectionPolling: vi.fn() }));

const ids = ["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002", "10000000-0000-4000-8000-000000000003"];
const request = {
  id: "settlement", request_type: "ADVANCE_SETTLEMENT", status: "DRAFT", requester_id: "requester", currency: "PEN", fiscal_year: 2026,
  related_request_id: "advance", relatedRequest: { id: "advance", request_type: "ADVANCE", status: "PAID", requested_amount: 200, currency: "PEN" },
  // As the server derives it: canEdit (lease held) implies canAcquire.
  giof_work: { pool: "REXAN", assigneeId: "actor", assignmentVersion: "7", canEdit: true, readOnly: false, canAcquire: true },
  allocations: ids.map((id, index) => ({ id, payment_request_id: "settlement", amount: 100, currency: "PEN", sort_order: index, budget_planning_line_id: `poa-${index}`, planning_line: null, budgetPlanningLine: null }) as RequestAllocation),
} as PaymentRequest;
const rows = ids.slice(1).map((id, index) => ({
  id: `row-${index}`, request_allocation_id: id, request_document_id: `document-${index}`, request_receipt_id: null,
  purchase_date: "2026-10-01", provider_name: "Proveedor", detail: "Gasto real", amount: 100, currency: "PEN", row_type: "MANUAL_EXTRA",
} as RequestRenditionRow));

function report(zeroIds: string[] = [], allZero = false): RequestRenditionReport {
  const currentRows = allZero ? [] : rows;
  const coverage = ids.map((id) => ({ request_allocation_id: id, planned_amount: 100,
    row_total_amount: currentRows.some((row) => row.request_allocation_id === id) ? 100 : 0,
    row_count: currentRows.some((row) => row.request_allocation_id === id) ? 1 : 0,
    has_rows: currentRows.some((row) => row.request_allocation_id === id), return_validation_status: "NOT_REQUIRED",
  }));
  return { id: "report", request_id: request.id, status: "DRAFT", currency: "PEN", total_amount: allZero ? 0 : 200,
    settlement_report_document_id: null, zero_expense_allocation_ids: zeroIds,
    zero_expense_declaration_valid: zeroIds.length > 0 ? true : undefined,
    rows: currentRows, allocation_coverage: coverage,
    totals: { total_amount: allZero ? 0 : 200, by_allocation: coverage, missing_allocations: ids.filter((id) => !zeroIds.includes(id) && !currentRows.some((row) => row.request_allocation_id === id)) },
  } as RequestRenditionReport;
}

function json(data: unknown): Response {
  return new Response(JSON.stringify({ data }), { headers: { "Content-Type": "application/json" } });
}

function server(initial = report(), reject = false, receipts: RequestReceiptReview[] = []) {
  let current = initial;
  let refund = refundRead(initial, initial.allocation_coverage.length === 4 ? 1300 : 200);
  let documents: RequestDocument[] = receipts.length ? [{ id: "pending-doc", request_allocation_id: ids[0], document_category: "RECEIPT" } as RequestDocument] : [];
  let getGate: Promise<void> | null = null;
  let postGate: Promise<void> | null = null;
  let getFailures = 0;
  let uploadFailures = 0;
  let documentFailures = 0;
  const calls: { path: string; search: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
    const { pathname: path, search } = new URL(String(input));
    calls.push({ path, search, init });
    if (path === "/requests/settlement/rendition-report/refunds") return json(refund);
    if (path === "/requests/settlement/rendition-report") {
      await getGate;
      if (getFailures > 0) { getFailures -= 1; return new Response(JSON.stringify({ message: "Error de carga", statusCode: 500 }), { status: 500 }); }
      return json(current);
    }
    if (path === "/requests/settlement" && search === "?view=detail") return json(makeDetail({
      id: "settlement", request_type: "ADVANCE_SETTLEMENT", status: "DRAFT", requester_id: "requester",
      requested_amount: "200.00", concept: "Prueba composición", related_request_id: "advance",
      giof_work: request.giof_work,
      allocations: ids.map((id, index) => ({ id, payment_request_id: "settlement", amount: 100,
        currency: "PEN", budget_month: 10, fiscal_year: 2026, org_unit_id: null,
        sort_order: index, budget_planning_line_id: `poa-${index}`, planning_line: null, org_unit: null, payment_execution: null })),
    }));
    if (path === "/requests/settlement") return json({ ...request, requested_amount: 200, concept: "Prueba composición", created_at: "2026-10-01", updated_at: "2026-10-01" });
    if (path === "/requests/settlement/settlement-context") return json(null);
    if (path === "/requests/settlement/documents" && init?.method === "POST") {
      if (uploadFailures > 0) { uploadFailures -= 1; return new Response(JSON.stringify({ message: "Carga temporal", statusCode: 503 }), { status: 503 }); }
      const body = init.body as FormData;
      const file = body.get("file") as File;
      const saved = { id: `saved-${documents.length}`, payment_request_id: request.id, document_category: body.get("document_category"), original_filename: file.name, safe_filename: file.name, mime_type: file.type, size_bytes: file.size, upload_status: "PERMANENT", storage_provider: "DRIVE", created_at: "2026-10-01" } as RequestDocument;
      documents = [...documents, saved];
      return json(saved);
    }
    if (path.startsWith("/requests/settlement/documents/") && init?.method === "DELETE") {
      documents = documents.filter((document) => document.id !== path.split("/").at(-1));
      return json(null);
    }
    if (path === "/requests/settlement/documents") {
      if (documentFailures > 0) { documentFailures -= 1; return new Response(JSON.stringify({ message: "Error lectura documentos", statusCode: 500 }), { status: 500 }); }
      return json(documents);
    }
    if (path === "/requests/settlement/receipts") return json(receipts);
    if (path.startsWith("/requests/settlement/rendition-report/rows/from-receipt/")) {
      await postGate;
      const receiptId = path.split("/").at(-1) ?? null;
      const allocationId = (JSON.parse(String(init?.body)) as { request_allocation_id: string }).request_allocation_id;
      const row = { ...rows[0], id: `added-${receiptId}`, request_receipt_id: receiptId, request_allocation_id: allocationId };
      current = { ...current, rows: [...current.rows, row] };
      return json(row);
    }
    if (path === "/requests/settlement/rendition-report/validate") {
      await postGate;
      if (reject) return new Response(JSON.stringify({ message: "Declaración cambió: gasto o comprobante pendiente", statusCode: 409 }), { status: 409 });
      const body = init?.body ? JSON.parse(String(init.body)) as { zero_expense_allocation_ids: string[] } : undefined;
      if (body) current = report(body.zero_expense_allocation_ids, initial.rows.length === 0);
      return json({ report: current, ready: current.totals.missing_allocations.length === 0,
        zero_expense_allocation_ids: current.zero_expense_allocation_ids, totals: current.totals,
        allocation_coverage: current.allocation_coverage, blockers: current.totals.missing_allocations.map((id) => ({ code: "MISSING_ALLOCATION_COVERAGE", request_allocation_id: id, message: "Falta cobertura" })) });
    }
    throw new Error(`Unexpected fixture route ${path}`);
  }));
  return { calls, setReport: (next: RequestRenditionReport) => { current = next; },
    setRefund: (next: GlobalRefundCurrentRead) => { refund = next; },
    setDocuments: (next: RequestDocument[]) => { documents = next; },
    failGets: (count: number) => { getFailures = count; },
    failUploads: (count: number) => { uploadFailures = count; },
    failDocuments: (count: number) => { documentFailures = count; },
    pauseGet: () => { let release!: () => void; getGate = new Promise<void>((resolve) => { release = resolve; }); return () => { getGate = null; release(); }; },
    pausePost: () => { let release!: () => void; postGate = new Promise<void>((resolve) => { release = resolve; }); return () => { postGate = null; release(); }; },
  };
}

// Lectura autoritativa simulada, independiente de la cobertura histórica por línea.
function refundRead(current: RequestRenditionReport, origin = 200): GlobalRefundCurrentRead {
  const required = Math.max(0, origin - current.totals.total_amount).toFixed(2);
  return { ...emptyRefund(), required, pending: required,
    current_outcome: current.totals.total_amount > origin ? "EXCESS" : required === "0.00" ? "EXACT" : "RETURN",
    can_finalize: required === "0.00", can_generate_report: required === "0.00",
    can_send: required === "0.00" && current.status === "EXPORTED",
    sources: [{ ...refundSource("A", required), original_amount: origin.toFixed(2), original_amount_pen: origin.toFixed(2) }] };
}

function refundTotals() {
  return within(screen.getByRole("region", { name: "Devolución general del anticipo" }));
}

async function checkboxes() {
  const boxes = await screen.findAllByRole("checkbox", { name: "Sin gasto en esta POA" });
  await waitFor(() => expect(boxes[0]).toBeEnabled());
  return boxes;
}

function globalRequest(): PaymentRequest {
  return { ...request, requested_amount: 1845.90, related_request_id: "advance",
    allocations: [...ids, "10000000-0000-4000-8000-000000000004"].map((id, index) => ({
      ...request.allocations![index % ids.length], id, amount: [90, 210, 620, 380][index],
      budget_planning_line_id: `poa-${index}`, sort_order: index,
    })),
    relatedRequest: { id: "advance", request_code: "ANT-1", sequential_number: "1", request_type: "ADVANCE", status: "PAID",
      requested_amount: 1300, currency: "PEN", concept: "Anticipo original", requester_id: "requester", created_at: "2026-10-01" },
  };
}

function formatRequestCurrency(amount: number): string {
  return formatCurrency(amount).replace(/\s/g, " ");
}

function globalReport(amount: number): RequestRenditionReport {
  const allocations = globalRequest().allocations!;
  const expenses = amount === 0 ? [0, 0, 0, 0] : amount === 1300 ? [0, 884, 276, 140] : [1375, 54.90, 276, 140];
  const currentRows = allocations.flatMap((allocation, index) => expenses[index] > 0 ? [{
    ...rows[0], id: `global-row-${index}`, request_id: request.id, request_allocation_id: allocation.id!,
    request_document_id: `global-document-${index}`, amount: expenses[index],
  }] : []);
  const coverage = allocations.map((allocation, index) => ({ request_allocation_id: allocation.id!,
    planned_amount: allocation.amount, row_total_amount: expenses[index], row_count: expenses[index] > 0 ? 1 : 0,
    has_rows: expenses[index] > 0, expected_return_amount: amount === 0 && index === 0 ? 1300 : 0,
    return_validation_status: amount === 0 && index === 0 ? "MISSING_PROOF" : "NOT_REQUIRED",
  }));
  return { ...report(), total_amount: amount, rows: currentRows, zero_expense_declaration_valid: true,
    zero_expense_allocation_ids: allocations.filter((_, index) => expenses[index] === 0).map((allocation) => allocation.id!),
    totals: { total_amount: amount, by_allocation: coverage, missing_allocations: [] }, allocation_coverage: coverage,
  };
}

describe("ZERO card through real request hooks and fetch wrapper", () => {
  beforeEach(() => {
    clearQueryCache(); clearGiofLeaseCredentials();
    useAuthStore.setState({ user: { id: "actor", role: { code: ROLE_CODE.GIOF_GESTOR } } as AuthUser, accessToken: "fixture-token", isLoading: false });
    bindGiofLeaseCredential({ requestId: request.id, pool: "REXAN", ownerId: "actor", assignmentVersion: "7", token: "lease-token", expiresAt: "2099-01-01T00:00:00Z", heartbeatAt: null, ttlSeconds: 300, heartbeatIntervalSeconds: 30 });
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); clearQueryCache(); clearGiofLeaseCredentials(); useAuthStore.getState().clearAuth(); });

  it("reads each parent-owned resource once with both cards mounted and once per explicit refresh", async () => {
    const fixture = server();
    function SharedCards({ refreshSignal = 0 }: { refreshSignal?: number }) {
      const documents = useRequestDocuments(request.id);
      const receipts = useRequestReceiptReviews(request.id);
      const reportResource = useRequestRenditionReport(request.id);
      return <>
        <StructuredRenditionReportCard request={request} readOnly reportResource={reportResource} documentsResource={documents} receiptsResource={receipts} refreshSignal={refreshSignal} />
        {/* Ambas tarjetas consumen el mismo informe del padre, como en el detalle real. */}
        <RequestDocumentsCard request={request} readOnly reportResource={reportResource} documentsResource={documents} receiptsResource={receipts} />
      </>;
    }
    const view = render(<SharedCards />);
    await screen.findByText("Gasto sustentado");
    for (const resource of ["documents", "receipts", "rendition-report"]) {
      expect(fixture.calls.filter((call) => call.path.endsWith(`/${resource}`)), `GET inicial de ${resource}`).toHaveLength(1);
    }
    view.rerender(<SharedCards refreshSignal={1} />);
    await waitFor(() => {
      for (const resource of ["documents", "receipts", "rendition-report"]) {
        expect(fixture.calls.filter((call) => call.path.endsWith(`/${resource}`))).toHaveLength(2);
      }
    });
  });

  it("mounts the actual detail and both actual cards with one GET per resource", async () => {
    const fixture = server();
    render(<RequestDetailPage />);
    await screen.findByText("Gasto sustentado");
    expect(fixture.calls.filter((call) => call.path === "/requests/settlement" && call.search === "?view=detail")).toHaveLength(1);
    expect(fixture.calls.filter((call) => call.path === "/requests/settlement" && !call.search)).toHaveLength(0);
    for (const resource of ["documents", "receipts", "rendition-report"]) {
      expect(fixture.calls.filter((call) => call.path.endsWith(`/${resource}`) && (!call.init?.method || call.init.method === "GET"))).toHaveLength(1);
    }
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it.each([[false, false], [true, false], [false, true], [true, true]])("reconciles actual single upload/delete once per resource with parent resources=%s and read failure=%s", async (parentOwned, readFailure) => {
    const fixture = server();
    function Cards() {
      const documents = useRequestDocuments(request.id, { enabled: parentOwned });
      const receipts = useRequestReceiptReviews(request.id, { enabled: parentOwned });
      const reportResource = useRequestRenditionReport(request.id);
      return <RequestDocumentsCard request={{ ...request, request_type: "REIMBURSEMENT" }} documentsResource={parentOwned ? documents : undefined} receiptsResource={parentOwned ? receipts : undefined} reportResource={reportResource} />;
    }
    render(<Cards />);
    const picker = await screen.findByLabelText(/seleccionar factura$/i);
    await waitFor(() => expect(picker).toBeEnabled());
    if (readFailure) fixture.failDocuments(1);
    fireEvent.change(picker, { target: { files: [new File(["fixture"], "simple.pdf", { type: "application/pdf" })] } });
    await screen.findByText("simple.pdf");
    const gets = (resource: string) => fixture.calls.filter((call) => call.path.endsWith(`/${resource}`) && (!call.init?.method || call.init.method === "GET")).length;
    await waitFor(() => { expect(gets("documents")).toBe(2); expect(gets("receipts")).toBe(2); });
    if (readFailure) expect(await screen.findByText("El documento se guardó, pero no se pudo actualizar la información. Actualiza antes de volver a adjuntar.")).toBeInTheDocument();
    expect(gets("rendition-report")).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Eliminar simple.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: /eliminar documento/i }));
    await waitFor(() => { expect(gets("documents")).toBe(3); expect(gets("receipts")).toBe(3); });
    expect(gets("rendition-report")).toBe(1);
    expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1);
    expect(fixture.calls.filter((call) => call.init?.method === "DELETE")).toHaveLength(1);
  });

  it.each([false, true])("reconciles the actual REXAN queue once after partial commit and retry; read failure=%s", async (readFailure) => {
    const fixture = server();
    function Cards() {
      const documents = useRequestDocuments(request.id);
      const receipts = useRequestReceiptReviews(request.id);
      const reportResource = useRequestRenditionReport(request.id);
      return <RequestDocumentsCard request={request} documentsResource={documents} receiptsResource={receipts} reportResource={reportResource} />;
    }
    render(<Cards />);
    const input = await screen.findByLabelText(/^archivo$/i);
    await waitFor(() => expect(input).toBeEnabled());
    const gets = (resource: string) => fixture.calls.filter((call) => call.path.endsWith(`/${resource}`) && (!call.init?.method || call.init.method === "GET")).length;
    // La reapertura editable reconcilia etiquetas aceptadas antes de permitir mutaciones.
    await waitFor(() => { for (const resource of ["documents", "receipts", "rendition-report"]) expect(gets(resource)).toBe(2); });
    fixture.failUploads(1);
    if (readFailure) fixture.failGets(1);
    fireEvent.change(input, { target: { files: [new File(["one"], "retry.pdf", { type: "application/pdf" }), new File(["two"], "committed.pdf", { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: /^adjuntar$/i }));
    await waitFor(() => { for (const resource of ["documents", "receipts", "rendition-report"]) expect(gets(resource)).toBe(3); });
    const posts = () => fixture.calls.filter((call) => call.init?.method === "POST");
    expect(posts()).toHaveLength(2);
    if (readFailure) expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Los documentos guardados no se volverán a enviar"));
    expect(toast.success).not.toHaveBeenCalled();
    const retry = await screen.findByRole("button", { name: "Reintentar retry.pdf" });
    await waitFor(() => expect(retry).toBeEnabled());
    fireEvent.click(retry);
    await waitFor(() => { for (const resource of ["documents", "receipts", "rendition-report"]) expect(gets(resource)).toBe(4); });
    expect(posts()).toHaveLength(3);
    expect((posts()[2].init?.body as FormData).get("file")).toBe((posts()[0].init?.body as FormData).get("file"));
    expect(new Headers(posts()[2].init?.headers).get("Idempotency-Key")).toBe(new Headers(posts()[0].init?.headers).get("Idempotency-Key"));
    expect((posts()[1].init?.body as FormData).get("file")).not.toBe((posts()[2].init?.body as FormData).get("file"));
  });

  it("saves own POA UUID on tick with real rows 2/3, waits for canonical GET and persists on remount; untick sends []", async () => {
    const fixture = server();
    const view = render(<StructuredRenditionReportCard request={request} />);
    const boxes = await checkboxes();
    expect(boxes[1]).toBeDisabled(); expect(boxes[2]).toBeDisabled();
    const releaseGet = fixture.pauseGet();
    // Marking saves at once: no «Comprobar pendientes del informe» and no «pendiente de validar» state.
    fireEvent.click(boxes[0]);
    await waitFor(() => expect(fixture.calls.filter((call) => call.path.endsWith("rendition-report"))).toHaveLength(2));
    expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1);
    expect(screen.queryByText(/pendiente de validar/)).not.toBeInTheDocument();
    expect(screen.getByText("Guardando…")).toBeInTheDocument();
    expect(boxes[0]).toBeDisabled();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(screen.queryByText("Sin gasto validado")).not.toBeInTheDocument();
    fireEvent.click(boxes[0]);
    expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1);
    act(releaseGet);
    await screen.findByText("Sin gasto validado");
    expect(screen.queryByText("Guardando…")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Generar informe" })).toBeEnabled());
    const post = fixture.calls.find((call) => call.init?.method === "POST")!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ zero_expense_allocation_ids: [ids[0]] });
    const headers = new Headers(post.init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer fixture-token");
    expect(headers.get("x-giof-assignment-version")).toBe("7");
    expect(headers.get("x-giof-lease-token")).toBe("lease-token");
    expect(fixture.calls.filter((call) => call.path.endsWith("rendition-report"))).toHaveLength(2);
    view.unmount(); render(<StructuredRenditionReportCard request={request} />);
    const restored = await checkboxes(); expect(restored[0]).toBeChecked();
    fireEvent.click(restored[0]);
    await waitFor(() => expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(2));
    expect(JSON.parse(String(fixture.calls.filter((call) => call.init?.method === "POST")[1].init?.body))).toEqual({ zero_expense_allocation_ids: [] });
    await waitFor(() => expect(restored[0]).not.toBeChecked());
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(fixture.calls.filter((call) => call.init?.method === "POST").every((call) => call.path.endsWith("/validate"))).toBe(true);
  });

  it("keeps routine validate body undefined and accepts canonical all-ZERO without fake rows/documents/payment", async () => {
    const fixture = server(report(ids, true));
    render(<StructuredRenditionReportCard request={request} />);
    const boxes = await checkboxes(); expect(boxes.every((box) => box.getAttribute("data-state") === "checked")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Validación del informe sin pendientes. No se ha enviado la rendición ni autenticado una transferencia bancaria."));
    const posts = fixture.calls.filter((call) => call.init?.method === "POST");
    expect(posts).toHaveLength(1); expect(posts[0].init?.body).toBeUndefined();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(refundTotals().getByText("Total por devolver").nextElementSibling).toHaveTextContent(formatRequestCurrency(200));
    expect(refundTotals().getByText("Total registrado").nextElementSibling).toHaveTextContent(formatRequestCurrency(0));
    expect(screen.getByText("Aún no hay comprobantes agregados al informe.")).toBeInTheDocument();
  });

  it("rolls back to the saved selection on authoritative 409, blocks readiness, and never posts fabricated rows/docs", async () => {
    const fixture = server(report(), true);
    render(<StructuredRenditionReportCard request={request} />);
    const boxes = await checkboxes(); fireEvent.click(boxes[0]);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Declaración cambió: gasto o comprobante pendiente"));
    await waitFor(() => expect(boxes[0]).not.toBeChecked()); expect(screen.queryByText("Sin gasto validado")).not.toBeInTheDocument();
    expect(screen.queryByText(/pendiente de validar/)).not.toBeInTheDocument();
    expect(screen.queryByText("Guardando…")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1);
    expect(fixture.calls.some((call) => /rows|payment|documents/.test(call.path) && call.init?.method === "POST")).toBe(false);
  });

  it("disables assigned pending OCR and invalidates cached ZERO on fresh canonical stale GET", async () => {
    const pending = { receipt: { id: "pending", document_id: "pending-doc", request_allocation_id: ids[0], confirmed_at: null, ocr_status: "PROCESSING" }, latest_extraction: null, duplicate_candidates: [] } as unknown as RequestReceiptReview;
    const fixture = server(report([ids[0]]), false, [pending]);
    const view = render(<StructuredRenditionReportCard request={request} />);
    const boxes = await screen.findAllByRole("checkbox", { name: "Sin gasto en esta POA" });
    await screen.findByText("Elimina o marca como extra el comprobante de esta POA para marcarla sin gasto.");
    expect(boxes[0]).toBeDisabled();
    fixture.setReport({ ...report(), zero_expense_declaration_valid: false, zero_expense_declaration_warning: "Declaración desactualizada" });
    view.rerender(<StructuredRenditionReportCard request={request} refreshSignal={1} />);
    await screen.findByText("Declaración desactualizada");
    expect(boxes[0]).not.toBeChecked(); expect(screen.queryByText("Sin gasto validado")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
    const missingProof = report([ids[0]]);
    missingProof.status = "EXPORTED";
    missingProof.settlement_report_document_id = "generated-report";
    missingProof.allocation_coverage[0] = { ...missingProof.allocation_coverage[0], expected_return_amount: 100, return_validation_status: "MISSING_PROOF" };
    fixture.setReport(missingProof);
    const onReadinessChange = vi.fn();
    view.rerender(<StructuredRenditionReportCard request={request} refreshSignal={2} onReadinessChange={onReadinessChange} />);
    await screen.findByText("Informe generado desactualizado");
    await waitFor(() => expect(onReadinessChange).toHaveBeenLastCalledWith(false, expect.any(Array), expect.objectContaining({
      generatedAligned: false, canGenerate: false,
      items: expect.arrayContaining([expect.objectContaining({ code: "UNCONFIRMED_RECEIPTS_PENDING", status: "blocker" })]),
    })));
  });

  it("hides controls in readonly/PAID/EXPORTED/legacy/non-GIOF and refuses a revoked actor before fetch", async () => {
    const fixture = server(report());
    const view = render(<StructuredRenditionReportCard request={request} readOnly />);
    await screen.findByText("En preparación");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    view.rerender(<StructuredRenditionReportCard request={{ ...request, status: "PAID" }} />);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fixture.setReport({ ...report(), status: "EXPORTED" });
    view.rerender(<StructuredRenditionReportCard request={request} refreshSignal={1} />);
    await screen.findByText("Informe generado"); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fixture.setReport({ ...report(), zero_expense_allocation_ids: undefined });
    view.rerender(<StructuredRenditionReportCard request={request} refreshSignal={2} />);
    await screen.findByText("En preparación"); expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    act(() => useAuthStore.setState({ user: { id: "actor", role: { code: ROLE_CODE.AUDITOR_DIRECCION } } as AuthUser }));
    const hook = renderHook(() => useRequestRenditionReportActions());
    await act(async () => {
      await expect(hook.result.current.validateReport(request.id, { zero_expense_allocation_ids: [ids[0]] }, request)).rejects.toThrow("asignación GIOF");
    });
    expect(hook.result.current.isLoading).toBe(false);
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
    act(() => useAuthStore.setState({ user: { id: "actor", role: { code: ROLE_CODE.GIOF_GESTOR } } as AuthUser }));
    const releasePost = fixture.pausePost();
    let validation!: Promise<unknown>;
    act(() => { validation = hook.result.current.validateReport(request.id, { zero_expense_allocation_ids: [ids[0]] }, request).catch((error: unknown) => error); });
    await waitFor(() => expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1));
    act(() => useAuthStore.setState({ user: { id: "other-actor", role: { code: ROLE_CODE.GIOF_GESTOR } } as AuthUser }));
    await act(async () => { releasePost(); expect(await validation).toMatchObject({ name: "AbortError" }); });
    expect(hook.result.current.isLoading).toBe(false);
    expect(screen.queryByText("Sin gasto validado")).not.toBeInTheDocument();
  });

  it("shows origin1300/report1845.90 global excess545.90 without target/line/OCR double counting", async () => {
    const current = globalReport(1845.90);
    current.allocation_coverage[0] = { ...current.allocation_coverage[0], expected_return_amount: 739.10 };
    const fixture = server(current, false, [{ receipt: { id: "raw-ocr", amount: 9000, confirmed_at: null }, duplicate_candidates: [] } as unknown as RequestReceiptReview]);
    render(<StructuredRenditionReportCard request={globalRequest()} />);
    await screen.findByText("Resultado global: Exceso");
    const summary = within(screen.getByTestId("rendition-global-summary"));
    expect(summary.getByText(`Anticipo entregado: ${formatRequestCurrency(1300)}`)).toBeInTheDocument();
    expect(summary.getByText(`Gasto sustentado: ${formatRequestCurrency(1845.90)}`)).toBeInTheDocument();
    expect(summary.queryByText(/Exceso por pagar:/)).not.toBeInTheDocument();
    expect(summary.queryByText(/739|1285|9,000|Exceso pagado/)).not.toBeInTheDocument();
    expect(summary.getByText(/La devolución se registra una sola vez en «Devolución general del anticipo»/)).toBeInTheDocument();
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it("shows global EXACT with a zero POA and marks explicit clear pending while the save is in flight", async () => {
    const fixture = server(globalReport(1300));
    render(<StructuredRenditionReportCard request={globalRequest()} />);
    await screen.findByText("Resultado global: Coincide con el anticipo");
    const summary = within(screen.getByTestId("rendition-global-summary"));
    expect(within(screen.getByRole("region", { name: "Devolución general del anticipo" })).getByText("No tienes que devolver dinero.")).toBeInTheDocument();
    expect(summary.queryByText(/Pago|Devolución requerida/)).not.toBeInTheDocument();
    const boxes = await checkboxes();
    fixture.pausePost();
    fireEvent.click(boxes[0]);
    expect(summary.getByText("Cambios pendientes de validación")).toBeInTheDocument();
    expect(summary.getByLabelText("Resultado global por verificar")).toBeInTheDocument();
    expect(summary.queryByText("Resultado global: Coincide con el anticipo")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    await waitFor(() => expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1));
    expect(JSON.parse(String(fixture.calls.find((call) => call.init?.method === "POST")!.init?.body))).toEqual({ zero_expense_allocation_ids: [] });
  });

  it.each([false, true])("blocks actual NOT_REQUIRED global RETURN without proof, including generated parent readiness (allZERO=%s)", async (allZero) => {
    const current = globalReport(0);
    if (!allZero) {
      current.rows = [{ ...rows[0], request_allocation_id: ids[1], amount: 1000 }];
      current.zero_expense_allocation_ids = current.zero_expense_allocation_ids!.filter((id) => id !== ids[1]);
      current.totals.total_amount = 1000;
    }
    current.allocation_coverage = current.allocation_coverage.map((item, index) => ({ ...item,
      has_rows: !allZero && index === 1, row_count: !allZero && index === 1 ? 1 : 0,
      expected_return_amount: index === 0 ? (allZero ? 1300 : 300) : 0, return_validation_status: "NOT_REQUIRED", line_return: null }));
    const fixture = server(current);
    fixture.setRefund(refundRead(current, 1300));
    const onReadinessChange = vi.fn();
    const view = render(<StructuredRenditionReportCard request={globalRequest()} onReadinessChange={onReadinessChange} />);
    await screen.findByRole("region", { name: "Devolución general del anticipo" });
    await waitFor(() => expect(refundTotals().getByText("Total por devolver").nextElementSibling).toHaveTextContent(formatRequestCurrency(allZero ? 1300 : 300)));
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    fixture.setReport({ ...current, status: "EXPORTED", settlement_report_document_id: "generated" });
    view.rerender(<StructuredRenditionReportCard request={globalRequest()} refreshSignal={1} onReadinessChange={onReadinessChange} />);
    await screen.findByText("Informe generado desactualizado");
    expect(onReadinessChange).toHaveBeenLastCalledWith(false, expect.any(Array), expect.objectContaining({
      generatedAligned: false, canGenerate: false,
      items: expect.arrayContaining([expect.objectContaining({ code: "GLOBAL_REPORT_NOT_READY", status: "blocker" })]),
    }));
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it("keeps all-ZERO return1300 blocked by legacy line proof until the current G2 read confirms linked operations and send authority", async () => {
    const current = globalReport(0);
    const fixture = server(current);
    fixture.setRefund(refundRead(current, 1300));
    const view = render(<StructuredRenditionReportCard request={globalRequest()} />);
    await screen.findByRole("region", { name: "Devolución general del anticipo" });
    await waitFor(() => expect(refundTotals().getByText("Total por devolver").nextElementSibling).toHaveTextContent(formatRequestCurrency(1300)));
    expect(screen.queryByRole("button", { name: "Registrar devolución" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(refundTotals().getByText("Total registrado").nextElementSibling).toHaveTextContent(formatRequestCurrency(0));
    current.allocation_coverage[0] = { ...current.allocation_coverage[0], return_validation_status: "VALID", line_return: {
      id: "refund", returned_amount: 1300, justification: "Sin gasto", return_proof_document_id: "proof", return_proof_filename: "devolucion.pdf", status: "DRAFT", validated_at: null,
    } };
    fixture.setReport({ ...current });
    fixture.setDocuments([{ id: "proof", payment_request_id: request.id, scope_type: "ALLOCATION", request_allocation_id: ids[0], document_category: "RETURN_PROOF", upload_status: "PERMANENT", original_filename: "devolucion.pdf" } as RequestDocument]);
    view.rerender(<StructuredRenditionReportCard request={globalRequest()} refreshSignal={1} />);
    await screen.findByText("Constancia: devolucion.pdf");
    await waitFor(() => expect(refundTotals().getByText("Total registrado").nextElementSibling).toHaveTextContent(formatRequestCurrency(0)));
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(refundTotals().getByText("Total registrado").nextElementSibling).toHaveTextContent(formatRequestCurrency(0));
    const complete = { ...refundRead(current, 1300), refund_id: "global-refund", revision: "1", registered: "1300.00", pending: "0.00", status: "COMPLETE",
      can_finalize: true, can_generate_report: true, can_send: false, export_blocker: null,
      sources: [{ ...refundSource("A", "1300.00"), original_amount: "1300.00", original_amount_pen: "1300.00", registered_return_amount: "1300.00", remaining_return_amount: "0.00" }],
      movements: [{ id: "movement", actual_amount: "1300.00", justification: "Sin gasto", document_ids: ["global-proof"], operation_reference: null,
        splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "1300.00", amount_pen: "1300.00" }] }] };
    fixture.setDocuments([refundProof("global-proof", { payment_request_id: request.id })]);
    fixture.setRefund(complete);
    fixture.setReport({ ...current, status: "READY" });
    view.rerender(<StructuredRenditionReportCard request={globalRequest()} refreshSignal={2} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Generar informe" })).toBeEnabled());
    expect(refundTotals().getByText("Total registrado").nextElementSibling).toHaveTextContent(formatRequestCurrency(1300));
    const onReadinessChange = vi.fn();
    fixture.setReport({ ...current, status: "EXPORTED", settlement_report_document_id: "generated" });
    view.rerender(<StructuredRenditionReportCard request={globalRequest()} refreshSignal={3} onReadinessChange={onReadinessChange} />);
    await screen.findByText("Informe generado desactualizado");
    await waitFor(() => expect(onReadinessChange).toHaveBeenLastCalledWith(false, expect.any(Array), expect.objectContaining({
      generatedAligned: false, finance: expect.objectContaining({ pending: "0.00", canFinalize: true, canSend: false }),
    })));
    fixture.setRefund({ ...complete, can_send: true });
    view.rerender(<StructuredRenditionReportCard request={globalRequest()} refreshSignal={4} onReadinessChange={onReadinessChange} />);
    await screen.findByText("Informe generado alineado");
    expect(onReadinessChange).toHaveBeenLastCalledWith(true, [], expect.objectContaining({
      generatedAligned: true, finance: expect.objectContaining({ pending: "0.00", canFinalize: true, canSend: true }),
    }));
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it("labels excess paid only with same-request PAID cash545.90 and server-linked nonpending proof", async () => {
    server(globalReport(1845.90));
    const payment = { id: "payment", payment_request_id: request.id, amount_paid: 545.90, paid_at: "2026-10-01", proof_document_id: "proof", proof_pending: false } as RequestPayment;
    const view = render(<StructuredRenditionReportCard request={{ ...globalRequest(), status: "PAID", payment }} />);
    await screen.findByText(`Exceso pagado: ${formatRequestCurrency(545.90)}`);
    for (const invalidPayment of [{ ...payment, amount_paid: 1845.90 }, { ...payment, payment_request_id: "advance" }, { ...payment, proof_pending: true }, { ...payment, proof_document_id: null }]) {
      view.rerender(<StructuredRenditionReportCard request={{ ...globalRequest(), status: "PAID", payment: invalidPayment }} />);
      expect(screen.getByText(`Exceso por pagar: ${formatRequestCurrency(545.90)}`)).toBeInTheDocument();
      expect(screen.queryByText(/Exceso pagado:/)).not.toBeInTheDocument();
    }
  });

  it("keeps absent origin or invalid canonical total unknown instead of displaying zero, without an endless loading placeholder", async () => {
    const fixture = server(globalReport(1845.90));
    fixture.setRefund({ ...refundRead(globalReport(1845.90), 1300), sources: [], current_outcome: null });
    const view = render(<StructuredRenditionReportCard request={{ ...request, relatedRequest: undefined }} />);
    await screen.findByText(`Gasto sustentado: ${formatRequestCurrency(1845.90)}`);
    // The refund read finished: an amount that cannot be evaluated is stated, not shown as still loading.
    const readSummary = within(screen.getByTestId("rendition-global-summary"));
    await waitFor(() => expect(screen.getByTestId("rendition-global-summary")).toHaveAttribute("aria-busy", "false"));
    expect(readSummary.getByText("Anticipo entregado: Pendiente de evaluación")).toBeInTheDocument();
    expect(readSummary.getByText("Resultado global: Pendiente de evaluación")).toBeInTheDocument();
    expect(readSummary.queryByLabelText("Anticipo: pendiente de lectura")).not.toBeInTheDocument();
    expect(readSummary.queryByLabelText("Resultado global por verificar")).not.toBeInTheDocument();
    expect(readSummary.queryByText(/Anticipo entregado: S\//)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    fixture.setReport({ ...globalReport(1845.90), totals: { ...globalReport(1845.90).totals, total_amount: null as unknown as number } });
    view.rerender(<StructuredRenditionReportCard request={globalRequest()} refreshSignal={1} />);
    await screen.findByText("Gasto sustentado: Pendiente de evaluación");
    const summary = within(screen.getByTestId("rendition-global-summary"));
    expect(summary.getByText("Resultado global: Pendiente de evaluación")).toBeInTheDocument();
    expect(summary.queryByText(/Saldo:|Devolución requerida:|Exceso por pagar:/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it("keeps observed historical refund evidence visible without prescribing a line refund for global EXCESS", async () => {
    const current = globalReport(1845.90);
    current.allocation_coverage[1] = { ...current.allocation_coverage[1], expected_return_amount: 739.10, returned_amount: 739.10,
      return_validation_status: "VALID", line_return: { id: "historical-return", returned_amount: 739.10,
        justification: "Registro histórico", return_proof_document_id: "historical-proof", return_proof_filename: "historico.pdf", status: "VALID", validated_at: "2026-10-01" } };
    const fixture = server(current);
    fixture.setDocuments([{ id: "historical-proof", payment_request_id: request.id, request_allocation_id: ids[1],
      document_category: "RETURN_PROOF", upload_status: "PERMANENT", original_filename: "historico.pdf" } as RequestDocument]);
    render(<StructuredRenditionReportCard request={{ ...globalRequest(), status: "OBSERVED" }} />);
    await screen.findByText("Resultado global: Exceso");
    expect(screen.getByText("Constancia: historico.pdf")).toBeInTheDocument();
    expect(screen.queryByText(/Debes devolver|se solicita solo si GIOF|En esta preparación inicial no se solicita/)).not.toBeInTheDocument();
    expect(screen.getByText("Justificación: Registro histórico")).toBeInTheDocument();
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it("offers the owner global operation controls for current RETURN300 before observation, without fabricating proof", async () => {
    const current = globalReport(0);
    current.rows = [{ ...rows[0], request_allocation_id: ids[1], amount: 1000 }];
    current.zero_expense_allocation_ids = current.zero_expense_allocation_ids!.filter((id) => id !== ids[1]);
    current.allocation_coverage = current.allocation_coverage.map((coverage, index) => ({ ...coverage,
      has_rows: index === 1, row_count: index === 1 ? 1 : 0, row_total_amount: index === 1 ? 1000 : 0,
      expected_return_amount: index === 0 ? 300 : 0 }));
    current.total_amount = 1000;
    current.totals = { total_amount: 1000, missing_allocations: [], by_allocation: current.allocation_coverage };
    const fixture = server(current);
    fixture.setRefund(refundRead(current, 1300));
    render(<StructuredRenditionReportCard request={{ ...globalRequest(), requester_id: "actor" }} />);
    const amounts = await screen.findAllByLabelText(/^Importe asignado /);
    expect(refundTotals().getByText("Total por devolver").nextElementSibling).toHaveTextContent(formatRequestCurrency(300));
    expect(screen.getByRole("button", { name: "Generar informe" })).toBeDisabled();
    for (const amount of amounts) expect(amount).toBeDisabled();
    expect(screen.getByText("Adjunta una constancia permanente elegible en el Paso 2 antes de registrar o modificar importes.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Agregar operación" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar devolución" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.queryByText(/Devolución registrada/)).not.toBeInTheDocument();
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
  });

  it("does not require line proof for global EXACT and leaves dirty global instructions pending", async () => {
    const current = globalReport(1300);
    current.allocation_coverage[0] = { ...current.allocation_coverage[0], expected_return_amount: 90, return_validation_status: "MISSING_PROOF" };
    const fixture = server(current);
    render(<StructuredRenditionReportCard request={{ ...globalRequest(), status: "OBSERVED" }} />);
    await screen.findByText("Resultado global: Coincide con el anticipo");
    expect(screen.queryByText(/Debes devolver|Selecciona o adjunta una constancia|se solicita solo si GIOF/)).not.toBeInTheDocument();
    const boxes = await checkboxes();
    fixture.pausePost();
    fireEvent.click(boxes[0]);
    expect(within(screen.getByTestId("rendition-global-summary")).getByText("Cambios pendientes de validación")).toBeInTheDocument();
    expect(within(screen.getByTestId("rendition-global-summary")).getByLabelText("Resultado global por verificar")).toBeInTheDocument();
    expect(screen.queryByText(/Devolución requerida:/)).not.toBeInTheDocument();
    await waitFor(() => expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1));
    expect(fixture.calls.every((call) => call.init?.method !== "POST" || call.path.endsWith("/validate"))).toBe(true);
  });

  it("disables the sole validation action during bulk inclusion and canonical reconciliation without duplicate POST", async () => {
    const receipt = { receipt: { id: "confirmed", document_id: "pending-doc", request_allocation_id: ids[0],
      confirmed_at: "2026-10-01", issuer_name: "Proveedor", amount: 100, currency: "PEN" }, duplicate_candidates: [] } as unknown as RequestReceiptReview;
    const fixture = server(report(), false, [receipt]);
    render(<StructuredRenditionReportCard request={request} />);
    await screen.findByRole("button", { name: "Agregar seleccionados al informe" });
    fireEvent.click(screen.getByRole("checkbox", { name: /Seleccionar todos/ }));
    const releasePost = fixture.pausePost();
    const releaseGet = fixture.pauseGet();
    fireEvent.click(screen.getByRole("button", { name: "Agregar seleccionados al informe" }));
    await waitFor(() => expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Comprobar pendientes del informe" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Comprobar pendientes del informe" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    act(releasePost);
    await waitFor(() => expect(screen.getByRole("button", { name: "Comprobar pendientes del informe" })).toHaveTextContent("Sincronizando informe…"));
    expect(screen.getByRole("button", { name: "Comprobar pendientes del informe" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Comprobar pendientes del informe" }));
    expect(fixture.calls.filter((call) => call.init?.method === "POST")).toHaveLength(1);
    act(releaseGet);
    await waitFor(() => expect(screen.getByRole("button", { name: "Comprobar pendientes del informe" })).toBeEnabled());
    expect(fixture.calls.some((call) => call.path.endsWith("/validate"))).toBe(false);
  });

  it("retries failed report loading with exactly one additional GET, no writes, and exposes inflight status", async () => {
    const fixture = server(globalReport(1845.90));
    fixture.failGets(1);
    render(<StructuredRenditionReportCard request={globalRequest()} readOnly />);
    const retry = await screen.findByRole("button", { name: "Reintentar carga del informe" });
    const releaseGet = fixture.pauseGet();
    fireEvent.click(retry);
    await waitFor(() => expect(fixture.calls.filter((call) => call.path.endsWith("rendition-report"))).toHaveLength(2));
    expect(screen.getByRole("region", { name: "Resumen del informe" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByRole("button", { name: "Reintentar carga del informe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Comprobar pendientes del informe" })).not.toBeInTheDocument();
    act(releaseGet);
    await screen.findByText("Resultado global: Exceso");
    expect(fixture.calls.filter((call) => call.path.endsWith("rendition-report"))).toHaveLength(2);
    expect(fixture.calls.some((call) => call.init?.method === "POST")).toBe(false);
  });
});
