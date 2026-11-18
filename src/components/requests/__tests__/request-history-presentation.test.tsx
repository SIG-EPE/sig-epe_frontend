import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RequestStatusHistory } from "../request-status-history";
import { RequestStatusStepper } from "../request-status-stepper";
import { chronologicalRequestHistory, getPresentedRequestStatusStepperItems, presentRequestHistory } from "@/lib/request-history-presentation";
import { formatRequestDateTime, REQUEST_STEPPER_STATE } from "@/lib/requests";
import { REQUEST_STATUS, REQUEST_TYPE, type RequestStatusHistoryItem } from "@/types/requests";

function event(id: string, from_status: RequestStatusHistoryItem["from_status"], to_status: RequestStatusHistoryItem["to_status"], created_at: string, reason: string, metadata?: RequestStatusHistoryItem["metadata"]): RequestStatusHistoryItem {
  return { id, payment_request_id: "rendition", from_status, to_status, created_at, reason, metadata, comment: null, actor_id: null, actor_role: null };
}

const created = "2026-09-17T18:00:00Z";
const firstSent = "2026-10-26T15:00:00Z";
const observed = "2026-10-26T16:00:00Z";
const resubmitted = "2026-11-01T21:47:34.541Z";
const note = "DEMO: continuar prueba de gasto S300 a 258 devolución 42";
const history = [
  event("creation", null, "DRAFT", created, "REXAN draft created from paid advance"),
  event("owner", "DRAFT", "DRAFT", "2026-10-25T18:00:00Z", "DEMO_REQUEST_OWNER_REASSIGNED"),
  event("sent", "DRAFT", "SUBMITTED", firstSent, "Request submitted for GIOF review"),
  event("observed", "SUBMITTED", "OBSERVED", observed, note),
  event("saved", "OBSERVED", "OBSERVED", "2026-10-29T18:00:00Z", "GLOBAL_REFUND_COMMAND", { global_refund_g2: { before: [], after: [{ id: "movement", amount: "42.00", document_ids: [] }] } }),
  event("retired", "OBSERVED", "OBSERVED", "2026-10-31T18:00:00Z", "GLOBAL_REFUND_COMMAND", { global_refund_g2: { before: [{ id: "movement", amount: "42.00", document_ids: [] }], after: [] } }),
  event("reconciled", "OBSERVED", "OBSERVED", "2026-10-31T19:00:00Z", "GLOBAL_REFUND_COMMAND", { global_refund_g2: { before: [], after: [], response: { required: "0.00", registered: "0.00" } } }),
  event("resent", "OBSERVED", "SUBMITTED", resubmitted, "Request corrected and resubmitted for GIOF review"),
];

describe("presentación del historial y avance tras reenviar una corrección", () => {
  it("mantiene cuatro estados principales y pliega las cuatro actividades adicionales sin perderlas", () => {
    const { container } = render(<RequestStatusHistory items={[...history].reverse()} />);
    expect(screen.getAllByText("Observada")).toHaveLength(1);
    expect(screen.getByText(note)).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Actividad adicional (4)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Devolución registrada")).not.toBeInTheDocument();
    expect(screen.queryByText("Solicitante actualizado")).not.toBeInTheDocument();
    expect(container.querySelectorAll(".border.p-3")).toHaveLength(4);
    expect(container.firstElementChild?.textContent).toContain("Borrador de rendición creado");
    expect(container.children[3].textContent).toContain("Corrección enviada a revisión GIOF.");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Devolución registrada")).toBeInTheDocument();
    expect(screen.getByText("Registro de devolución retirado")).toBeInTheDocument();
    expect(screen.getByText("Conciliación de devolución actualizada")).toBeInTheDocument();
    expect(screen.getAllByText("Actualización de devolución")).toHaveLength(3);
    expect(screen.getByText("Solicitante actualizado")).toBeInTheDocument();
    expect(screen.getByText("Cambio administrativo")).toBeInTheDocument();
    expect(screen.getByText("Corrección enviada a revisión GIOF.")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/GLOBAL_REFUND_COMMAND|DEMO_REQUEST_OWNER_REASSIGNED|Request submitted|REXAN draft|Request corrected/);
    const extra = document.getElementById(toggle.getAttribute("aria-controls")!)!;
    expect(extra.querySelectorAll(".border.p-3")).toHaveLength(4);
    expect(extra.children[1].textContent).toContain("Solicitante actualizado");
    expect(extra.lastElementChild?.textContent).toContain("Conciliación de devolución actualizada");
    fireEvent.click(toggle);
    expect(screen.queryByText("Devolución registrada")).not.toBeInTheDocument();
  });

  it("conserva observaciones reiteradas y comentarios desconocidos en el historial principal", () => {
    const repeated = { ...history[4], id: "note", reason: "REQUEST_OBSERVED", comment: "Nueva observación del revisor" };
    const unknown = { ...repeated, id: "unknown", reason: "FUTURE_EVENT", comment: "Comentario libre que debe leerse" };
    const creation = { ...history[0], to_status: null } as unknown as RequestStatusHistoryItem;
    render(<RequestStatusHistory items={[...history, repeated, unknown, { ...creation, id: "initial" }]} />);
    expect(screen.getByText("Nueva observación del revisor")).toBeInTheDocument();
    expect(screen.getByText("Comentario libre que debe leerse")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actividad adicional (4)" })).toHaveAttribute("aria-expanded", "false");
  });

  it("usa el contrato sin metadata y reinicia el plegado al cambiar de solicitud incluso A-B-A", () => {
    const wire = history.map(item => ({ ...item, metadata: undefined }));
    const view = render(<RequestStatusHistory items={wire} />);
    fireEvent.click(screen.getByRole("button", { name: "Actividad adicional (4)" }));
    expect(screen.getAllByText("Devolución actualizada")).toHaveLength(3);
    expect(screen.getByText(note)).toBeInTheDocument();
    view.rerender(<RequestStatusHistory items={wire.map(item => ({ ...item, payment_request_id: "other" }))} />);
    expect(screen.getByRole("button", { name: "Actividad adicional (4)" })).toHaveAttribute("aria-expanded", "false");
    view.rerender(<RequestStatusHistory items={wire} />);
    expect(screen.queryByText("Devolución actualizada")).not.toBeInTheDocument();
  });

  it("fecha el primer envío, la última observación y la corrección enviada, y conserva la creación", () => {
    const steps = getPresentedRequestStatusStepperItems("SUBMITTED", [...history].reverse(), { created_at: created, submitted_at: firstSent });
    expect(steps.map(step => [step.label, step.state, step.date])).toEqual([
      ["Borrador", REQUEST_STEPPER_STATE.COMPLETED, created],
      ["Enviada a revisión", REQUEST_STEPPER_STATE.COMPLETED, firstSent],
      ["Observada", REQUEST_STEPPER_STATE.COMPLETED, observed],
      ["Corrección enviada", REQUEST_STEPPER_STATE.CURRENT, resubmitted],
      ["Aprobada · pendiente de pago", REQUEST_STEPPER_STATE.PENDING, null],
      ["Pagada", REQUEST_STEPPER_STATE.PENDING, null],
    ]);
  });

  it("renderiza la observación atendida, la corrección enviada como estado actual y las marcas de completado", () => {
    const { container } = render(<RequestStatusStepper request={{ request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT, status: REQUEST_STATUS.SUBMITTED, statusHistory: history, created_at: created, submitted_at: firstSent, observed_at: observed, approved_at: null, rejected_at: null, paid_at: null, rexan_outcome: null }} />);
    expect(screen.getAllByText(/^(Enviada a revisión|Observada|Corrección enviada|Pagada)$/).map(node => node.textContent)).toEqual(["Enviada a revisión", "Observada", "Corrección enviada", "Pagada"]);
    const attended = screen.getByText("Observación atendida").parentElement!;
    expect(within(attended).getByText(formatRequestDateTime(observed), { normalizer: text => text })).toBeInTheDocument();
    const current = screen.getByText("Estado actual").parentElement!;
    expect(within(current).getByText("Corrección enviada")).toBeInTheDocument();
    expect(within(current).getByText(formatRequestDateTime(resubmitted), { normalizer: text => text })).toBeInTheDocument();
    expect(container.querySelectorAll("svg.lucide-check").length).toBe(3);
  });

  it("ignora acciones de devolución para la fecha de una observación todavía vigente", () => {
    const steps = getPresentedRequestStatusStepperItems("OBSERVED", history.slice(0, -1));
    expect(steps.find(step => step.status === "OBSERVED")).toMatchObject({ state: REQUEST_STEPPER_STATE.CURRENT, date: observed });
  });

  it("no convierte una acción aislada en una observación visitada", () => {
    const steps = getPresentedRequestStatusStepperItems("SUBMITTED", [history[4]], { submitted_at: resubmitted });
    expect(steps.some(step => step.status === "OBSERVED")).toBe(false);
  });

  it("con historial ausente conserva el estado actual y las fechas disponibles", () => {
    const steps = getPresentedRequestStatusStepperItems("SUBMITTED", undefined, { created_at: created, submitted_at: resubmitted });
    expect(steps.find(step => step.status === "SUBMITTED")).toMatchObject({ state: REQUEST_STEPPER_STATE.CURRENT, date: resubmitted });
    expect(steps.some(step => step.status === "OBSERVED")).toBe(false);
  });

  it("conserva comentarios libres incluso si están en inglés", () => {
    expect(presentRequestHistory({ ...history[3], comment: "Please keep this authored note" }).message).toBe("Please keep this authored note");
  });

  it.each([undefined, {}, { global_refund_g2: { before: [null], after: [] } }, { global_refund_g2: { before: "invalid", after: [] } }])("usa un texto prudente si los metadatos no prueban la acción: %j", metadata => {
    expect(presentRequestHistory({ ...history[4], metadata })).toMatchObject({ title: "Devolución actualizada", category: "Actualización de devolución", message: "Actualización del registro de devolución; sin cambio de estado de la solicitud." });
  });

  it("ordena una copia del historial sin modificar el payload", () => {
    const reversed = [...history].reverse();
    expect(chronologicalRequestHistory(reversed).map(item => item.id)).toEqual(history.map(item => item.id));
    expect(reversed[0].id).toBe("resent");
  });
});
