import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RequestListTable } from "@/components/requests/request-list-table";
import { ROLE_CODE } from "@/lib/constants";
import { REQUEST_STATUS_SURFACE } from "@/lib/request-status-vocabulary";
import {
  GIOF_BULK_ASSIGNMENT_MODE,
  GIOF_WORK_ASSIGNMENT_STATE,
  GIOF_WORK_LEASE_STATE,
  GIOF_WORK_POOL,
} from "@/types/giof-work";
import { REQUEST_CURRENCY, REQUEST_DOCUMENT_CATEGORY, REQUEST_DOCUMENT_STORAGE_PROVIDER, REQUEST_DOCUMENT_UPLOAD_STATUS, REQUEST_STATUS, REQUEST_TYPE, type PaymentRequest, type RequestAllocation, type RequestDocument } from "@/types/requests";

function makeRequest(overrides: Partial<PaymentRequest> = {}): PaymentRequest {
  return {
    id: "req-1",
    request_code: "SOL-1",
    sequential_number: null,
    request_type: REQUEST_TYPE.ADVANCE,
    status: REQUEST_STATUS.DRAFT,
    fiscal_year: 2026,
    requested_amount: 100,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Solicitud de prueba",
    requester_id: "user-1",
    budget_planning_line_id: null,
    budget_month: 1,
    organizational_unit_id: null,
    scheduled_rendition_at: null,
    related_request_id: null,
    supplier_ruc: null,
    supplier_name: null,
    document_type: null,
    has_associated_contract: false,
    beneficiary_name: null,
    beneficiary_document_type: null,
    beneficiary_document_number: null,
    bank_code: null,
    bank_name: null,
    account_type: null,
    bank_account: null,
    bank_cci: null,
    submitted_at: null,
    observed_at: null,
    approved_at: null,
    rejected_at: null,
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    created_at: "2026-05-01T10:00:00.000Z",
    updated_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeDocument(overrides: Partial<RequestDocument> = {}): RequestDocument {
  return {
    id: "doc-1",
    payment_request_id: "req-1",
    document_category: REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT,
    safe_filename: "rendicion.xlsx",
    original_filename: "rendicion.xlsx",
    mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size_bytes: 1234,
    storage_provider: REQUEST_DOCUMENT_STORAGE_PROVIDER.LOCAL,
    upload_status: REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT,
    created_at: "2026-05-01T10:00:00.000Z",
    ...overrides,
  };
}

function makeAllocation(overrides: Partial<RequestAllocation> = {}): RequestAllocation {
  return {
    id: "allocation-1",
    payment_request_id: "req-1",
    budget_planning_line_id: "line-1",
    amount: 60,
    currency: REQUEST_CURRENCY.PEN,
    budget_month: 1,
    fiscal_year: 2026,
    org_unit_id: "org-1",
    sort_order: 1,
    budgetPlanningLine: null,
    planning_line: {
      id: "line-1",
      line_code: "POA-001",
      resource_description: "Materiales educativos para talleres regionales",
      total_cost: 100,
      status: "APPROVED",
      fiscal_year: { id: "fy-2026", year: 2026 },
      org_unit: { id: "org-1", name: "Unidad 1" },
      category: null,
      program: null,
      action: null,
      monthly_summary: [],
      funding_sources: [],
    },
    org_unit: { id: "org-1", name: "Unidad 1" },
    financiers: [],
    funding_sources: [],
    payment_execution: null,
    ...overrides,
  };
}

describe("RequestListTable layout", () => {
  it("bounds the GIOF review inbox height, fixes the header and pins Acciones to the right", () => {
    render(
      <RequestListTable
        requests={[
          makeRequest({ status: REQUEST_STATUS.SUBMITTED }),
          makeRequest({ id: "req-2", request_code: "SOL-2", status: REQUEST_STATUS.SUBMITTED }),
        ]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
        currentUserId="user-9"
        operationalContext
        showAssignment
      />,
    );
    const container = screen.getByRole("table").parentElement!;
    expect(container).toHaveClass("max-h-[calc(100dvh-16rem)]", "overflow-auto");
    expect(container.parentElement).not.toHaveClass("overflow-x-auto");
    for (const header of screen.getAllByRole("columnheader")) {
      expect(header).toHaveClass("sticky", "top-0", "bg-background");
    }
    expect(screen.getByRole("columnheader", { name: "Acciones" })).toHaveClass("sticky", "right-0", "border-l");
    for (const row of screen.getAllByTestId("request-list-row")) {
      expect(within(row).getAllByRole("cell").at(-1)).toHaveClass("sticky", "right-0", "border-l", "bg-background");
    }
  });

  it("keeps the requester list in the page flow", () => {
    render(<RequestListTable requests={[makeRequest()]} isLoading={false} roleCode={ROLE_CODE.SOLICITANTE_EPE} currentUserId="user-1" />);
    const container = screen.getByRole("table").parentElement!;
    expect(container.className).toBe("relative w-full overflow-auto");
    expect(screen.getByRole("columnheader", { name: "Acciones" })).not.toHaveClass("sticky");
  });
});

describe("RequestListTable", () => {
  it("no convierte giof_work personal en Procesar ni controles de asignación", async () => {
    const user = userEvent.setup();
    render(<RequestListTable requests={[makeRequest({ status: REQUEST_STATUS.SUBMITTED, giof_work: { pool: GIOF_WORK_POOL.REQUEST, assignmentVersion: "1", assigneeId: "user-1", canEdit: true, canAcquire: true, canAssign: true, readOnly: false } })]} isLoading={false} roleCode={ROLE_CODE.GIOF_GESTOR} currentUserId="user-1" showAssignment isGiofManager refetchPoolQueue={vi.fn()} />);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Liberar trabajo" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Más acciones de solicitud" }));
    expect(screen.queryAllByRole("menuitem", { name: /Gestionar|Procesar/ })).toHaveLength(0);
  });

  it.each([ROLE_CODE.GIOF_MANAGER, ROLE_CODE.GIOF_GESTOR])("preserva edición propia personal para %s", async (roleCode) => {
    const user = userEvent.setup();
    render(<RequestListTable requests={[makeRequest()]} isLoading={false} roleCode={roleCode} currentUserId="user-1" />);
    await user.click(screen.getByRole("button", { name: "Más acciones de solicitud" }));
    expect(screen.getByRole("menuitem", { name: "Continuar edición" })).toHaveAttribute("href", "/requests/req-1/edit");
    expect(screen.queryByRole("menuitem", { name: "Gestionar documentos extra" })).not.toBeInTheDocument();
  });

  it.each([ROLE_CODE.ADMIN_SISTEMA, ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.SOLICITANTE_EPE])("no concede EXTRA operativo a %s", async (roleCode) => {
    const user = userEvent.setup();
    render(<RequestListTable requests={[makeRequest({ status: REQUEST_STATUS.PAID })]} isLoading={false} roleCode={roleCode} operationalContext />);
    await user.click(screen.getByRole("button", { name: "Más acciones de solicitud" }));
    expect(screen.queryByRole("menuitem", { name: "Gestionar documentos extra" })).not.toBeInTheDocument();
  });

  it.each([REQUEST_TYPE.SUPPLIER_PAYMENT, REQUEST_TYPE.ADVANCE, REQUEST_TYPE.ADVANCE_SETTLEMENT])("preserva EXTRA operativo sin limitar el tipo %s", async (request_type) => {
    const user = userEvent.setup();
    render(<RequestListTable requests={[makeRequest({ request_type, status: REQUEST_STATUS.CLOSED })]} isLoading={false} roleCode={ROLE_CODE.GIOF_GESTOR} operationalContext />);
    await user.click(screen.getByRole("button", { name: "Más acciones de solicitud" }));
    expect(screen.getByRole("menuitem", { name: "Gestionar documentos extra" })).toHaveAttribute("href", "/requests/req-1?context=operational&manageExtra=1#documents");
  });

  it.each([ROLE_CODE.GIOF_MANAGER, ROLE_CODE.GIOF_GESTOR])(
    "cierra la gestión por defecto en la lista personal para %s",
    async (roleCode) => {
      const user = userEvent.setup();
      render(<RequestListTable requests={[makeRequest({ status: REQUEST_STATUS.SUBMITTED })]} isLoading={false} roleCode={roleCode} currentUserId="user-1" />);
      await user.click(screen.getByRole("button", { name: "Más acciones de solicitud" }));
      expect(screen.queryAllByRole("menuitem", { name: /Gestionar|Procesar/ })).toHaveLength(0);
      expect(screen.getByRole("menuitem", { name: "Ver detalle" })).toHaveAttribute("href", "/requests/req-1?context=personal");
    },
  );
  it("permite al Gestor seleccionar REQUEST dirigidos y deja conflictos al backend", async () => {
    const user = userEvent.setup();
    const onToggleAssignment = vi.fn();
    const eligibleWork = {
      pool: GIOF_WORK_POOL.REQUEST,
      assignmentState: GIOF_WORK_ASSIGNMENT_STATE.UNASSIGNED,
      assignmentVersion: "4",
      leaseState: GIOF_WORK_LEASE_STATE.NONE,
      canAssign: true,
      canAcquire: false,
      canEdit: false,
      readOnly: true,
    } as const;
    render(
      <RequestListTable
        requests={[
          makeRequest({ id: "eligible", request_code: "SOL-ELIGIBLE", status: REQUEST_STATUS.SUBMITTED, giof_work: eligibleWork }),
          makeRequest({ id: "own", request_code: "SOL-OWN", status: REQUEST_STATUS.SUBMITTED, giof_work: { ...eligibleWork, assignmentState: GIOF_WORK_ASSIGNMENT_STATE.SELF } }),
          makeRequest({ id: "leased", request_code: "SOL-LEASED", status: REQUEST_STATUS.SUBMITTED, giof_work: { ...eligibleWork, assignmentState: GIOF_WORK_ASSIGNMENT_STATE.OTHER, leaseState: GIOF_WORK_LEASE_STATE.ACTIVE_OTHER } }),
          makeRequest({ id: "draft", request_code: "SOL-DRAFT", status: REQUEST_STATUS.DRAFT, giof_work: { ...eligibleWork, canAssign: false } }),
        ]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
        bulkAssignmentMode={GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET}
        operationalContext
        onToggleAssignment={onToggleAssignment}
        onToggleAllAssignments={vi.fn()}
      />,
    );

    const eligible = screen.getByRole("checkbox", {
      name: "Seleccionar SOL-ELIGIBLE para asignar",
    });
    await user.click(eligible);
    expect(onToggleAssignment).toHaveBeenCalledWith("eligible", true);
    expect(screen.getByRole("checkbox", { name: /SOL-OWN.*asignar/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /SOL-LEASED.*asignar/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /SOL-DRAFT.*no asignable/i })).toBeDisabled();
  });

  it("shows persisted projection phase and reconciliation state in the request row", () => {
    render(
      <RequestListTable
        requests={[
          makeRequest({
            payment: {
              id: "payment-1",
              payment_request_id: "req-1",
              paid_at: "2026-08-25T10:00:00.000Z",
              operation_reference: null,
              amount_paid: 100,
              bank_commission: null,
              notes: null,
              drive_projection_status: "FAILED",
              drive_projection_phase: "MOVED_UNVERIFIED",
              drive_projection_error_code: "MOVE_RECONCILIATION_REQUIRED",
              drive_projection_error_message: "Parent evidence contradicted",
              drive_projection_reconciliation_required: true,
              drive_projection_frozen: true,
              proof_document_id: null,
              registered_by_id: "user-1",
              created_at: "2026-08-25T10:00:00.000Z",
              updated_at: "2026-08-25T10:00:00.000Z",
            },
          }),
        ]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
      />,
    );

    expect(screen.getByText("Drive: requiere atención")).toBeInTheDocument();
    expect(screen.getByText(/Fase: MOVED_UNVERIFIED/)).toBeInTheDocument();
    expect(screen.getByText(/reconciliación/i)).toBeInTheDocument();
  });

  it("permite seleccionar SUBMITTED y bloquea filas terminales para asignación", () => {
    const active = makeRequest({
      id: "active",
      request_code: "SOL-ACTIVE",
      status: REQUEST_STATUS.SUBMITTED,
      giof_work: { pool: "REQUEST", assigneeId: null, assigneeName: null, assignmentVersion: "0", lease: null, canAssign: true, canAcquire: false, canEdit: false, readOnly: true },
    });
    const closed = makeRequest({
      id: "closed",
      request_code: "SOL-CLOSED",
      status: REQUEST_STATUS.CLOSED,
      giof_work: { pool: "REQUEST", assigneeId: null, assigneeName: null, assignmentVersion: "0", lease: null, canAssign: false, canAcquire: false, canEdit: false, readOnly: true },
    });

    render(<RequestListTable requests={[active, closed]} isLoading={false} roleCode={ROLE_CODE.GIOF_MANAGER} operationalContext isGiofManager onToggleAssignment={() => undefined} onToggleAllAssignments={() => undefined} statusSurface={REQUEST_STATUS_SURFACE.REVIEW} />);

    expect(screen.getByRole("checkbox", { name: "Seleccionar SOL-ACTIVE para asignar" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "SOL-CLOSED: no asignable en su estado actual" })).toBeDisabled();
    expect(screen.getByText("Por revisar")).toBeInTheDocument();
    expect(screen.getByText("Cerrada")).toBeInTheDocument();
  });

  it("muestra acciones de fila solo dentro del menú de tres puntos", async () => {
    const user = userEvent.setup();

    render(<RequestListTable requests={[makeRequest()]} isLoading={false} roleCode={ROLE_CODE.SOLICITANTE_EPE} currentUserId="user-1" />);

    expect(screen.getByRole("columnheader", { name: "Acciones" })).toBeInTheDocument();
    expect(screen.getByTitle("Más acciones de solicitud")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sin documentos" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "Continuar edición" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Ver" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Más acciones de solicitud" }));

    expect(await screen.findByRole("menuitem", { name: "Continuar edición" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Ver" })).not.toBeInTheDocument();
  });

  it("mantiene la acción de gestión accesible desde el menú para GIOF", async () => {
    const user = userEvent.setup();

    render(
      <RequestListTable
        requests={[makeRequest({ status: REQUEST_STATUS.SUBMITTED, submitted_at: "2026-05-01T10:00:00.000Z" })]}
        operationalContext
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
      />,
    );

    expect(screen.queryByRole("link", { name: "Gestionar" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Más acciones de solicitud" }));

    expect(await screen.findByRole("menuitem", { name: "Gestionar" })).toBeInTheDocument();
  });

  it("mantiene Procesar junto a Liberar para REQUEST SUBMITTED asignada al Gestor", async () => {
    const user = userEvent.setup();
    render(
      <RequestListTable
        requests={[
          makeRequest({
            status: REQUEST_STATUS.SUBMITTED,
            giof_work: {
              pool: GIOF_WORK_POOL.REQUEST,
              assignmentState: GIOF_WORK_ASSIGNMENT_STATE.SELF,
              assignmentVersion: "7",
              leaseState: GIOF_WORK_LEASE_STATE.NONE,
              canAssign: true,
              canAcquire: true,
              canEdit: false,
              readOnly: true,
            },
          }),
        ]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
        currentUserId="giof-1"
        operationalContext
        showAssignment
        refetchPoolQueue={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Liberar trabajo" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Más acciones de solicitud" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Procesar" }),
    ).toHaveAttribute("href", "/requests/req-1?mode=process&context=operational");
  });

  it.each([ROLE_CODE.GIOF_MANAGER, ROLE_CODE.GIOF_GESTOR])(
    "ofrece EXTRA desde el menú PAID sin Procesar para %s",
    async (role) => {
      const user = userEvent.setup();
      render(
        <RequestListTable
          requests={[makeRequest({ status: REQUEST_STATUS.PAID })]}
          isLoading={false}
          roleCode={role}
          currentUserId="operator"
          operationalContext
        />,
      );
      await user.click(
        screen.getByRole("button", { name: "Más acciones de solicitud" }),
      );
      expect(
        screen.getByRole("menuitem", { name: "Gestionar documentos extra" }),
      ).toHaveAttribute("href", "/requests/req-1?context=operational&manageExtra=1#documents");
    },
  );

  it("no muestra estado ni acciones de ownership/proceso para REQUEST DRAFT", async () => {
    const user = userEvent.setup();
    render(
      <RequestListTable
        requests={[
          makeRequest({
            status: REQUEST_STATUS.DRAFT,
            giof_work: {
              pool: GIOF_WORK_POOL.REQUEST,
              assignmentState: GIOF_WORK_ASSIGNMENT_STATE.OTHER,
              assignmentVersion: "4",
              leaseState: GIOF_WORK_LEASE_STATE.NONE,
              canAssign: false,
              canAcquire: false,
              canEdit: false,
              readOnly: true,
            },
          }),
        ]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_MANAGER}
        currentUserId="manager-1"
        operationalContext
        showAssignment
        isGiofManager
        refetchPoolQueue={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(screen.queryByTestId("giof-work-status")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Tomar para mí" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Forzar reasignación" }),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Más acciones de solicitud" }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "Procesar" }),
    ).not.toBeInTheDocument();
  });

  it("marca REXAN con sustentos completos en la bandeja de revisión", () => {
    render(
      <RequestListTable
        requests={[makeRequest({
          request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
          status: REQUEST_STATUS.SUBMITTED,
          updated_at: "2026-05-02T10:00:00.000Z",
          documents: [
            makeDocument(),
            makeDocument({ id: "doc-2", document_category: REQUEST_DOCUMENT_CATEGORY.RECEIPT, original_filename: "comprobante.pdf", safe_filename: "comprobante.pdf", mime_type: "application/pdf" }),
          ],
        })]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
      />,
    );

    expect(screen.getByText("Sustentos completos")).toBeInTheDocument();
    expect(screen.getByText("Modificación")).toBeInTheDocument();
  });

  it("muestra Registrado por y A nombre de sin mezclar sujetos", () => {
    render(
      <RequestListTable
        requests={[makeRequest({
          created_by_display_name: "Steve Registrante",
          registered_party_name: "María Responsable",
          registered_party_document_type: "DNI",
          registered_party_document_number: "12345678",
        })]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
        showResponsible
      />,
    );

    expect(screen.getByRole("columnheader", { name: "Registrado por" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "A nombre de" })).toBeInTheDocument();
    expect(screen.getByText("Steve Registrante")).toBeInTheDocument();
    expect(screen.getByText("María Responsable")).toBeInTheDocument();
    expect(screen.getByText("DNI 12345678")).toBeInTheDocument();
  });

  it("no usa el registrante como fallback de A nombre de", () => {
    render(
      <RequestListTable
        requests={[makeRequest({ created_by_display_name: "Ana Registrante" })]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
      />,
    );

    expect(screen.getByText("Ana Registrante")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("muestra un acceso directo interno a documentos cuando la solicitud tiene documentos", () => {
    render(
      <RequestListTable
        requests={[makeRequest({ documents_count: 2 })]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
      />,
    );

    const documentsLink = screen.getByRole("link", { name: "Ver documentos" });

    expect(documentsLink).toHaveAttribute("href", "/requests/req-1?context=personal#documents");
    expect(screen.queryByRole("button", { name: "Sin documentos" })).not.toBeInTheDocument();
  });

  it("mantiene separado el acceso interno a documentos y la carpeta Drive segura", () => {
    render(
      <RequestListTable
        requests={[makeRequest({
          documents_count: 1,
          drive_folder_url: "https://drive.google.com/drive/folders/abc",
        })]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
      />,
    );

    expect(screen.getByRole("link", { name: "Ver documentos" })).toHaveAttribute("href", "/requests/req-1?context=personal#documents");
    expect(screen.getByRole("link", { name: "Abrir carpeta Drive" })).toHaveAttribute("href", "https://drive.google.com/drive/folders/abc");
  });

  it("oculta la carpeta Drive cuando la URL no es segura", () => {
    render(
      <RequestListTable
        requests={[makeRequest({
          documents_count: 1,
          drive_folder_url: "javascript:alert(1)",
        })]}
        isLoading={false}
        roleCode={ROLE_CODE.GIOF_GESTOR}
      />,
    );

    expect(screen.getByRole("link", { name: "Ver documentos" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Abrir carpeta Drive" })).not.toBeInTheDocument();
  });

  it("muestra línea POA y concepto en varias líneas para facilitar el seguimiento", () => {
    render(
      <RequestListTable
        requests={[makeRequest({
          concept: "Compra de materiales para el seguimiento de actividades territoriales",
          allocations: [makeAllocation()],
          allocation_count: 1,
        })]}
        isLoading={false}
        roleCode={ROLE_CODE.SOLICITANTE_EPE}
        currentUserId="user-1"
      />,
    );

    expect(screen.getByText(/POA-001/)).toBeInTheDocument();
    expect(screen.getByText(/Materiales educativos para talleres regionales/)).toBeInTheDocument();
    expect(screen.getByText(/Concepto: Compra de materiales/)).toBeInTheDocument();
  });

  it("muestra línea POA y concepto completos al hacer hover o foco", async () => {
    const user = userEvent.setup();
    const longConcept = "Compra de materiales para el seguimiento de actividades territoriales con descripción completa visible en tooltip";

    render(
      <RequestListTable
        requests={[makeRequest({
          concept: longConcept,
          allocations: [makeAllocation()],
          allocation_count: 1,
        })]}
        isLoading={false}
        roleCode={ROLE_CODE.SOLICITANTE_EPE}
        currentUserId="user-1"
      />,
    );

    const trigger = screen.getByTestId("request-poa-tooltip-trigger");
    expect(trigger).toHaveAttribute("tabindex", "0");
    expect(trigger).toHaveAccessibleName(/Ver línea POA y concepto completos/i);

    await user.hover(trigger);

    const tooltip = await screen.findByRole("tooltip");
    expect(within(tooltip).getByText("Líneas POA completas")).toBeInTheDocument();
    expect(within(tooltip).getByText(/POA-001/)).toBeInTheDocument();
    expect(within(tooltip).getByText(/Materiales educativos para talleres regionales/)).toBeInTheDocument();
    expect(within(tooltip).getByText(/60/)).toBeInTheDocument();
    expect(within(tooltip).getByText("Concepto completo")).toBeInTheDocument();
    expect(within(tooltip).getByText(longConcept)).toBeInTheDocument();
  });

  it("resume múltiples líneas POA y deja el detalle accesible", async () => {
    const user = userEvent.setup();
    const secondAllocation = makeAllocation({
      id: "allocation-2",
      budget_planning_line_id: "line-2",
      amount: 40,
      sort_order: 2,
      planning_line: {
        ...makeAllocation().planning_line!,
        id: "line-2",
        line_code: "POA-002",
        resource_description: "Servicios logísticos para capacitación",
      },
    });

    render(
      <RequestListTable
        requests={[makeRequest({ allocations: [makeAllocation(), secondAllocation], allocation_count: 2 })]}
        isLoading={false}
        roleCode={ROLE_CODE.SOLICITANTE_EPE}
        currentUserId="user-1"
      />,
    );

    const summary = screen.getByText(/2 líneas POA/);
    expect(summary).toBeInTheDocument();
    await user.click(summary);

    expect(screen.getByText(/POA-002/)).toBeInTheDocument();
    expect(screen.getByText(/Servicios logísticos para capacitación/)).toBeInTheDocument();
  });

  it("incluye todas las líneas POA y montos en el tooltip accesible por foco", async () => {
    const user = userEvent.setup();
    const secondAllocation = makeAllocation({
      id: "allocation-2",
      budget_planning_line_id: "line-2",
      amount: 40,
      sort_order: 2,
      planning_line: {
        ...makeAllocation().planning_line!,
        id: "line-2",
        line_code: "POA-002",
        resource_description: "Servicios logísticos para capacitación",
      },
    });

    render(
      <RequestListTable
        requests={[makeRequest({
          concept: "Ejecución logística completa",
          allocations: [makeAllocation(), secondAllocation],
          allocation_count: 2,
        })]}
        isLoading={false}
        roleCode={ROLE_CODE.SOLICITANTE_EPE}
        currentUserId="user-1"
      />,
    );

    const trigger = screen.getByTestId("request-poa-tooltip-trigger");
    await user.tab();

    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAccessibleName(/Ver líneas POA y concepto completos/i);

    const tooltip = await screen.findByRole("tooltip");
    expect(within(tooltip).getByText(/POA-001/)).toBeInTheDocument();
    expect(within(tooltip).getByText(/Materiales educativos para talleres regionales/)).toBeInTheDocument();
    expect(within(tooltip).getByText(/POA-002/)).toBeInTheDocument();
    expect(within(tooltip).getByText(/Servicios logísticos para capacitación/)).toBeInTheDocument();
    expect(within(tooltip).getByText(/60/)).toBeInTheDocument();
    expect(within(tooltip).getByText(/40/)).toBeInTheDocument();
    expect(within(tooltip).getByText("Ejecución logística completa")).toBeInTheDocument();
  });
});
