import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RenditionsTable } from "@/components/renditions/renditions-table";
import { ROLE_CODE } from "@/lib/constants";
import {
  GIOF_BULK_ASSIGNMENT_MODE,
  GIOF_WORK_ASSIGNMENT_STATE,
  GIOF_WORK_LEASE_STATE,
} from "@/types/giof-work";
import { RENDITION_DEADLINE_STATE, RENDITION_STATUS, REQUEST_STATUS, type RenditionInboxRow } from "@/types/requests";

const ownership = vi.hoisted(() => ({ release: vi.fn().mockResolvedValue({ changed: true }), clearError: vi.fn() }));
vi.mock("@/hooks/use-giof-work", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/hooks/use-giof-work")>(),
  useGiofAssignees: () => ({ data: [], isLoading: false, error: null }),
  useGiofOwnershipCommands: () => ({ ...ownership, isSubmitting: false, error: null }),
}));

function makeRendition(overrides: Partial<RenditionInboxRow> = {}): RenditionInboxRow {
  return {
    advance_id: "advance-1",
    request_code: "SOL-2026-001",
    requester: "Ana Pérez",
    registered_by: "Ana Pérez",
    registered_party_name: "Proveedor SAC",
    registered_party_document_type: "RUC",
    registered_party_document_number: "20123456789",
    org_unit: "Operaciones",
    concept: "Anticipo de viaje",
    requested_amount: 500,
    amount_paid: 500,
    paid_at: "2026-05-01T00:00:00.000Z",
    scheduled_rendition_at: "2026-05-10",
    deadline_date: "2026-05-10",
    deadline_state: RENDITION_DEADLINE_STATE.OVERDUE,
    calendar_days_to_deadline: -5,
    rendition_status: RENDITION_STATUS.OVERDUE,
    days_overdue: 5,
    days_until_due: null,
    days_remaining: -5,
    settlement_request_id: "settlement-1",
    settlement_status: REQUEST_STATUS.SUBMITTED,
    settlement_updated_at: "2026-05-02T00:00:00.000Z",
    settlement_submitted_at: "2026-05-02T00:00:00.000Z",
    settlement_document_count: 2,
    settlement_documents_complete: true,
    payment_proof_document_id: "doc-1",
    last_activity_at: "2026-05-02T00:00:00.000Z",
    ...overrides,
  };
}

describe("RenditionsTable", () => {
  it("mantiene acciones separadas y uniformes, lectura y liberación del settlement asignado", async () => {
    const user = userEvent.setup();
    const work = { requestId: "settlement-1", pool: "REXAN" as const, assigneeId: "actor", assignmentState: GIOF_WORK_ASSIGNMENT_STATE.SELF, assignmentVersion: "7", canAssign: true, canAcquire: false, canEdit: false, readOnly: true };
    const { container } = render(<RenditionsTable
      renditions={[
        makeRendition({ giof_work: work }),
        makeRendition({ advance_id: "unassigned", settlement_request_id: "settlement-2", giof_work: { ...work, requestId: "settlement-2", assigneeId: null, assignmentState: GIOF_WORK_ASSIGNMENT_STATE.UNASSIGNED } }),
        makeRendition({ advance_id: "observed", settlement_status: REQUEST_STATUS.OBSERVED }),
        makeRendition({ advance_id: "completed", settlement_status: REQUEST_STATUS.CLOSED, rendition_status: RENDITION_STATUS.SETTLED }),
      ]}
      isLoading={false} currentUserId="actor" roleCode={ROLE_CODE.GIOF_GESTOR} refetchPoolQueue={vi.fn()}
    />);
    expect(screen.getByRole("columnheader", { name: "Acciones" })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\bREXAN\b/);
    for (const row of screen.getAllByTestId("rendition-row")) {
      const link = within(row).getByRole("link", { name: "Ver" });
      expect(link).toHaveClass("w-full", "min-h-9", "whitespace-normal");
      expect(link.parentElement).toHaveClass("flex-col", "gap-2", "min-w-40", "w-full", "[&_button]:w-full", "[&_button]:min-h-9");
      expect(link).toHaveAttribute("href", expect.stringContaining("?context=operational"));
      expect(within(row).queryByRole("button", { name: "Procesar" })).not.toBeInTheDocument();
    }
    await user.click(screen.getByRole("button", { name: "Liberar trabajo" }));
    await user.click(screen.getByRole("button", { name: "Confirmar liberación" }));
    await waitFor(() => expect(ownership.release).toHaveBeenCalledExactlyOnceWith({ requestId: "settlement-1", pool: "REXAN", expectedAssignmentVersion: 7 }));
  });

  it("permite al Gestor seleccionar solo REXAN elegibles", async () => {
    const user = userEvent.setup();
    const onToggleAssignment = vi.fn();
    const work = {
      requestId: "settlement-eligible",
      pool: "REXAN" as const,
      assignmentState: GIOF_WORK_ASSIGNMENT_STATE.UNASSIGNED,
      assignmentVersion: "2",
      leaseState: GIOF_WORK_LEASE_STATE.NONE,
      canAssign: true,
      canAcquire: false,
      canEdit: false,
      readOnly: true,
    };
    render(
      <RenditionsTable
        renditions={[
          makeRendition({ advance_id: "eligible", request_code: "REXAN-ELIGIBLE", giof_work: work }),
          makeRendition({ advance_id: "own", request_code: "REXAN-OWN", giof_work: { ...work, requestId: "settlement-own", assignmentState: GIOF_WORK_ASSIGNMENT_STATE.SELF } }),
          makeRendition({ advance_id: "leased", request_code: "REXAN-LEASED", giof_work: { ...work, requestId: "settlement-leased", assignmentState: GIOF_WORK_ASSIGNMENT_STATE.OTHER, leaseState: GIOF_WORK_LEASE_STATE.ACTIVE_OTHER } }),
        ]}
        isLoading={false}
        bulkAssignmentMode={GIOF_BULK_ASSIGNMENT_MODE.MANAGER_TARGET}
        onToggleAssignment={onToggleAssignment}
        onToggleAllAssignments={vi.fn()}
      />,
    );

    await user.click(
      screen.getByRole("checkbox", {
        name: "Seleccionar REXAN-ELIGIBLE para asignar",
      }),
    );
    expect(onToggleAssignment).toHaveBeenCalledWith("settlement-eligible", true);
    expect(screen.getByRole("checkbox", { name: /REXAN-OWN.*asignar/i })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /REXAN-LEASED.*asignar/i })).toBeInTheDocument();
  });

  it("asigna usando el settlement vinculado en estados activos y deshabilita una rendida", async () => {
    const user = userEvent.setup();
    const onToggleAssignment = vi.fn();
    const work = { requestId: "settlement-active", pool: "REXAN" as const, assigneeId: null, assigneeName: null, assignmentVersion: "0", lease: null, canAcquire: false, canEdit: false, readOnly: true };
    render(<RenditionsTable
      renditions={[
        makeRendition({ advance_id: "active", request_code: "REXAN-ACTIVE", settlement_request_id: "settlement-active", giof_work: { ...work, canAssign: true } }),
        makeRendition({ advance_id: "observed", request_code: "REXAN-OBSERVED", settlement_request_id: "settlement-observed", settlement_status: REQUEST_STATUS.OBSERVED, rendition_status: RENDITION_STATUS.OBSERVED, giof_work: { ...work, requestId: "settlement-observed", assignmentVersion: "3", canAssign: true } }),
        makeRendition({ advance_id: "settled", request_code: "REXAN-SETTLED", settlement_request_id: "settlement-closed", settlement_status: REQUEST_STATUS.CLOSED, rendition_status: RENDITION_STATUS.SETTLED, giof_work: { ...work, requestId: "settlement-closed", canAssign: false } }),
      ]}
      isLoading={false}
      isGiofManager
      onToggleAssignment={onToggleAssignment}
      onToggleAllAssignments={() => undefined}
    />);

    expect(screen.getByRole("checkbox", { name: "Seleccionar REXAN-ACTIVE para asignar" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Seleccionar esta página" })).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Seleccionar REXAN-OBSERVED para asignar" }));
    expect(onToggleAssignment).toHaveBeenCalledWith("settlement-observed", true);
    expect(screen.getByRole("checkbox", { name: "REXAN-SETTLED: rendición finalizada" })).toBeDisabled();
    // A click next to the small box selects the row too.
    screen.getByRole("checkbox", { name: "Seleccionar REXAN-OBSERVED para asignar" }).parentElement!.click();
    expect(onToggleAssignment).toHaveBeenCalledTimes(2);
  });

  it.each([
    REQUEST_STATUS.DRAFT,
    REQUEST_STATUS.SUBMITTED,
    REQUEST_STATUS.IN_VALIDATION,
    REQUEST_STATUS.OBSERVED,
  ])("habilita REXAN vinculado en lifecycle activo %s", (status) => {
    const work = { requestId: `settlement-${status}`, pool: "REXAN" as const, assignmentVersion: "1", canAssign: true, canAcquire: false, canEdit: false, readOnly: true };
    render(<RenditionsTable renditions={[makeRendition({ request_code: `REXAN-${status}`, settlement_request_id: work.requestId, settlement_status: status, giof_work: work })]} isLoading={false} isGiofManager />);
    expect(screen.getByRole("checkbox", { name: `Seleccionar REXAN-${status} para asignar` })).toBeEnabled();
  });

  it.each([
    REQUEST_STATUS.REJECTED,
    REQUEST_STATUS.APPROVED,
    REQUEST_STATUS.PAID,
    REQUEST_STATUS.CLOSED,
  ])("deshabilita REXAN final o rechazado %s", (status) => {
    const work = { requestId: `settlement-${status}`, pool: "REXAN" as const, assignmentVersion: "1", canAssign: false, canAcquire: false, canEdit: false, readOnly: true };
    render(<RenditionsTable renditions={[makeRendition({ request_code: `REXAN-${status}`, settlement_request_id: work.requestId, settlement_status: status, giof_work: work })]} isLoading={false} isGiofManager />);
    expect(screen.getByRole("checkbox", { name: `REXAN-${status}: rendición finalizada` })).toBeDisabled();
  });

  it("no habilita selección cuando no existe trabajo REXAN vinculado", () => {
    render(<RenditionsTable renditions={[makeRendition({ request_code: "REXAN-NO-WORK", settlement_request_id: null, settlement_status: null, giof_work: undefined })]} isLoading={false} isGiofManager />);
    expect(screen.queryByRole("checkbox", { name: /REXAN-NO-WORK.*asignar/i })).not.toBeInTheDocument();
  });

  it("muestra datos operativos y acción REXAN vinculada", () => {
    render(<RenditionsTable renditions={[makeRendition()]} isLoading={false} />);

    expect(screen.getByText("SOL-2026-001")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "A nombre de" })).toBeInTheDocument();
    expect(screen.getByText("Proveedor SAC")).toBeInTheDocument();
    expect(screen.getByText("RUC 20123456789")).toBeInTheDocument();
    expect(screen.getByText("Registrado por: Ana Pérez")).toBeInTheDocument();
    // The column is narrow, so a cut-off name stays readable on hover.
    expect(screen.getByText("Proveedor SAC")).toHaveAttribute("title", "Proveedor SAC");
    expect(screen.getByText("Registrado por: Ana Pérez")).toHaveAttribute(
      "title",
      "Registrado por: Ana Pérez",
    );
    expect(screen.getByText("Vencida")).toBeInTheDocument();
    expect(screen.getByText("Enviada a revisión")).toHaveAccessibleName("Lifecycle de rendición: Enviada a revisión");
    expect(screen.getByText("Sustentos completos")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Plazo" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Días" })).not.toBeInTheDocument();
    expect(screen.getByRole("cell", { name: /Plazo: .*10 may\. 2026.*Vencida hace 5 días/i })).toBeInTheDocument();
    expect(screen.getByText("Vencida hace 5 días")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ver" })).toHaveAttribute("href", "/requests/settlement-1?context=operational");
  });

  it("separa el estado derivado del lifecycle de rendición y conserva fallback legacy legible", () => {
    render(<RenditionsTable renditions={[
      makeRendition({
        advance_id: "in-review-draft",
        rendition_status: RENDITION_STATUS.IN_REVIEW,
        settlement_status: REQUEST_STATUS.DRAFT,
      }),
      makeRendition({
        advance_id: "legacy-derived",
        rendition_status: "LEGACY_RENDITION" as RenditionInboxRow["rendition_status"],
        settlement_status: REQUEST_STATUS.REJECTED,
      }),
    ]} isLoading={false} />);

    expect(screen.getByLabelText("Estado derivado de rendición: En revisión")).toBeInTheDocument();
    expect(screen.getByLabelText("Lifecycle de rendición: En preparación")).toBeInTheDocument();
    expect(screen.getByLabelText("Lifecycle de rendición: Rendición rechazada")).toBeInTheDocument();
    expect(screen.getByLabelText("Estado derivado de rendición: Estado no reconocido (LEGACY_RENDITION)")).toBeInTheDocument();
  });

  it("muestra fecha y lifecycle presentado o completado mediante texto accesible", () => {
    render(<RenditionsTable renditions={[
      makeRendition({
        advance_id: "presented",
        request_code: "REXAN-PRESENTADA",
        deadline_state: RENDITION_DEADLINE_STATE.PRESENTED,
        calendar_days_to_deadline: null,
      }),
      makeRendition({
        advance_id: "completed",
        request_code: "REXAN-RENDIDA",
        deadline_state: RENDITION_DEADLINE_STATE.COMPLETED,
        calendar_days_to_deadline: null,
      }),
    ]} isLoading={false} />);

    expect(screen.getByRole("cell", { name: /Plazo: .*Presentada/i })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: /Plazo: .*Rendida/i })).toBeInTheDocument();
    expect(screen.queryByText("Sin fecha límite")).not.toBeInTheDocument();
  });

  it("muestra estado vacío business-friendly", () => {
    render(<RenditionsTable renditions={[]} isLoading={false} />);

    expect(screen.getByText("No hay rendiciones para este filtro.")).toBeInTheDocument();
  });

  it("no usa registrante como fallback de A nombre de", () => {
    render(<RenditionsTable renditions={[makeRendition({ registered_party_name: null, registered_party_document_type: null, registered_party_document_number: null })]} isLoading={false} />);

    expect(screen.getByText("Registrado por: Ana Pérez")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });
});
