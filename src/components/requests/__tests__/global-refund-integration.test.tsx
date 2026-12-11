import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api-client";
import { StructuredRenditionReportCard } from "@/components/requests/structured-rendition-report-card";
import type { GlobalRefundCurrentRead, GlobalRefundRead } from "@/types/global-refund";
import { emptyRefund, refundProof, refundReadFacts } from "@/test-utils/global-refund";
import { canDeclareRenditionZeroExpense } from "@/hooks/use-requests";
import { useAuthStore } from "@/stores/auth-store";
import { REQUEST_STATUS, REQUEST_TYPE, REXAN_OUTCOME, type PaymentRequest, type RequestDocument, type RequestRenditionReport } from "@/types/requests";
import type { PatchGlobalRefundEvidenceInput, PatchGlobalRefundInput } from "@/types/global-refund";

const mocks = vi.hoisted(() => ({
  data: null as GlobalRefundRead | null, error: null as string | null, loading: false,
  outcome: "DEVOLUCION" as string, report: null as RequestRenditionReport | null,
  hasGlobalHistory: false,
  documents: [] as RequestDocument[], refetchAfterWrite: vi.fn(), refetchReport: vi.fn(),
  upsertLineReturn: vi.fn(), deleteLineReturn: vi.fn(), generateReport: vi.fn(), refetch: vi.fn(),
}));
vi.mock("@/lib/api-client", async original => {
  const actual = await original<typeof import("@/lib/api-client")>();
  return { ...actual, api: { ...actual.api, patch: vi.fn() } };
});
vi.mock("@/hooks/use-global-refund", () => ({ useGlobalRefund: () => ({ data: mocks.data, error: mocks.error, loading: mocks.loading, hasGlobalHistory: mocks.hasGlobalHistory, refetch: mocks.refetch, refetchAfterWrite: mocks.refetchAfterWrite }) }));
vi.mock("@/lib/rendition-report-readiness", () => ({ getRenditionReportReadiness: () => ({ eligible: true, returnRegistered: true, preview: { outcome: mocks.outcome, balanceAmount: 10 } }) }));
vi.mock("@/hooks/use-requests", async original => ({
  ...await original<typeof import("@/hooks/use-requests")>(),
  useRequestRenditionReport: () => ({ report: mocks.report, isLoading: false, isRefreshing: false, error: null, refetch: vi.fn(), refetchOrThrow: mocks.refetchReport }),
  useRequestDocuments: () => ({ documents: mocks.documents, hasFetched: true, isLoading: false, isRefreshing: false, error: null, refetch: vi.fn() }),
  useRequestReceiptReviews: () => ({ receipts: [], hasFetched: true, isLoading: false, isRefreshing: false, error: null, refetch: vi.fn() }),
  useRequestRenditionReportActions: () => ({ isLoading: false, upsertLineReturn: mocks.upsertLineReturn, deleteLineReturn: mocks.deleteLineReturn, generateReport: mocks.generateReport }),
}));

function actor(id = "owner", role = "GIOF_GESTOR") {
  useAuthStore.setState({ user: { id, firstName: "Actor", lastName: "Prueba", email: null, documentNumber: "synthetic", role: { code: role, name: role }, onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic" });
}
function assignedWork(assigneeId = "owner"): NonNullable<PaymentRequest["giof_work"]> {
  return { pool: "REXAN", assigneeId, assignmentVersion: "1", canAcquire: false, canEdit: true, readOnly: false, lease: null };
}

/** The G2 editor exposes Save only when the actor may write the refund. */
const saveButton = () => screen.queryByRole("button", { name: "Guardar devolución" });
const permanentProof = (id: string) => refundProof(id, { upload_status: "PERMANENT", original_filename: `${id}.pdf`, safe_filename: `${id}.pdf` });

function request(): PaymentRequest {
  return {
    id: "request", request_code: "REXAN-001", sequential_number: "1", request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    status: REQUEST_STATUS.OBSERVED, fiscal_year: 2026, requested_amount: 200, currency: "PEN", concept: "Rendición",
    requester_id: "owner", budget_planning_line_id: null, budgetPlanningLine: null, budget_month: null,
    organizational_unit_id: null, organizationalUnit: null, scheduled_rendition_at: null,
    related_request_id: "advance", relatedRequest: { id: "advance", request_code: "ANT-001", sequential_number: "1",
      request_type: REQUEST_TYPE.ADVANCE, status: REQUEST_STATUS.PAID, requested_amount: 200, currency: "PEN", concept: "Anticipo",
      requester_id: "owner", created_at: "2026-06-01" },
    supplier_ruc: null, supplier_name: null, document_type: null, has_associated_contract: false,
    beneficiary_name: null, beneficiary_document_type: null, beneficiary_document_number: null,
    bank_code: null, bank_name: null, account_type: null, bank_account: null, bank_cci: null,
    submitted_at: null, observed_at: null, approved_at: null, rejected_at: null, paid_at: null,
    disbursed_at: null, amount_disbursed: null, notes: null, created_at: "2026-06-01", updated_at: "2026-06-01", allocations: [],
  };
}
function current(): GlobalRefundRead {
  return { ...refundReadFacts(), refund_id: "refund-hidden", revision: "1", report_revision: "a".repeat(64), currency: "PEN", required: "10.00",
    registered: "10.00", pending: "0.00", status: "COMPLETE", blockers: [], legacy_blocked: false, legacy_count: 0,
    can_finalize: true, accepted_rows_coherent: true, coherence: { state: "COHERENT", accepted_rows_coherent: true, rows: [] },
    can_generate_report: true, can_send: false, export_blocker: null,
    movements: [{ id: "movement-hidden", operation_reference: null, actual_amount: "10.00", justification: "Transferencia declarada", document_ids: ["proof-hidden"], splits: [] }] };
}
/** Evidence contract v2 is the only writable contract for new bank transfers. */
function writableRefund(): GlobalRefundRead {
  return { ...emptyRefund(), evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true } };
}
function legacyRead(): GlobalRefundRead {
  return { ...refundReadFacts(), sources: refundReadFacts().sources.map(source => ({ ...source, registered_return_amount: null, remaining_return_amount: null })),
    refund_id: null, revision: "0", report_revision: "a".repeat(64), currency: "PEN", required: "10.00", legacy_snapshot_fingerprint: "d".repeat(64),
    legacy_blocked: true, legacy_count: 1, legacy_references: [{ id: "legacy-hidden", amount: "10.00", currency: "PEN", justification: "Registro anterior", status: "DRAFT",
      document_id: "proof-hidden", settlement_allocation_id: "target-hidden", source_allocation_id: "source-C", origin_execution_id: "execution-C" }], movements: [], can_finalize: false };
}

describe("C2a real structured card gateway", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.data = null; mocks.error = null; mocks.loading = false; mocks.hasGlobalHistory = false; mocks.outcome = REXAN_OUTCOME.DEVOLUCION;
    mocks.documents = []; vi.mocked(api.patch).mockReset().mockResolvedValue({ revision: "1" });
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("NO_NETWORK"); }));
    useAuthStore.setState({ user: null, accessToken: null, isLoading: false });
    mocks.report = { id: "report", request_id: "request", status: "OBSERVED", total_amount: 190, currency: "PEN",
      settlement_report_document_id: null, drive_sync_status: "SYNC_PENDING", drive_sync_error: null, submitted_at: null, exported_at: null,
      rows: [], totals: { total_amount: 190, by_allocation: [], missing_allocations: [] },
      allocation_coverage: [{ request_allocation_id: "target-hidden", request_allocation_label: "POA 200", planned_amount: 200,
        row_total_amount: 190, row_count: 1, has_rows: true, expected_return_amount: 10, returned_amount: 10,
        return_validation_status: "VALID", line_return: { id: "legacy-hidden", returned_amount: 10, justification: "Registro anterior",
          return_proof_document_id: "proof-hidden", return_proof_filename: "Anterior.pdf", status: "DRAFT", validated_at: null } }] };
  });
  afterEach(() => vi.unstubAllGlobals());

  it("503 preserves report and old records read-only, never falls back to line writes or fake zeros", () => {
    mocks.error = "Configuración de devolución global pendiente. Los demás datos de la solicitud siguen disponibles.";
    render(<StructuredRenditionReportCard request={request()} />);
    const summary = screen.getByRole("region", { name: "Devolución general del anticipo" });
    expect(summary).toHaveTextContent("Configuración de devolución global pendiente");
    expect(within(summary).getAllByText("Pendiente de lectura")).toHaveLength(3);
    expect(screen.getByRole("region", { name: "Resumen del informe" })).toHaveTextContent("190");
    expect(screen.getByText("Registros anteriores por línea POA (solo lectura)")).toBeInTheDocument();
    expect(screen.getAllByText(/Registro anterior/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Registrar devolución|Editar devolución|Quitar registro de devolución/ })).not.toBeInTheDocument();
    expect(mocks.upsertLineReturn).not.toHaveBeenCalled(); expect(mocks.deleteLineReturn).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Generar informe/ })).toBeDisabled();
  });

  it("legacy flag shows explicit review hold without inventing another bank operation", () => {
    mocks.data = legacyRead();
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByText(/devoluciones registradas con el sistema anterior/)).toBeInTheDocument();
    expect(screen.queryByText(/GLOBAL_REFUND_LEGACY_REVIEW_REQUIRED/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Operación 1/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Guardar|Conciliar|Usar este registro/ })).not.toBeInTheDocument();
  });

  it("active operations survive an EXACT outcome and show server conflict instead of being discarded", () => {
    mocks.outcome = REXAN_OUTCOME.EXACT;
    mocks.data = { ...current(), legacy_blocked: false, registered: "10.00", pending: "0.00", required: "0.00", status: "CONFLICT",
      blockers: ["GLOBAL_REFUND_OVER_REGISTERED"], accepted_rows_coherent: true, coherence: { state: "COHERENT", accepted_rows_coherent: true, rows: [] },
      can_finalize: false, can_generate_report: false, can_send: false, export_blocker: "GLOBAL_REFUND_NOT_READY" };
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveTextContent("Operación 1");
    expect(screen.getByText(/no se descartan ni se reducen/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Generar informe/ })).toBeDisabled();
    expect(document.body).not.toHaveTextContent("movement-hidden");
  });

  it("explains refund blockers and changed receipts in Spanish without codes or ids", () => {
    mocks.outcome = REXAN_OUTCOME.EXACT;
    mocks.report = { id: "report", request_id: "request", status: "DRAFT", currency: "PEN", total_amount: 0, settlement_report_document_id: null,
      drive_sync_status: "PENDING", drive_sync_error: null, submitted_at: null, exported_at: null, allocation_coverage: [],
      totals: { total_amount: 0, by_allocation: [], missing_allocations: [] },
      rows: [{ id: "row-1", request_id: "request", request_allocation_id: "alloc-1", request_document_id: "3f2a9c1e-8b7d-4e6f-9a0b-1c2d3e4f5a6b",
        purchase_date: "2026-06-02", provider_name: "Proveedor", receipt_number: "F001-1", detail: "Gasto", amount: 10, currency: "PEN" }] } as unknown as RequestRenditionReport;
    mocks.data = { ...current(), legacy_blocked: false, registered: "10.00", pending: "0.00", required: "0.00", status: "CONFLICT",
      blockers: ["GLOBAL_REFUND_OVER_REGISTERED"], accepted_rows_coherent: false,
      coherence: { state: "DIFF", accepted_rows_coherent: false, rows: [{ row_id: "row-1", request_allocation_id: "alloc-1", state: "DIFF", code: "SOURCE_FIELDS_CHANGED" }] },
      can_finalize: false, can_generate_report: false, can_send: false, export_blocker: "GLOBAL_REFUND_NOT_READY" };
    render(<StructuredRenditionReportCard request={request()} />);
    expect(document.body).not.toHaveTextContent(/GLOBAL_REFUND_OVER_REGISTERED|SOURCE_FIELDS_CHANGED|3f2a9c1e-8b7d/);
    expect(screen.getAllByText("Sustento no disponible").length).toBeGreaterThan(0);
  });

  it("source DIFF blocks readiness despite a purported complete amount and no legacy blocker", () => {
    mocks.data = { ...current(), legacy_blocked: false, registered: "10.00", pending: "0.00", status: "COMPLETE", blockers: [],
      accepted_rows_coherent: false, coherence: { state: "DIFF", accepted_rows_coherent: false, rows: [] },
      can_generate_report: false, can_send: false, export_blocker: "ACCEPTED_ROWS_COHERENCE_REQUIRED" };
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByText(/Hay diferencias entre las filas/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Generar informe/ })).toBeDisabled();
    expect(mocks.generateReport).not.toHaveBeenCalled();
  });

  it("keeps known global history on hold after an EXACT source refresh fails", () => {
    mocks.outcome = REXAN_OUTCOME.EXACT; mocks.hasGlobalHistory = true; mocks.error = "Lectura pendiente";
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveTextContent("Lectura pendiente");
    expect(screen.getByRole("button", { name: /Generar informe/ })).toBeDisabled();
  });

  it.each([["EXACT", REXAN_OUTCOME.EXACT], ["EXCESS", REXAN_OUTCOME.EXCESS]] as const)("server %s outcome without operations shows no refund required and no editor", (currentOutcome, outcome) => {
    actor(); mocks.outcome = outcome; mocks.report!.allocation_coverage = [];
    mocks.data = { ...emptyRefund(), required: "0.00", pending: "0.00", current_outcome: currentOutcome };
    render(<StructuredRenditionReportCard request={request()} />);
    const summary = screen.getByRole("region", { name: "Devolución general del anticipo" });
    expect(summary).toHaveAttribute("aria-busy", "false");
    expect(within(summary).getByText("No tienes que devolver dinero.")).toBeInTheDocument();
    expect(saveButton()).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Registro de operaciones bancarias" })).not.toBeInTheDocument();
  });

  it("keeps the refund panel busy while the G2 read is still unknown", () => {
    actor(); mocks.outcome = REXAN_OUTCOME.EXACT; mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("No requiere devolución")).not.toBeInTheDocument();
    expect(saveButton()).not.toBeInTheDocument();
  });

  it("preserves reimbursement line controls outside the REXAN scope", () => {
    render(<StructuredRenditionReportCard request={{ ...request(), request_type: REQUEST_TYPE.REIMBURSEMENT }} />);
    expect(screen.queryByRole("region", { name: "Devolución general del anticipo" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar devolución" })).toBeInTheDocument();
  });

  it.each([
    ["owner", "SOLICITANTE_EPE", true], ["reader", "SOLICITANTE_EPE", false],
    ["manager", "GIOF_GESTOR", false], ["owner", "GIOF_GESTOR", true], ["owner", "GIOF_MANAGER", true],
    ["owner", "AUDITOR_DIRECCION", true], ["owner", "PATROCINADOR", false], ["owner", "UNKNOWN", false],
    ["owner", "ADMIN_SISTEMA", true], ["admin", "ADMIN_SISTEMA", false],
  ])("writer context %s/%s requires actual ownership for requester correction", (id, role, writable) => {
    useAuthStore.setState({ user: { id, firstName: "Actor", lastName: "Prueba", email: null, documentNumber: "synthetic", role: { code: role, name: role }, onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic" });
    mocks.data = { ...current(), refund_id: null, movements: [], revision: "0" };
    mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={request()} />);
    expect(Boolean(saveButton())).toBe(writable);
  });

  it.each([REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED].flatMap(status =>
    ["ADMIN_SISTEMA", "GIOF_GESTOR", "GIOF_MANAGER"].flatMap(role => [false, true].map(assigned => ({ status, role, assigned }))),
  ))("owner $role/$status can edit with assigned=$assigned and no operative lease", ({ status, role, assigned }) => {
    actor("owner", role); mocks.data = emptyRefund(); mocks.report!.status = status; mocks.report!.allocation_coverage = [];
    const ownRequest = { ...request(), status, giof_work: assigned ? assignedWork() : undefined };
    // An administrator who owns the rendition declares like any owner; a GIOF owner still needs the lease.
    expect(canDeclareRenditionZeroExpense(ownRequest)).toBe(role === "ADMIN_SISTEMA");
    render(<StructuredRenditionReportCard request={ownRequest} />);
    expect(screen.getByRole("button", { name: "Justificación línea C" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(screen.queryByText(/Solo lectura: tu contexto/)).not.toBeInTheDocument();
  });

  it.each(["ADMIN_SISTEMA", "GIOF_GESTOR", "GIOF_MANAGER"])("foreign assigned %s cannot write another request", role => {
    actor("operator", role); mocks.data = emptyRefund(); mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={{ ...request(), giof_work: assignedWork("operator") }} />);
    expect(saveButton()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar devolución" })).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([REQUEST_STATUS.PAID, REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED])("owner GIOF cannot edit immutable root %s", status => {
    actor(); mocks.data = emptyRefund(); mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={{ ...request(), status }} />);
    expect(saveButton()).not.toBeInTheDocument();
  });

  it.each(["EXPORTED", "SUBMITTED", "EXPORT_FAILED"])("DRAFT owner GIOF cannot edit locked report %s", status => {
    actor(); mocks.data = emptyRefund(); mocks.report!.status = status; mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={{ ...request(), status: REQUEST_STATUS.DRAFT }} />);
    expect(saveButton()).not.toBeInTheDocument();
  });

  it("says the generated report is what locks the refund, not the user's context", async () => {
    actor("owner", "SOLICITANTE_EPE"); mocks.data = { ...current(), refund_id: "saved-root" }; mocks.report!.status = "EXPORTED"; mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={{ ...request(), status: REQUEST_STATUS.DRAFT }} />);
    expect(await screen.findByText("Solo lectura: el informe generado bloquea la devolución. Podrás editarla si el informe es observado o reabierto.")).toBeInTheDocument();
    expect(screen.queryByText(/Solo lectura: tu contexto/)).not.toBeInTheDocument();
  });

  it("outer readOnly still denies owner GIOF editing", () => {
    actor(); mocks.data = emptyRefund(); mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={request()} readOnly />);
    expect(saveButton()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar devolución" })).not.toBeInTheDocument();
  });

  it.each([REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID, REQUEST_STATUS.CLOSED])("owner ADMIN cannot edit immutable root %s", status => {
    actor("owner", "ADMIN_SISTEMA"); mocks.data = current(); mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={{ ...request(), status }} />);
    expect(saveButton()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar devolución" })).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([false, true])("foreign ADMIN retains global read with explicit readOnly=%s", readOnly => {
    actor("admin", "ADMIN_SISTEMA"); mocks.data = current(); mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={request()} readOnly={readOnly} />);
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveTextContent("Operación 1");
    expect(screen.queryByRole("button", { name: "Guardar devolución" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Importe operación/)).not.toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("outer readOnly still denies owner ADMIN editing", () => {
    actor("owner", "ADMIN_SISTEMA"); mocks.data = emptyRefund(); mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={request()} readOnly />);
    expect(screen.queryByRole("button", { name: "Guardar devolución" })).not.toBeInTheDocument();
  });

  it.each([false, true])("real parent shows one4/6 card list with readOnly=%s", readOnly => {
    actor(); mocks.report!.allocation_coverage = []; mocks.documents = [permanentProof("proof1"), permanentProof("proof2")];
    mocks.data = { ...current(), movements: ["4.00", "6.00"].map((amount, index) => ({
      id: `movement${index + 1}`, actual_amount: amount, operation_reference: null, justification: "Saldo",
      document_ids: [`proof${index + 1}`], splits: [],
    })) };
    render(<StructuredRenditionReportCard request={request()} readOnly={readOnly} />);
    const summary = screen.getByRole("region", { name: "Devolución general del anticipo" });
    if (readOnly) {
      expect(summary.querySelectorAll("details")).toHaveLength(2);
      const second = within(summary).getByText(/^Operación 2:/).closest("details")!;
      fireEvent.click(second.querySelector("summary")!);
      expect(within(summary).getAllByText(/^Operación 1:/)).toHaveLength(1);
      expect(within(summary).getAllByText(/^Operación 2:/)).toHaveLength(1);
      expect(within(summary).queryByLabelText(/Importe transferencia/)).not.toBeInTheDocument();
      expect(within(summary).queryByRole("checkbox", { hidden: true })).not.toBeInTheDocument();
    } else {
      // The writable editor replaces the read-only cards with one bank-transfer dialog.
      fireEvent.click(within(summary).getByRole("button", { name: "Gestionar transferencias" }));
      const dialog = screen.getByRole("dialog", { name: "Transferencias bancarias" });
      expect(within(dialog).getByText("Transferencia 1")).toBeInTheDocument();
      expect(within(dialog).getByText("Transferencia 2")).toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Quitar transferencia 2" })).toBeInTheDocument();
    }
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([["EXACT", REXAN_OUTCOME.EXACT], ["EXCESS", REXAN_OUTCOME.EXCESS]] as const)("owner GIOF keeps saved operations editable under %s so they can be retired", (currentOutcome, outcome) => {
    actor(); mocks.outcome = outcome; mocks.report!.allocation_coverage = []; mocks.documents = [permanentProof("proof-hidden")];
    mocks.data = { ...(current() as GlobalRefundCurrentRead), required: "0.00", pending: "0.00", status: "CONFLICT", blockers: ["GLOBAL_REFUND_OVER_REGISTERED"], current_outcome: currentOutcome };
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.queryByText("No requiere devolución")).not.toBeInTheDocument();
    expect(screen.queryByText("Operaciones guardadas (solo lectura)")).not.toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Gestionar transferencias" }));
    expect(within(screen.getByRole("dialog", { name: "Detalles bancarios" })).getByRole("button", { name: "Quitar transferencia 1" })).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([
    { source_fingerprint: null }, { reconciliation_required: true }, { captured_plan_fingerprint: "f".repeat(64) },
  ])("owner GIOF remains blocked by source/snapshot requirements %j", facts => {
    actor(); mocks.data = { ...emptyRefund(), ...facts }; mocks.report!.allocation_coverage = [];
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByRole("button", { name: "Justificación línea C" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it("owner GIOF starts an absent aggregate, selects stored proofs and saves the total once with CAS and readback", async () => {
    actor(); mocks.data = writableRefund(); mocks.report!.allocation_coverage = [];
    mocks.documents = [permanentProof("proof1"), permanentProof("proof2")];
    mocks.refetchAfterWrite.mockImplementation(async () => {
      const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundInput;
      return { ...writableRefund(), refund_id: "refund", revision: "1", registered: "60.00", pending: "40.00",
        movements: body.movements.map(row => ({ ...row, operation_reference: row.operation_reference ?? null,
          splits: row.splits.map(split => ({ ...split, amount_pen: split.amount })) })) };
    });
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeDisabled();
    for (const code of ["C", "D"]) {
      fireEvent.click(screen.getByRole("button", { name: `Justificación línea ${code}` }));
      fireEvent.change(screen.getByLabelText("Justificación por fuente"), { target: { value: "Saldo no utilizado" } });
      fireEvent.click(screen.getByRole("button", { name: "Aplicar al borrador" }));
    }
    fireEvent.click(screen.getByRole("button", { name: "Seleccionar constancias generales" }));
    for (const id of ["proof1", "proof2"]) fireEvent.click(screen.getByRole("checkbox", { name: `Seleccionar ${id}.pdf` }));
    fireEvent.click(screen.getByRole("button", { name: "Cerrar selector" }));
    fireEvent.change(screen.getByLabelText("Importe asignado C"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("Importe asignado D"), { target: { value: "10" } });
    expect(screen.getByText(/Total de la devolución.*S\/ 60.00/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Generar informe/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Guardar devolución" }));
    await screen.findByText("Devolución guardada");
    expect(api.patch).toHaveBeenCalledOnce();
    const body = vi.mocked(api.patch).mock.calls[0][1] as PatchGlobalRefundEvidenceInput;
    expect(body).toMatchObject({ expected_report_revision: "a".repeat(64), expected_refund_revision: "0", evidence_contract_version: 2, remove_movement_ids: [] });
    expect(body.idempotency_key).toMatch(/^[a-f0-9-]{36}$/);
    expect(body.movements).toHaveLength(1);
    expect(body.movements[0]).toMatchObject({ actual_amount: "60.00", splits: [
      { source_allocation_id: "source-C", origin_execution_id: "execution-C", amount: "50.00" },
      { source_allocation_id: "source-D", origin_execution_id: "execution-D", amount: "10.00" },
    ] });
    expect(body.movements[0].document_coverage).toEqual([
      { document_id: "proof1", scope: "GLOBAL", source_allocation_ids: [] },
      { document_id: "proof2", scope: "GLOBAL", source_allocation_ids: [] },
    ]);
    expect(mocks.refetchAfterWrite).toHaveBeenCalledOnce(); expect(mocks.refetchReport).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("explicit readonly card denies owner editing without changing legacy history", () => {
    useAuthStore.setState({ user: { id: "owner", firstName: "Actor", lastName: "Prueba", email: null, documentNumber: "synthetic", role: { code: "SOLICITANTE_EPE", name: "Solicitante" }, onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic" });
    mocks.data = current(); render(<StructuredRenditionReportCard request={request()} readOnly />);
    expect(saveButton()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar devolución|Guardar devolución de línea|Quitar registro de devolución/ })).not.toBeInTheDocument();
    expect(screen.getByText("Registros anteriores por línea POA (solo lectura)")).toBeInTheDocument();
  });

  it.each([REQUEST_STATUS.PAID, REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED])("root %s cannot prepare legacy despite editable report/admin", status => {
    useAuthStore.setState({ user: { id: "admin", firstName: "Actor", lastName: "Prueba", email: null, documentNumber: "synthetic", role: { code: "ADMIN_SISTEMA", name: "Admin" }, onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic" });
    mocks.data = legacyRead();
    render(<StructuredRenditionReportCard request={{ ...request(), status }} />);
    expect(screen.queryByRole("button", { name: "Preparar conciliación explícita" })).not.toBeInTheDocument();
    expect(saveButton()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Editar devolución|Guardar devolución de línea|Quitar registro de devolución/ })).not.toBeInTheDocument();
  });

  it.each(["DRAFT", "OBSERVED", "EXPORTED", "SUBMITTED"])("OBSERVED root with report %s retains explicit owner preparation and backend guard", status => {
    useAuthStore.setState({ user: { id: "owner", firstName: "Actor", lastName: "Prueba", email: null, documentNumber: "synthetic", role: { code: "SOLICITANTE_EPE", name: "Solicitante" }, onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic" });
    mocks.report!.status = status;
    mocks.data = legacyRead();
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByRole("button", { name: "Preparar conciliación explícita" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Generar informe|Regenerar informe actualizado/ })).toBeDisabled();
  });

  it("legacy presence blocks exact outcome even before GET reports legacy_blocked", () => {
    mocks.outcome = REXAN_OUTCOME.EXACT;
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByRole("region", { name: "Devolución general del anticipo" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Registros anteriores por línea POA (solo lectura)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Generar informe/ })).toBeDisabled();
  });

  it("legacy presence requires a persisted G2 marker even if an inconsistent GET claims completion", () => {
    mocks.data = { ...current(), refund_id: null, movements: [], revision: "0" };
    render(<StructuredRenditionReportCard request={request()} />);
    expect(screen.getByRole("button", { name: /Generar informe/ })).toBeDisabled();
    expect(saveButton()).not.toBeInTheDocument();
  });
});
