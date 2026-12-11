import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RequestDocumentsCard } from "../request-documents-card";
import { SettlementPendingPanel } from "../settlement-preparation/settlement-pending-panel";
import { SettlementPreparationFlow } from "../settlement-preparation/settlement-preparation-flow";
import { useRequestDocuments, useRequestReceiptReviews, useRequestRenditionReport } from "@/hooks/use-requests";
import type { RequestDocumentUploadQueueController } from "@/hooks/use-request-document-upload-queue";
import { clearQueryCache } from "@/lib/query-cache";
import {
  REQUEST_DOCUMENT_UPLOAD_BATCH_STATE,
  REQUEST_DOCUMENT_UPLOAD_FILE_STATE,
  createRequestDocumentUploadQueueState,
  getRequestDocumentUploadQueueSummary,
  type RequestDocumentUploadQueueState,
} from "@/lib/request-document-upload-queue";
import {
  SETTLEMENT_PREPARATION_CTA,
  SETTLEMENT_PREPARATION_STEP,
  type SettlementPendingItem,
  type SettlementPreparationVm,
} from "@/lib/settlement-preparation-vm";
import { useAuthStore } from "@/stores/auth-store";
import { REQUEST_DOCUMENT_CATEGORY } from "@/types/requests";
import type { RequestDocument, RequestReceiptReview, RequestRenditionReport } from "@/types/requests";
import { makeEditor } from "./fixtures/editor-fixtures";
import { emptyRefund } from "@/test-utils/global-refund";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const base = makeEditor({ id: "request-step2", requester_id: "owner", request_type: "ADVANCE_SETTLEMENT", status: "OBSERVED", currency: "USD" });
const allocation = { ...base.allocations[0], payment_request_id: base.id, currency: "USD" as const };
const request = { ...base, allocations: [allocation, { ...allocation, id: "poa-2" }] };

function makeDocument(id: string, category: RequestDocument["document_category"]): RequestDocument {
  return { id, payment_request_id: request.id, document_category: category, scope_type: "REQUEST", original_filename: `${id}.pdf`, safe_filename: `${id}.pdf`, mime_type: "application/pdf", size_bytes: 4, upload_status: "PERMANENT", storage_provider: "DRIVE", created_at: "2026-10-22" };
}

function serve(withReceipt: boolean) {
  const documents = withReceipt ? [makeDocument("invoice", "INVOICE")] : [];
  const receipts: RequestReceiptReview[] = withReceipt ? [{ receipt: { id: "invoice-reading", request_id: request.id, document_id: "invoice", receipt_type: "INVOICE", request_allocation_id: null, confirmed_at: null, confirmed_by_id: null, issuer_document_type: "RUC", issuer_document_number: "20100000001", issuer_name: "Proveedor", series: "F001", number: "1", issue_date: "2026-10-22", amount: 10, currency: "USD", duplicate_status: "CLEAR", ocr_status: "SUCCESS", corrected_fields: null }, latest_extraction: null, duplicate_candidates: [] }] : [];
  const report: RequestRenditionReport = { id: "report", request_id: request.id, status: "DRAFT", total_amount: 0, currency: "USD", settlement_report_document_id: null, drive_sync_status: "SYNC_PENDING", drive_sync_error: null, submitted_at: null, exported_at: null, rows: [], totals: { total_amount: 0, by_allocation: [], missing_allocations: [] }, allocation_coverage: [] };
  const json = (value: unknown) => new Response(JSON.stringify({ data: value }), { headers: { "Content-Type": "application/json" } });
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith("/documents")) return json(documents);
    if (path.endsWith("/receipts")) return json(receipts);
    if (path.endsWith("/rendition-report")) return json(report);
    if (path.endsWith("/refunds")) return json({ ...emptyRefund(), currency: "USD", sources: emptyRefund().sources.map(source => ({ ...source, currency: "USD" })) });
    return new Response("{}", { status: 404 });
  }));
}

function makeQueue(): RequestDocumentUploadQueueController {
  const state: RequestDocumentUploadQueueState = {
    ...createRequestDocumentUploadQueueState(),
    batchState: REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.RUNNING,
    items: [{
      id: "sending",
      file: new File(["x"], "enviando.pdf", { type: "application/pdf" }),
      documentCategory: REQUEST_DOCUMENT_CATEGORY.RECEIPT,
      state: REQUEST_DOCUMENT_UPLOAD_FILE_STATE.UPLOADING,
      retryable: false,
      hasPersistentWarning: false,
    }],
  };
  return {
    state, items: state.items, summary: getRequestDocumentUploadQueueSummary(state), isRunning: true, isNavigationBlocked: true,
    enqueue: vi.fn(), start: vi.fn(), pauseAfterCurrent: vi.fn(), resume: vi.fn(), retry: vi.fn(), retryFailed: vi.fn(),
    remove: vi.fn(), minimize: vi.fn(), restore: vi.fn(), reset: vi.fn(),
  };
}

function Card({ current = request, settlementStepLayout = false, uploadQueue, refreshing = null }: { current?: typeof request; settlementStepLayout?: boolean; uploadQueue?: RequestDocumentUploadQueueController; refreshing?: "receipts" | "documents" | null }) {
  const documents = useRequestDocuments(current.id);
  const receipts = useRequestReceiptReviews(current.id);
  const report = useRequestRenditionReport(current.id);
  return <RequestDocumentsCard request={current} structuredReportLocked={current.status === "OBSERVED"}
    documentsResource={refreshing === "documents" ? { ...documents, isRefreshing: true } : documents}
    receiptsResource={refreshing === "receipts" ? { ...receipts, isRefreshing: true } : receipts}
    reportResource={report} uploadQueue={uploadQueue} {...(settlementStepLayout ? { settlementStepLayout: true } : {})} />;
}

function expectInOrder(...nodes: HTMLElement[]): void {
  nodes.slice(1).forEach((node, index) => {
    expect(nodes[index].compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING, `${nodes[index].textContent} before ${node.textContent}`).toBeTruthy();
  });
}

beforeEach(() => {
  clearQueryCache();
  useAuthStore.setState({ user: { id: "owner", firstName: "Prueba", lastName: "Orden", email: null, documentNumber: "00000000", role: { code: "SOLICITANTE_EPE", name: "Solicitante" }, onboardingCompleted: true, authSource: "LOCAL" }, accessToken: "synthetic-token", isLoading: false });
  vi.stubGlobal("PointerEvent", MouseEvent);
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { value: vi.fn(), configurable: true });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
});
afterEach(() => { cleanup(); clearQueryCache(); vi.unstubAllGlobals(); });

describe("rendition step 2: receipts card layout", () => {
  it("renders warnings, uploader, inline progress, receipts to assign, lines, notes and general sections top to bottom", async () => {
    serve(true);
    render(<Card settlementStepLayout uploadQueue={makeQueue()} />);
    await screen.findByRole("heading", { name: "Sin POA asignado" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Asignar POA a seleccionados" })).toBeInTheDocument());

    expectInOrder(
      screen.getByText(/La rendición fue observada/),
      screen.getByRole("heading", { name: "Sube tus comprobantes" }),
      screen.getByText("Cola de carga"),
      screen.getByRole("button", { name: "Asignar POA a seleccionados" }),
      screen.getByRole("heading", { name: "Sin POA asignado" }),
      screen.getByRole("heading", { name: "Comprobantes por línea POA" }),
      screen.getByText("Cómo funciona"),
      screen.getByRole("heading", { name: "Constancias de devolución general" }),
      screen.getByRole("heading", { name: "Checklist de documentos generales" }),
    );
    expect(screen.queryByRole("heading", { name: "Otros documentos" })).not.toBeInTheDocument();
  });

  it("titles the uploader for receipts and keeps its category select, accepted types and validations", async () => {
    serve(false);
    render(<Card settlementStepLayout />);
    const heading = await screen.findByRole("heading", { name: "Sube tus comprobantes" });
    const uploader = heading.parentElement!.parentElement!;
    expect(heading.nextElementSibling).toHaveTextContent(
      "Sube tus comprobantes y asígnales una línea POA. Puedes seleccionar hasta 20 archivos; se adjuntarán de uno en uno para mantener estable la carga.",
    );
    expect(within(uploader).getByText(/Formatos permitidos:/)).toBeVisible();
    expect(within(uploader).getByLabelText("Archivo")).toBeInTheDocument();
    expect(within(uploader).getByRole("button", { name: "Adjuntar" })).toBeInTheDocument();
  });

  it("offers only the categories that can back a report row, with Boleta de venta selected", async () => {
    serve(false);
    const user = userEvent.setup();
    render(<Card settlementStepLayout />);
    const category = await screen.findByRole("combobox", { name: "Categoría" });
    await waitFor(() => expect(category).toHaveTextContent("Boleta de venta"));
    await user.click(category);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Boleta de venta", "Factura", "Recibo por honorarios", "Recibo de caja", "Otro documento",
    ]);
  });

  it("shows the upload progress inline under the uploader", async () => {
    serve(false);
    render(<Card settlementStepLayout uploadQueue={makeQueue()} />);
    const monitor = (await screen.findByText("Cola de carga")).closest("div[class*='rounded-md']")!;
    expect(within(monitor as HTMLElement).getByText("enviando.pdf")).toBeVisible();
    expectInOrder(screen.getByRole("heading", { name: "Sube tus comprobantes" }), screen.getByText("Cola de carga"));
  });

  it("hides the batch POA bar until a receipt can be selected", async () => {
    serve(false);
    const empty = render(<Card settlementStepLayout />);
    await screen.findByRole("heading", { name: "Comprobantes por línea POA" });
    expect(screen.queryByRole("button", { name: "Asignar POA a seleccionados" })).not.toBeInTheDocument();
    expect(screen.queryByText(/comprobantes seleccionados/)).not.toBeInTheDocument();
    empty.unmount();
    clearQueryCache();

    serve(true);
    render(<Card settlementStepLayout />);
    expect(await screen.findByRole("button", { name: "Asignar POA a seleccionados" })).toBeInTheDocument();
    expect(screen.getByText("0 comprobantes seleccionados")).toBeVisible();
  });
});

describe("rendition step 2: batch POA bar during refreshes", () => {
  it.each(["receipts", "documents"] as const)("stays mounted, disabled and on the same select node while %s refresh", async refreshing => {
    serve(true);
    const view = render(<Card settlementStepLayout />);
    const bar = await screen.findByRole("button", { name: "Asignar POA a seleccionados" });
    await waitFor(() => expect(screen.getByRole("checkbox", { name: /para asignar POA/ })).toBeEnabled());
    const select = screen.getByRole("combobox", { name: "POA para seleccionados" });

    view.rerender(<Card settlementStepLayout refreshing={refreshing} />);
    expect(screen.getByRole("button", { name: "Asignar POA a seleccionados" })).toBe(bar);
    expect(screen.getByRole("combobox", { name: "POA para seleccionados" })).toBe(select);
    expect(bar).toBeDisabled();
    expect(select).toBeDisabled();

    view.rerender(<Card settlementStepLayout />);
    expect(screen.getByRole("button", { name: "Asignar POA a seleccionados" })).toBe(bar);
    expect(screen.getByRole("combobox", { name: "POA para seleccionados" })).toBe(select);
  });
});

describe("regular documents step keeps its order", () => {
  it("rendition card without the step 2 layout keeps lines, pending receipts, return proofs, checklist and uploader order", async () => {
    serve(true);
    render(<Card />);
    await screen.findByRole("heading", { name: "Sin POA asignado" });
    expectInOrder(
      screen.getByRole("heading", { name: "Comprobantes por línea POA" }),
      screen.getByRole("button", { name: "Asignar POA a seleccionados" }),
      screen.getByRole("heading", { name: "Sin POA asignado" }),
      screen.getByRole("heading", { name: "Constancias de devolución general" }),
      screen.getByRole("heading", { name: "Checklist de documentos generales" }),
      screen.getByRole("heading", { name: "Otros documentos" }),
    );
    expect(screen.queryByRole("heading", { name: "Sube tus comprobantes" })).not.toBeInTheDocument();
    expect(screen.queryByText("Cómo funciona")).not.toBeInTheDocument();
  });

  it("rendition card without the step 2 layout keeps the full category list and its default", async () => {
    serve(false);
    const user = userEvent.setup();
    render(<Card />);
    const category = await screen.findByRole("combobox", { name: "Categoría" });
    expect(category).toHaveTextContent("Sustento de solicitud");
    await user.click(category);
    const labels = screen.getAllByRole("option").map((option) => option.textContent);
    expect(labels).toEqual(expect.arrayContaining(["Sustento de solicitud", "PXQ", "Contrato", "Boleta de venta", "Otro documento"]));
  });

  it("an advance request keeps the checklist before the other documents uploader", async () => {
    serve(false);
    const advance = makeEditor({ id: "request-step2", requester_id: "owner", request_type: "ADVANCE", status: "DRAFT", currency: "USD" });
    render(<Card current={advance as typeof request} />);
    const checklist = await screen.findByRole("heading", { name: "Checklist de documentos generales" });
    expectInOrder(checklist, screen.getByRole("heading", { name: "Otros documentos" }));
  });
});

function makeVm(): SettlementPreparationVm {
  const action: SettlementPendingItem = { id: "receipts-action", label: "Asignar POA", message: "Asigna POA", targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, allocationId: null, targetId: "documents" };
  return {
    activeStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS,
    steps: [
      { id: SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE, label: "Revisa el anticipo", state: "completed" },
      { id: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, label: "Registra comprobantes", state: "current" },
      { id: SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT, label: "Genera y envía", state: "pending" },
    ],
    lineTasks: [],
    pendingItems: [],
    readiness: { isReady: false, pendingCount: 1 },
    totals: { allocatedAmount: 500, reportedAmount: 100, differenceAmount: 400, currency: "PEN" },
    locks: { isEditable: true, isReportLocked: false, canUpload: true, canGenerate: false, canSubmit: false },
    extras: { hasBlocker: false },
    cta: { kind: SETTLEMENT_PREPARATION_CTA.CONTINUE, label: "Continuar", targetStep: SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS, disabled: false, reason: null },
    progress: {
      resourcesReady: true,
      tasks: [
        { id: "data", label: "Datos y documentos requeridos", state: "complete", explanation: "Listo." },
        { id: "receipts", label: "Asignar sustento a las líneas POA", state: "pending", explanation: "Falta asignar.", action },
        { id: "report", label: "Generar o actualizar informe", state: "pending", explanation: "Falta generar." },
      ],
    },
  };
}

describe("rendition step 2: flow composition", () => {
  it("opens with the next action from the progress tasks and keeps extras before the footer", async () => {
    const user = userEvent.setup();
    const onGoToTask = vi.fn();
    render(
      <SettlementPreparationFlow
        vm={makeVm()}
        onStepChange={vi.fn()}
        onGoToTask={onGoToTask}
        extrasReference="OP-001"
        reviewAdvance={<div>Contenido anticipo</div>}
        registerReceipts={<div>Contenido comprobantes</div>}
        registerReceiptsFooter={<button type="button">Ir a generar informe</button>}
        generateAndSubmit={<div>Contenido generación</div>}
      />,
    );
    const content = within(screen.getByTestId("settlement-preparation-view-register-receipts"));
    const next = content.getByRole("button", { name: /Siguiente acción/ });
    expect(next).toHaveTextContent("Asignar sustento a las líneas POA");
    expect(next).not.toHaveTextContent("Datos y documentos requeridos");
    expectInOrder(next, content.getByText("Contenido comprobantes"), content.getByRole("button", { name: /Detalle presupuestal/ }), content.getByRole("button", { name: "Ir a generar informe" }));
    await user.click(next);
    expect(onGoToTask).toHaveBeenCalledWith(makeVm().progress!.tasks[1].action);
  });

  it("points the next action to sending to review when every task is complete", () => {
    const vm = makeVm();
    vm.progress!.tasks = vm.progress!.tasks.map(task => ({ ...task, state: "complete" as const }));
    render(<SettlementPreparationFlow vm={vm} onStepChange={vi.fn()} reviewAdvance={<div>A</div>} registerReceipts={<div>B</div>} generateAndSubmit={<div>C</div>} />);
    const next = within(screen.getByTestId("settlement-preparation-view-register-receipts")).getByRole("button", { name: /Siguiente acción/ });
    expect(next).toHaveTextContent("Enviar a revisión");
    expect(next).not.toHaveTextContent("Asignar sustento a las líneas POA");
  });

  it("places the progress aside after the step content so it does not push step 2 down", () => {
    render(<SettlementPreparationFlow vm={makeVm()} onStepChange={vi.fn()} reviewAdvance={<div>A</div>} registerReceipts={<div>B</div>} generateAndSubmit={<div>C</div>} />);
    expectInOrder(screen.getByTestId("settlement-preparation-content"), screen.getByTestId("settlement-pending-panel"));
    expect(screen.getByTestId("settlement-pending-panel")).toHaveClass("@min-[60rem]:sticky", "@min-[60rem]:col-start-2", "@min-[60rem]:row-start-1");
  });
});

describe("Tu avance panel", () => {
  const progress = makeVm().progress!;
  const totals = { allocatedAmount: 200, reportedAmount: 190, differenceAmount: 10, currency: "PEN" };

  it("lists Preparación, Avance por POA and Montos, in that order", () => {
    render(<SettlementPendingPanel items={[]} totals={totals} progress={progress} lineTasks={[]} />);
    const panel = within(screen.getByTestId("settlement-pending-panel"));
    expect(panel.getAllByRole("heading", { level: 3 }).map(item => item.textContent)).toEqual(["Preparación", "Avance por POA", "Montos"]);
  });

  it("opens Preparación and Avance por POA and starts Montos collapsed", async () => {
    render(<SettlementPendingPanel items={[]} totals={totals} progress={progress} lineTasks={[]} />);
    const preparation = screen.getByRole("button", { name: "Preparación" });
    const lines = screen.getByRole("button", { name: "Avance por POA" });
    const amounts = screen.getByRole("button", { name: "Montos" });
    expect(preparation).toHaveAttribute("aria-expanded", "true");
    expect(lines).toHaveAttribute("aria-expanded", "true");
    expect(amounts).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText(/Informe actual: .*190\.00/)).toBeVisible();
    await userEvent.setup().click(amounts);
    expect(amounts).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Incluido en informe")).toBeVisible();
  });
});

describe("rendition step 2: a refund proof picked as an expense receipt", () => {
  const pdf = (name: string) => new File(["x"], name, { type: "application/pdf" });

  it("warns that a file named like a refund proof belongs in the refund proofs section", async () => {
    serve(false);
    render(<Card settlementStepLayout />);
    const heading = await screen.findByRole("heading", { name: "Sube tus comprobantes" });
    const uploader = heading.parentElement!.parentElement!;
    fireEvent.change(within(uploader).getByLabelText("Archivo"), { target: { files: [pdf("constancia-devolucion-g.pdf"), pdf("boleta-001.pdf")] } });
    const warning = await within(uploader).findByRole("alert");
    expect(warning).toHaveTextContent("«constancia-devolucion-g.pdf» parece una constancia de devolución. Si lo es, retírala de la cola y adjúntala en «Constancias de devolución» de este paso: aquí solo van comprobantes de gasto.");
    expect(warning).not.toHaveTextContent("boleta-001.pdf");
  });

  it("drops the warning once the refund-proof lookalike leaves the queue", async () => {
    serve(false);
    render(<Card settlementStepLayout />);
    const heading = await screen.findByRole("heading", { name: "Sube tus comprobantes" });
    const uploader = heading.parentElement!.parentElement!;
    fireEvent.change(within(uploader).getByLabelText("Archivo"), { target: { files: [pdf("constancia-devolucion-g.pdf"), pdf("boleta-001.pdf")] } });
    expect(await within(uploader).findByText(/parece una constancia de devolución/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Retirar constancia-devolucion-g.pdf" }));
    await waitFor(() => expect(within(uploader).queryByText(/parece una constancia de devolución/)).not.toBeInTheDocument());
  });

  it("does not warn for ordinary expense receipts", async () => {
    serve(false);
    render(<Card settlementStepLayout />);
    const heading = await screen.findByRole("heading", { name: "Sube tus comprobantes" });
    const uploader = heading.parentElement!.parentElement!;
    fireEvent.change(within(uploader).getByLabelText("Archivo"), { target: { files: [pdf("boleta-001.pdf"), pdf("factura-f001.pdf")] } });
    expect(within(uploader).queryByText(/parece una constancia de devolución/)).not.toBeInTheDocument();
  });
});
