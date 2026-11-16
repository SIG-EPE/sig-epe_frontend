import { describe, expect, it } from "vitest";

import { getGlobalRefundApprovalReadiness, REFUND_APPROVAL_GAP, type RefundApprovalGap } from "@/lib/global-refund";
import { emptyRefund, registeredRefundRead } from "@/test-utils/global-refund";
import type { GlobalRefundCurrentRead } from "@/types/global-refund";

describe("getGlobalRefundApprovalReadiness", () => {
  it("permite aprobar una devolución completa con el informe vigente", () => {
    expect(getGlobalRefundApprovalReadiness(registeredRefundRead())).toEqual({ ready: true, gap: null, proofIds: ["refund-proof-1"] });
  });

  const blocked: Array<[string, GlobalRefundCurrentRead, RefundApprovalGap]> = [
    ["sin registro", emptyRefund(), REFUND_APPROVAL_GAP.NOT_REGISTERED],
    ["registro parcial", registeredRefundRead({ registered: "40.00", pending: "60.00" }), REFUND_APPROVAL_GAP.PENDING],
    ["informe enviado sin esta devolución", registeredRefundRead({ generated: false }), REFUND_APPROVAL_GAP.REPORT_OUTDATED],
    // Lectura real del servidor cuando lo registrado supera lo requerido.
    ["registro mayor a lo requerido", { ...registeredRefundRead({ registered: "120.00", pending: "0.00" }), status: "CONFLICT",
      blockers: ["GLOBAL_REFUND_OVER_REGISTERED"], can_finalize: false, can_generate_report: false, can_send: false,
      export_blocker: "GLOBAL_REFUND_NOT_READY" }, REFUND_APPROVAL_GAP.REVIEW],
  ];
  it.each(blocked)("bloquea la aprobación con %s", (_case, read, gap) => {
    expect(getGlobalRefundApprovalReadiness(read)).toMatchObject({ ready: false, gap });
  });
});
