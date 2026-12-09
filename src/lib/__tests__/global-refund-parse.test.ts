import { describe, expect, it } from "vitest";
import { parseGlobalRefundRead } from "@/lib/global-refund";
import { registeredRefundRead } from "@/test-utils/global-refund";

const capability = { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true };

/** Evidence-v2 read as the server returns it when a later receipt leaves the saved transfer over the amount to return. */
function overRegisteredV2(scope: "SPECIFIC" | "GLOBAL") {
  const base = registeredRefundRead({ registered: "100.00" });
  return { ...base, evidence_contract_version: 2, evidence_capability: capability, required: "90.00", status: "OVER_REGISTERED",
    blockers: ["GLOBAL_REFUND_OVER_REGISTERED", "GLOBAL_REFUND_PLAN_CHANGED"], reconciliation_required: true, plan_fingerprint: "d".repeat(64),
    movements: base.movements.map(row => ({ ...row,
      // The saved distribution comes back as registered, with its line note.
      splits: row.splits.map(split => ({ ...split, justification: "Nota", justification_inherited: false })),
      document_coverage: [{ document_id: row.document_ids[0], scope, source_allocation_ids: scope === "SPECIFIC" ? ["source-C"] : [] }] })) };
}

describe("parseGlobalRefundRead on an over-registered evidence-v2 read", () => {
  it.each(["SPECIFIC", "GLOBAL"] as const)("accepts the saved transfer with %s proof coverage", scope => {
    const read = parseGlobalRefundRead(overRegisteredV2(scope));
    expect(read).toMatchObject({ status: "OVER_REGISTERED", required: "90.00", registered: "100.00" });
    expect(read.movements[0]).toMatchObject({ actual_amount: "100.00", splits: [expect.objectContaining({ source_allocation_id: "source-C", amount: "100.00" })],
      document_coverage: [expect.objectContaining({ scope })] });
  });
});
