import { describe, expect, it } from "vitest";

import { ROLE_CODE } from "@/lib/constants";
import {
  canManageRequestDocuments,
  getAdvanceSettlementCta,
  getRenditionNextStepGuidance,
  getRequestDocumentPermissionMessage,
} from "@/lib/requests";
import { getReportPresentationContext } from "@/lib/role-capabilities";
import {
  ADVANCE_SETTLEMENT_CTA_STATE,
  RENDITION_NEXT_STEP_ACTION,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestStatus,
} from "@/types/requests";

/**
 * Role × owner differential matrix (S7): admin and auditor only read requests they do not own,
 * GIOF manages through assignment, and admin and auditor owners follow the requester owner rule.
 */
const ROLES = [ROLE_CODE.SOLICITANTE_EPE, ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER,
  ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.ADMIN_SISTEMA, null] as const;
type Role = (typeof ROLES)[number];
const GIOF: readonly Role[] = [ROLE_CODE.GIOF_GESTOR, ROLE_CODE.GIOF_MANAGER];
const OVERSIGHT: readonly Role[] = [ROLE_CODE.AUDITOR_DIRECCION, ROLE_CODE.ADMIN_SISTEMA];
const STATUSES: readonly RequestStatus[] = [REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED, REQUEST_STATUS.SUBMITTED,
  REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID, REQUEST_STATUS.REJECTED, REQUEST_STATUS.CLOSED, REQUEST_STATUS.VOIDED];
const TERMINAL: readonly RequestStatus[] = [REQUEST_STATUS.REJECTED, REQUEST_STATUS.CLOSED, REQUEST_STATUS.VOIDED];
const URL_CONTEXTS: ReadonlyArray<[string | null, string | null]> = [
  [null, null], ["operational", null], ["personal", null], [null, "process"], ["personal", "process"],
];
const ME = "me";
const cases = ROLES.flatMap(role => [true, false].map(owner => ({ role, owner })));

function rendition(owner: boolean, giofCanEdit: boolean) {
  return { requester_id: owner ? ME : "other", request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT,
    giof_work: { canEdit: giofCanEdit } } as Pick<PaymentRequest, "requester_id" | "request_type" | "giof_work">;
}
function paidAdvance(owner: boolean, withDraftSettlement: boolean) {
  return { request_type: REQUEST_TYPE.ADVANCE, status: REQUEST_STATUS.PAID, requester_id: owner ? ME : "other",
    advanceSettlements: withDraftSettlement ? [{ id: "settlement-1", status: REQUEST_STATUS.DRAFT, request_type: REQUEST_TYPE.ADVANCE_SETTLEMENT }] : [],
  } as unknown as Pick<PaymentRequest, "request_type" | "status" | "requester_id" | "advanceSettlements">;
}

function expectedDocuments(role: Role, owner: boolean, status: RequestStatus, giofCanEdit: boolean): boolean {
  if (TERMINAL.includes(status)) return false;
  if (owner && (status === REQUEST_STATUS.DRAFT || status === REQUEST_STATUS.OBSERVED)) return true;
  if (GIOF.includes(role)) return giofCanEdit;
  return false;
}
function expectedDocumentMessage(role: Role, owner: boolean, status: RequestStatus, giofCanEdit: boolean): string | null {
  if (expectedDocuments(role, owner, status, giofCanEdit)) return null;
  if (TERMINAL.includes(status)) return "La solicitud está en un estado final y sus documentos ya no pueden modificarse.";
  if (OVERSIGHT.includes(role) && !owner) return "Tu rol solo permite consultar los documentos de solicitudes de otras personas.";
  // Admin y auditor dueños siguen la misma regla que el solicitante titular.
  if (owner && (role === ROLE_CODE.SOLICITANTE_EPE || OVERSIGHT.includes(role)))
    return "Como solicitante titular, solo puedes modificar documentos en borrador u observación.";
  if (role === ROLE_CODE.SOLICITANTE_EPE) return "Solo el solicitante titular puede modificar documentos en esta solicitud.";
  if (GIOF.includes(role)) return status === REQUEST_STATUS.OBSERVED
    ? "GIOF solo puede revisar los documentos de una rendición observada; el solicitante titular debe corregirlos."
    : "Para cargar o eliminar documentos, debes tener la asignación y el bloqueo de trabajo GIOF vigentes.";
  return "Tu rol no tiene permisos para cargar o eliminar documentos en este estado.";
}

describe("role × owner request permissions", () => {
  it.each(cases)("report audience for $role owner=$owner never lets the URL widen a role", ({ role, owner }) => {
    for (const [context, mode] of URL_CONTEXTS) {
      const personal = context === "personal";
      const operational = !personal && (context === "operational" || mode === "process");
      const expected = GIOF.includes(role) && !personal && (operational || !owner) ? "giof"
        : owner ? "requester" : OVERSIGHT.includes(role) ? "reader" : undefined;
      expect(getReportPresentationContext(role, { isOwner: owner, context, mode }), `${context}/${mode}`).toBe(expected);
    }
  });

  it.each(cases)("document management for $role owner=$owner follows ownership, assignment and status", ({ role, owner }) => {
    for (const status of STATUSES) for (const giofCanEdit of [false, true]) {
      const request = rendition(owner, giofCanEdit);
      expect(canManageRequestDocuments(role, status, request, ME), `${status}/${giofCanEdit}`).toBe(expectedDocuments(role, owner, status, giofCanEdit));
      expect(getRequestDocumentPermissionMessage(role, status, request, ME), `${status}/${giofCanEdit}`).toBe(expectedDocumentMessage(role, owner, status, giofCanEdit));
    }
  });

  it.each(cases)("advance settlement access for $role owner=$owner", ({ role, owner }) => {
    // Misma regla que el servidor: cualquier rol GIOF, o el dueño con un rol que crea solicitudes.
    const allowed = GIOF.includes(role) || owner && (role === ROLE_CODE.SOLICITANTE_EPE || OVERSIGHT.includes(role));
    for (const withDraft of [false, true]) {
      const cta = getAdvanceSettlementCta(role, paidAdvance(owner, withDraft), ME);
      if (!allowed) expect(cta).toBeNull();
      else expect(cta?.state).toBe(withDraft ? ADVANCE_SETTLEMENT_CTA_STATE.CONTINUE_EDITABLE : ADVANCE_SETTLEMENT_CTA_STATE.CAN_START);
    }
  });

  it.each(cases)("next-step guidance for $role owner=$owner never offers a foreign start", ({ role, owner }) => {
    for (const withDraft of [false, true]) {
      const guidance = getRenditionNextStepGuidance(role, paidAdvance(owner, withDraft), ME);
      if (role && owner) {
        expect(guidance?.title).toBe("Siguiente paso: preparar rendición");
        expect(guidance?.action).toBe(withDraft ? RENDITION_NEXT_STEP_ACTION.NAVIGATE : RENDITION_NEXT_STEP_ACTION.START);
      } else if (GIOF.includes(role) || OVERSIGHT.includes(role)) {
        // Admin y auditor la ven igual: solo navega a lecturas que los dos pueden abrir.
        expect(guidance?.title).toBe("Siguiente paso: espera de rendición del solicitante");
        expect(guidance?.action).toBe(RENDITION_NEXT_STEP_ACTION.NAVIGATE);
        expect(guidance?.href).toBe(withDraft ? "/requests/settlement-1" : "/renditions");
      } else {
        expect(guidance).toBeNull();
      }
    }
  });

  it.each(OVERSIGHT)("%s never manages a request it does not own", role => {
    for (const status of STATUSES) for (const giofCanEdit of [false, true])
      expect(canManageRequestDocuments(role, status, rendition(false, giofCanEdit), ME)).toBe(false);
    for (const withDraft of [false, true]) {
      expect(getAdvanceSettlementCta(role, paidAdvance(false, withDraft), ME)).toBeNull();
      expect(getRenditionNextStepGuidance(role, paidAdvance(false, withDraft), ME)?.action).not.toBe(RENDITION_NEXT_STEP_ACTION.START);
    }
    for (const [context, mode] of URL_CONTEXTS)
      expect(getReportPresentationContext(role, { isOwner: false, context, mode })).toBe("reader");
  });
});
