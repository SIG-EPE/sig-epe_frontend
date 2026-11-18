import { getRequestStatusStepperItems, REQUEST_STEPPER_STATE } from "@/lib/requests";
import { REQUEST_STATUS, type RequestStatusHistoryItem } from "@/types/requests";

const SYSTEM_MESSAGES: Readonly<Record<string, string>> = {
  "REXAN draft created from paid advance": "Borrador de rendición creado desde el anticipo pagado.",
  "Request submitted for GIOF review": "Solicitud enviada a revisión GIOF.",
  "Request corrected and resubmitted for GIOF review": "Corrección enviada a revisión GIOF.",
  "Owner-authorized manual DEMO requester transfer; no workflow or financial change.": "Cambio autorizado de solicitante; sin cambios de estado ni financieros.",
};

export function isRequestStatusTransition(item: RequestStatusHistoryItem): boolean {
  return item.from_status !== item.to_status;
}

export function isAdditionalRequestActivity(item: RequestStatusHistoryItem): boolean {
  // Solo se pliegan categorías conocidas; una observación reiterada conserva su lugar principal.
  return !isRequestStatusTransition(item) && item.from_status != null
    && (item.reason === "GLOBAL_REFUND_COMMAND" || item.reason === "DEMO_REQUEST_OWNER_REASSIGNED");
}

export function chronologicalRequestHistory(items: readonly RequestStatusHistoryItem[]): RequestStatusHistoryItem[] {
  return [...items].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

function record(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>> : null;
}

function refundTitle(item: RequestStatusHistoryItem): string {
  const receipt = record(item.metadata?.global_refund_g2);
  const before = receipt?.before;
  const after = receipt?.after;
  if (Array.isArray(before) && Array.isArray(after)) {
    const beforeIds = before.map(row => record(row)?.id);
    const afterIds = after.map(row => record(row)?.id);
    if ([...beforeIds, ...afterIds].every(id => typeof id === "string")) {
      const removed = beforeIds.some(id => !afterIds.includes(id));
      const added = afterIds.some(id => !beforeIds.includes(id));
      if (removed && !added) return "Registro de devolución retirado";
      if (added && !removed) return "Devolución registrada";
      if (!before.length && !after.length) return "Conciliación de devolución actualizada";
    }
  }
  return "Devolución actualizada";
}

export function presentRequestHistory(item: RequestStatusHistoryItem) {
  const isTransition = isRequestStatusTransition(item);
  const isRefund = !isTransition && item.reason === "GLOBAL_REFUND_COMMAND";
  const isAdministrative = !isTransition && item.reason === "DEMO_REQUEST_OWNER_REASSIGNED";
  const isRejection = item.reason === "PAYMENT_REJECTED" || item.reason === "REQUEST_REJECTED";
  const title = isRefund ? refundTitle(item)
    : isAdministrative ? "Solicitante actualizado"
    : item.reason === "PAYMENT_REJECTED" ? "Pago rechazado"
    : item.reason === "REQUEST_REJECTED" ? "Solicitud rechazada"
    : item.reason === "REXAN draft created from paid advance" ? "Borrador de rendición creado"
    : !isTransition && item.reason === "REQUEST_OBSERVED" ? "Observación registrada"
    : !isTransition ? "Actualización registrada" : null;
  const category = isRefund ? "Actualización de devolución"
    : isAdministrative ? "Cambio administrativo" : null;
  const reason = item.reason && Object.hasOwn(SYSTEM_MESSAGES, item.reason) ? SYSTEM_MESSAGES[item.reason] : item.reason;
  const comment = item.comment && Object.hasOwn(SYSTEM_MESSAGES, item.comment) ? SYSTEM_MESSAGES[item.comment] : item.comment;
  const fallback = isRefund ? "Actualización del registro de devolución; sin cambio de estado de la solicitud."
    : isAdministrative ? "Cambio autorizado de solicitante; sin cambios de estado ni financieros."
    : isRejection ? "Sin motivo informado."
    : "Actualización registrada.";
  // Los comentarios libres conservan su contenido; los códigos internos no son texto de presentación.
  const message = comment ?? (reason && !/^[A-Z][A-Z0-9_]+$/.test(reason) ? reason : fallback);
  return { title, category, message, isRejection };
}

export function getPresentedRequestStatusStepperItems(
  ...args: Parameters<typeof getRequestStatusStepperItems>
): ReturnType<typeof getRequestStatusStepperItems> {
  const [status, history, dates, context, surface] = args;
  const transitions = chronologicalRequestHistory(history ?? []).filter(isRequestStatusTransition);
  // El orden inverso hace que el hito use la última entrada real al estado.
  const steps = getRequestStatusStepperItems(status, [...transitions].reverse(), dates, context, surface);
  // After a resubmission the plain submission step keeps the first submission date.
  const hasResubmission = steps.some(step => step.isResubmission);
  return steps.map(step => {
    const entries = transitions.filter(item => item.to_status === step.status);
    const keepFirst = step.status === REQUEST_STATUS.DRAFT
      || (hasResubmission && step.status === REQUEST_STATUS.SUBMITTED && !step.isResubmission);
    const date = step.status === REQUEST_STATUS.DRAFT
      ? dates?.created_at ?? entries[0]?.created_at ?? step.date
      : keepFirst ? entries[0]?.created_at ?? step.date
      : entries.at(-1)?.created_at ?? step.date;
    const observationAttended = step.status === REQUEST_STATUS.OBSERVED && status !== REQUEST_STATUS.OBSERVED
      && entries.length > 0 && transitions.some(item => item.from_status === REQUEST_STATUS.OBSERVED
        && Date.parse(item.created_at) >= Date.parse(entries.at(-1)!.created_at));
    return { ...step, date, state: observationAttended ? REQUEST_STEPPER_STATE.COMPLETED : step.state };
  });
}
