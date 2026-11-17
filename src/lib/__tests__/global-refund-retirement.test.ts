import { describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/lib/api-client";
import { RETIREMENT_RECHECK_MESSAGE, RetirementContextError, confirmEmptyRootResume, confirmRefundRetirement, previewRefundRetirement, reconcileEmptyRootAfterExpenseSave, reconcileExpenseSave, prepareExpenseSaveReconciliation,
  retirementApi, type RetirementConsent, type RetirementContext, type RetirementIO, type RetirementSnapshot } from "@/lib/global-refund-retirement";
import { emptyRefund, refundProof, refundSource } from "@/test-utils/global-refund";
import type { RequestRenditionReport, SettlementContextResponse } from "@/types/requests";

const signal = () => new AbortController().signal;
function harness(linked = true, extraProof = false) {
  let context: RetirementContext = { requestId: "request", actorId: "owner", ownerId: "owner", role: "SOLICITANTE_EPE", epoch: "session1", status: "OBSERVED", canWrite: true };
  const proof = refundProof("proof", { upload_status: "PERMANENT", safe_filename: "mermaid.png" });
  const report = { id: "report", request_id: "request", currency: "PEN", status: "OBSERVED", rows: [], allocation_coverage: [],
    settlement_report_document_id: null, exported_at: null } as unknown as RequestRenditionReport;
  const settlement = { settlement: { id: "request", request_type: "ADVANCE_SETTLEMENT", currency: "PEN", status: "OBSERVED" },
    original_advance: { id: "advance" }, rexan: { outcome: "DEVOLUCION" } } as unknown as SettlementContextResponse;
  let snapshot: RetirementSnapshot = { report, settlement, documents: [proof,
    refundProof("diagram", { document_category: "PROFESSIONAL_FEE_RECEIPT", upload_status: "PERMANENT" }),
    refundProof("payment", { document_category: "PAYMENT_PROOF", upload_status: "PERMANENT" }),
    refundProof("extra", { document_purpose: "EXTRA", upload_status: "PERMANENT" }),
    ...(extraProof ? [refundProof("unlinked", { upload_status: "PERMANENT" })] : [])],
    refund: { ...emptyRefund(), current_outcome: "RETURN", sources: [refundSource("A", "42.00")], refund_id: linked ? "root" : null, revision: linked ? "1" : "0",
      required: "42.00", registered: linked ? "42.00" : "0.00", pending: linked ? "0.00" : "42.00", evidence_contract_version: 2,
      evidence_capability: { supported_versions: [1, 2], readable_versions: [1, 2], writable_versions: [2], storage_state: "READY", rollout_ready: true },
      movements: linked ? [{ id: "op42", actual_amount: "42.00", justification: "Declaración42", operation_reference: null, document_ids: ["proof"],
        splits: [{ source_allocation_id: "source-A", origin_execution_id: "execution-A", amount: "42.00", amount_pen: "42.00", justification: "Nota fuente", justification_inherited: false }],
        document_coverage: [{ document_id: "proof", scope: "SPECIFIC", source_allocation_ids: ["source-A"] }] }] : [] } };
  const trace: string[] = [];
  const io: RetirementIO = {
    currentContext: () => context,
    read: vi.fn(async () => { trace.push("GET"); return structuredClone(snapshot); }),
    patch: vi.fn(async (_id, command) => {
      trace.push("PATCH"); snapshot.refund = { ...snapshot.refund, revision: (BigInt(snapshot.refund.revision) + BigInt(1)).toString(), movements: [], registered: "0.00", pending: snapshot.refund.required,
        captured_plan_fingerprint: command.reconcile_plan_fingerprint ?? snapshot.refund.plan_fingerprint };
      if (!command.command_intent) snapshot.refund = { ...snapshot.refund, reconciliation_required: false, captured_plan_fingerprint: snapshot.refund.plan_fingerprint };
      return { revision: snapshot.refund.revision };
    }),
    deleteDocument: vi.fn(async (_request, id) => { trace.push(`DELETE:${id}`); snapshot.documents = snapshot.documents.filter(d => d.id !== id); }),
    newKey: vi.fn(() => "stable-key"),
  };
  const consent: RetirementConsent = { confirmed: true, confirmed_not_bank_transfer: true, reason: "Declaración errónea sin transferencia real",
    documentIds: ["proof", ...(extraProof ? ["unlinked"] : [])], movementIds: linked ? ["op42"] : [] };
  return { io, trace, consent, snapshot: () => snapshot, context: (c: Partial<RetirementContext>) => { context = { ...context, ...c }; } };
}

function wireHarness(linked = true) {
  const h = harness(linked);
  const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
    const path = new URL(String(input)).pathname;
    if (options?.method === "PATCH") {
      const result = await h.io.patch("request", JSON.parse(String(options.body)), signal());
      return new Response(JSON.stringify({ data: result }), { status: 200 });
    }
    if (options?.method === "DELETE") {
      await h.io.deleteDocument("request", path.split("/").at(-1)!, signal());
      return new Response(null, { status: 204 });
    }
    const s = h.snapshot();
    const data = path.endsWith("/refunds") ? s.refund : path.endsWith("/documents") ? s.documents
      : path.endsWith("/settlement-context") ? s.settlement : s.report;
    return new Response(JSON.stringify({ data }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { ...h, io: { ...retirementApi, currentContext: h.io.currentContext, newKey: () => "wire-key" },
    writeCount: (method: string) => fetchMock.mock.calls.filter(([, options]) => options?.method === method).length };
}

describe("Step2 retirement client orchestration (no expense writer)", () => {
  function exactSave() {
    const h = harness(false);
    h.snapshot().documents = [];
    Object.assign(h.snapshot().refund, { refund_id: "root", current_outcome: "EXACT", required: "0.00", pending: "0.00", reconciliation_required: true });
    return h;
  }
  it("only the immediate owned Save shares its preparation read; public preparation never authorizes reuse", async () => {
    const h = exactSave();
    expect((await reconcileExpenseSave(h.io, signal())).result?.phase).toBe("RECONCILED");
    expect(h.trace).toEqual(["GET", "PATCH", "GET"]);
    const external = exactSave();
    const intent = (await prepareExpenseSaveReconciliation(external.io, signal()))!;
    external.snapshot().refund.sources[0].origin_execution_id = "changed";
    expect((await reconcileEmptyRootAfterExpenseSave(external.io, intent, true, signal())).phase).toBe("BLOCKED");
    expect(external.trace).toEqual(["GET", "GET"]);
  });
  it.each(["actorId", "requestId", "epoch"] as const)("immediate Save invalidated %s after preparation never PATCHes", async field => {
    const h = exactSave();
    const read = vi.mocked(h.io.read).getMockImplementation()!;
    vi.mocked(h.io.read).mockImplementationOnce(async (...args) => {
      const snapshot = await read(...args);
      // La continuación del await de preparación queda detrás de esta invalidación.
      queueMicrotask(() => h.context({ [field]: "changed" }));
      return snapshot;
    });
    await expect(reconcileExpenseSave(h.io, signal())).rejects.toThrow(RetirementContextError);
    expect(h.io.patch).not.toHaveBeenCalled();
  });
  it.each(["no-root", "RETURN", "reconciled"])("ordinary Save %s stops after preparation with no extra reads/writes", async mode => {
    const h = exactSave();
    if (mode === "no-root") h.snapshot().refund.refund_id = null;
    if (mode === "RETURN") h.snapshot().refund.current_outcome = "RETURN";
    if (mode === "reconciled") h.snapshot().refund.reconciliation_required = false;
    expect((await reconcileExpenseSave(h.io, signal())).result).toBeNull();
    expect(h.trace).toEqual(["GET"]);
  });
  it.each(["actorId", "requestId", "epoch", "abort"] as const)("private execution rechecks %s between completed preparation and PATCH", async field => {
    const h = exactSave(); const controller = new AbortController();
    const context = h.io.currentContext;
    let calls = 0;
    h.io.currentContext = () => {
      if (++calls === 4) {
        if (field === "abort") controller.abort();
        else h.context({ [field]: "changed" });
      }
      return context();
    };
    expect((await reconcileExpenseSave(h.io, controller.signal)).result?.phase).toBe("BLOCKED");
    expect(h.io.patch).not.toHaveBeenCalled();
    expect(h.trace).toEqual(["GET"]);
  });
  it("UNKNOWN recovery uses new preparation and fresh executor reads while retaining command/key", async () => {
    const h = exactSave();
    vi.mocked(h.io.patch).mockRejectedValueOnce(new Error("lost response"));
    const first = await reconcileExpenseSave(h.io, signal());
    expect(first.result?.phase).toBe("UNKNOWN_COMMIT");
    h.trace.length = 0;
    const next = await reconcileExpenseSave(h.io, signal(), undefined, first.result!.command!, first.intent);
    expect(next.result?.phase).toBe("RECONCILED");
    expect(h.trace).toEqual(["GET", "GET", "PATCH", "GET"]);
    expect(vi.mocked(h.io.patch).mock.calls[1][1]).toEqual(first.result!.command);
    expect(h.io.newKey).toHaveBeenCalledTimes(1);
  });
  it.each(["rows", "source", "capability"])("immediate Save retains fresh postflight validation of %s", async drift => {
    const h = exactSave();
    const patch = vi.mocked(h.io.patch).getMockImplementation()!;
    vi.mocked(h.io.patch).mockImplementation(async (...args) => {
      const result = await patch(...args);
      if (drift === "rows") h.snapshot().report.rows = [{ id: "unexpected", amount: 300, detail: "Cambió la fila" }] as RequestRenditionReport["rows"];
      if (drift === "source") h.snapshot().refund.source_fingerprint = "d".repeat(64);
      if (drift === "capability") h.snapshot().refund.evidence_capability!.writable_versions = [];
      return result;
    });
    const result = await reconcileExpenseSave(h.io, signal());
    expect(result.result).toMatchObject({ phase: "BLOCKED", receiptKnown: true });
    expect(h.trace).toEqual(["GET", "PATCH", "GET"]);
  });
  it.each(["VERIFY", "RETRY_VERIFIED_DELETE"] as const)("%s cannot submit the financial command even before run", async action => {
    const h = harness();
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    await session.resume(action, signal());
    expect(h.io.patch).not.toHaveBeenCalled(); expect(h.io.deleteDocument).not.toHaveBeenCalled();
    expect(session.continuation()).toBeNull();
  });
  it.each([false, true])("authorized proof deletion changes all current hashes, not the stored capture; lost DELETE receipt=%s", async lostReceipt => {
    const h = wireHarness();
    // GET real: la membresía RETURN_PROOF entra en source -> plan -> report CAS.
    // El gasto 258, origen pagado 300 y captura de la raíz no cambian por borrar la prueba.
    h.snapshot().report.total_amount = 258;
    h.snapshot().settlement.original_advance.amount_disbursed = 300;
    const transport = fetch;
    const observedFetch = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      if (options?.method === "DELETE") {
        const response = await transport(input, options);
        Object.assign(h.snapshot().refund, { source_fingerprint: "d".repeat(64), plan_fingerprint: "e".repeat(64),
          report_revision: "f".repeat(64), reconciliation_required: true });
        if (lostReceipt) throw new Error("DELETE committed, response lost");
        return response;
      }
      return transport(input, options);
    });
    vi.stubGlobal("fetch", observedFetch);
    try {
      const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
      expect(await session.run(signal())).toMatchObject({ phase: "EXPENSE_UNSAVED", receiptKnown: true,
        deletedDocumentIds: ["proof"], pendingDocumentIds: [], current: { refund: { revision: "2", current_outcome: "RETURN",
          required: "42.00", registered: "0.00", captured_plan_fingerprint: "b".repeat(64), reconciliation_required: true } } });
      const before = observedFetch.mock.calls.length;
      expect((await session.resume("VERIFY", signal())).phase).toBe("EXPENSE_UNSAVED");
      expect(observedFetch.mock.calls.slice(before).every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
      expect(h.writeCount("PATCH")).toBe(1);
      expect(h.trace.filter(t => t === "DELETE:proof")).toHaveLength(1);
      expect(h.snapshot().report.total_amount).toBe(258);
      expect(h.snapshot().settlement.original_advance.amount_disbursed).toBe(300);
    } finally { vi.unstubAllGlobals(); }
  });
  it.each(["null-outcome", "expense259", "new-operation", "foreign-proof", "payment-change"])("post-DELETE %s blocks further deletes but records the first confirmed removal", async change => {
    const h = harness(true, true);
    const operation = structuredClone(h.snapshot().refund.movements[0]);
    h.snapshot().report.total_amount = 258;
    const remove = vi.mocked(h.io.deleteDocument).getMockImplementation()!;
    vi.mocked(h.io.deleteDocument).mockImplementation(async (...args) => {
      await remove(...args);
      Object.assign(h.snapshot().refund, { source_fingerprint: "d".repeat(64), plan_fingerprint: "e".repeat(64), report_revision: "f".repeat(64), reconciliation_required: true });
      if (change === "null-outcome") h.snapshot().refund.current_outcome = null;
      if (change === "expense259") { h.snapshot().report.total_amount = 259; h.snapshot().refund.required = "41.00"; }
      if (change === "new-operation") h.snapshot().refund.movements = [{ ...operation, id: "new-op", document_ids: ["unlinked"], document_coverage: [] }];
      if (change === "foreign-proof") h.snapshot().documents.find(d => d.id === "unlinked")!.scope_type = "ALLOCATION";
      if (change === "payment-change") h.snapshot().settlement.original_advance.amount_disbursed = 301;
    });
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect(await session.run(signal())).toMatchObject({ phase: "BLOCKED", receiptKnown: true, deletedDocumentIds: ["proof"], pendingDocumentIds: ["unlinked"] });
    expect(h.io.patch).toHaveBeenCalledTimes(1); expect(h.io.deleteDocument).toHaveBeenCalledTimes(1);
    expect(session.continuation()).toBeNull();
    if (change === "null-outcome") {
      h.snapshot().refund.current_outcome = "RETURN";
      expect(await session.resume("VERIFY", signal())).toMatchObject({ phase: "VERIFYING", deletedDocumentIds: ["proof"], pendingDocumentIds: ["unlinked"] });
      expect(h.io.deleteDocument).toHaveBeenCalledTimes(1);
    }
  });
  it("hash drift without an authorized document removal remains blocked before DELETE", async () => {
    const h = harness(); const patch = vi.mocked(h.io.patch).getMockImplementation()!;
    vi.mocked(h.io.patch).mockImplementation(async (...args) => { const result = await patch(...args); h.snapshot().refund.source_fingerprint = "d".repeat(64); return result; });
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect((await session.run(signal())).phase).toBe("BLOCKED");
    expect(h.io.deleteDocument).not.toHaveBeenCalled();
  });
  it("each verified postflight is reused as the next deletion preflight", async () => {
    const h = harness(true, true);
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect((await session.run(signal())).phase).toBe("EXPENSE_UNSAVED");
    expect(h.trace).toEqual(["GET", "GET", "PATCH", "GET", "DELETE:proof", "GET", "DELETE:unlinked", "GET"]);
  });
  it("failed post-delete read recovers the committed removal by VERIFY without another write", async () => {
    const h = harness(); const remove = vi.mocked(h.io.deleteDocument).getMockImplementation()!;
    vi.mocked(h.io.deleteDocument).mockImplementation(async (...args) => {
      await remove(...args);
      Object.assign(h.snapshot().refund, { source_fingerprint: "d".repeat(64), plan_fingerprint: "e".repeat(64), report_revision: "f".repeat(64), reconciliation_required: true });
      vi.mocked(h.io.read).mockRejectedValueOnce(new Error("postflight unavailable"));
    });
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect(await session.run(signal())).toMatchObject({ phase: "BLOCKED", receiptKnown: true, pendingDocumentIds: ["proof"] });
    expect(await session.resume("VERIFY", signal())).toMatchObject({ phase: "EXPENSE_UNSAVED", deletedDocumentIds: ["proof"], pendingDocumentIds: [] });
    expect(h.io.patch).toHaveBeenCalledTimes(1); expect(h.io.deleteDocument).toHaveBeenCalledTimes(1);
  });
  it("a changed accepted row blocks even if aggregate return42 and source amounts are unchanged", async () => {
    const h = harness(true, true);
    h.snapshot().report.rows = [{ id: "row", amount: 258, currency: "PEN", detail: "Original" }] as RequestRenditionReport["rows"];
    const remove = vi.mocked(h.io.deleteDocument).getMockImplementation()!;
    vi.mocked(h.io.deleteDocument).mockImplementation(async (...args) => {
      await remove(...args);
      h.snapshot().report.rows[0].detail = "Otra rendición";
      h.snapshot().refund.source_fingerprint = "d".repeat(64);
    });
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect(await session.run(signal())).toMatchObject({ phase: "BLOCKED", deletedDocumentIds: ["proof"], pendingDocumentIds: ["unlinked"] });
    expect(h.io.deleteDocument).toHaveBeenCalledTimes(1);
  });
  it("preserves the owner-provided E145 GET revision tuple through parser, captured command and serialized PATCH", async () => {
    const h = wireHarness();
    const revisions = {
      report_revision: "49105d5b207aef8404cc795c019f6b7b2fda99994f636ede0613840ad2189ba0",
      revision: "1",
      plan_fingerprint: "3a1af363f7fad92b8429d4afe60ba833e77825ef99f90bd8d02f934cafb6d8fc",
    };
    Object.assign(h.snapshot().refund, revisions, {
      captured_plan_fingerprint: revisions.plan_fingerprint,
      source_fingerprint: "55b0ab178874eb7203ef6763a0b3999b9954e00ec2c86eaf63001ea3ed9780ea",
      reconciliation_required: false,
    });
    try {
      const preview = await previewRefundRetirement(h.io, signal());
      expect(preview.snapshot.refund).toMatchObject(revisions);
      const session = confirmRefundRetirement(h.io, preview, h.consent);
      const expected = { expected_report_revision: revisions.report_revision,
        expected_refund_revision: revisions.revision, reconcile_plan_fingerprint: revisions.plan_fingerprint };
      expect(session.progress().command).toMatchObject(expected);
      expect(h.writeCount("PATCH")).toBe(0);
      expect((await session.run(signal())).phase).toBe("EXPENSE_UNSAVED");
      const sent = vi.mocked(fetch).mock.calls.find(([, options]) => options?.method === "PATCH");
      expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({ ...expected,
        evidence_contract_version: 2, command_intent: "RETIREMENT_ONLY", movements: [],
        remove_movement_ids: ["op42"] });
      expect(h.writeCount("PATCH")).toBe(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([undefined, null])("actual parser current_outcome %s rejects preview with zero PATCH/DELETE", async outcome => {
    const h = wireHarness(); h.snapshot().refund.current_outcome = outcome;
    try {
      await expect(previewRefundRetirement(h.io, signal())).rejects.toThrow(RetirementContextError);
      // The requester sees a plain message; the technical reason stays in the error cause.
      await expect(previewRefundRetirement(h.io, signal())).rejects.toMatchObject({ message: RETIREMENT_RECHECK_MESSAGE, cause: "current settlement outcome not exposed" });
      expect(h.writeCount("PATCH")).toBe(0); expect(h.writeCount("DELETE")).toBe(0);
    } finally { vi.unstubAllGlobals(); }
  });
  it.each([true, false])("fresh missing outcome after valid RETURN preview blocks linked=%s before any mutation", async linked => {
    const h = wireHarness(linked);
    try {
      const preview = await previewRefundRetirement(h.io, signal());
      expect(preview.snapshot.refund.current_outcome).toBe("RETURN");
      const session = confirmRefundRetirement(h.io, preview, h.consent);
      delete h.snapshot().refund.current_outcome;
      expect(await session.run(signal())).toMatchObject({ phase: "BLOCKED", error: expect.any(RetirementContextError) });
      expect(h.writeCount("PATCH")).toBe(0); expect(h.writeCount("DELETE")).toBe(0);
    } finally { vi.unstubAllGlobals(); }
  });
  it("fresh null after committed retirement stops before DELETE and resumes without a second PATCH", async () => {
    const h = wireHarness();
    try {
      const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
      // La respuesta PATCH se confirma; la siguiente lectura pierde el dato aditivo.
      const transport = fetch;
      vi.stubGlobal("fetch", async (input: RequestInfo | URL, options?: RequestInit) => {
        const response = await transport(input, options);
        if (options?.method === "PATCH") h.snapshot().refund.current_outcome = null;
        return response;
      });
      expect(await session.run(signal())).toMatchObject({ phase: "BLOCKED", receiptKnown: true,
        deletedDocumentIds: [], pendingDocumentIds: ["proof"], error: expect.any(RetirementContextError) });
      expect(h.snapshot().refund.movements).toEqual([]); expect(session.continuation()).toBeNull();
      expect(h.writeCount("PATCH")).toBe(1); expect(h.writeCount("DELETE")).toBe(0);
      h.snapshot().refund.current_outcome = "RETURN";
      expect((await session.resume("VERIFY", signal())).phase).toBe("VERIFYING");
      expect(h.writeCount("DELETE")).toBe(0);
      expect((await session.resume("RETRY_VERIFIED_DELETE", signal())).phase).toBe("EXPENSE_UNSAVED");
      expect(h.writeCount("PATCH")).toBe(1); expect(h.writeCount("DELETE")).toBe(1);
    } finally { vi.unstubAllGlobals(); }
  });
  it("captures full v2 payload; PATCH → fresh GET → DELETE → inactive GET, retaining expense proof", async () => {
    const h = harness(); const p = await previewRefundRetirement(h.io, signal());
    expect(p.movements[0]).toMatchObject({ actual_amount: "42.00", splits: [{ justification: "Nota fuente" }] });
    expect(p.documents.map(d => d.id)).toEqual(["proof"]);
    const session = confirmRefundRetirement(h.io, p, h.consent);
    const result = await session.run(signal());
    expect(result.phase).toBe("EXPENSE_UNSAVED");
    expect(h.trace).toEqual(["GET", "GET", "PATCH", "GET", "DELETE:proof", "GET"]);
    expect(result.command).toEqual({ evidence_contract_version: 2, command_intent: "RETIREMENT_ONLY", movements: [], remove_movement_ids: ["op42"],
      retirement_confirmations: [{ movement_id: "op42", reason: h.consent.reason, confirmed_not_bank_transfer: true }], reconcile_plan_fingerprint: "b".repeat(64),
      expected_report_revision: "a".repeat(64), expected_refund_revision: "1", idempotency_key: "stable-key" });
    expect(h.snapshot().documents.map(d => d.id)).toEqual(["diagram", "payment", "extra"]);
    expect(session.continuation()).toMatchObject({ rootId: "root", cascadeConfirmed: true });
    await session.run(signal()); expect(h.io.patch).toHaveBeenCalledTimes(1); expect(h.io.deleteDocument).toHaveBeenCalledTimes(1);
  });
  it.each([{ confirmed: false }, { confirmed_not_bank_transfer: false }, { reason: " " }, { reason: "a".repeat(1001) }, { documentIds: [] }, { movementIds: [] }])("incomplete/cancelled consent %j mutates nothing", async change => {
    const h = harness(); const p = await previewRefundRetirement(h.io, signal());
    expect(() => confirmRefundRetirement(h.io, p, { ...h.consent, ...change })).toThrow();
    expect(h.io.patch).not.toHaveBeenCalled(); expect(h.io.deleteDocument).not.toHaveBeenCalled();
  });
  it("no root/unlinked skips financial PATCH and never creates a root", async () => {
    const h = harness(false); const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect((await session.run(signal())).phase).toBe("EXPENSE_UNSAVED"); expect(h.io.patch).not.toHaveBeenCalled();
    expect(session.continuation()?.rootId).toBeNull();
  });
  it.each([new Error("network"), new ApiRequestError(409, { message: "stale", code: "GLOBAL_REFUND_PLAN_CHANGED" } as never)])("retirement failure never deletes", async error => {
    const h = harness(); vi.mocked(h.io.patch).mockRejectedValue(error);
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    const result = await session.run(signal()); expect(result.phase).toBe(error instanceof ApiRequestError ? "BLOCKED" : "UNKNOWN_COMMIT");
    expect(h.io.deleteDocument).not.toHaveBeenCalled(); expect(result.command?.idempotency_key).toBe("stable-key");
  });
  it("unknown commit verifies only; explicit replay keeps identical bytes and key", async () => {
    const h = harness(); const patch = h.io.patch;
    vi.mocked(h.io.patch).mockImplementationOnce(async (id, body, sig) => { await patchOriginal(id, body, sig); throw new Error("lost receipt"); });
    // La implementación original se captura antes de sustituirla, sin invocar HTTP.
    async function patchOriginal(...args: Parameters<typeof patch>) {
      h.snapshot().refund = { ...h.snapshot().refund, revision: "2", movements: [], registered: "0.00", pending: "42.00", captured_plan_fingerprint: args[1].reconcile_plan_fingerprint! };
      return { revision: args[1].expected_refund_revision };
    }
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect((await session.run(signal())).phase).toBe("UNKNOWN_COMMIT");
    await session.resume("VERIFY", signal()); expect(h.io.deleteDocument).not.toHaveBeenCalled();
    vi.mocked(h.io.patch).mockResolvedValue({ revision: "2" });
    expect((await session.resume("REPLAY_IDENTICAL", signal())).phase).toBe("EXPENSE_UNSAVED");
    expect(vi.mocked(h.io.patch).mock.calls[0][1]).toEqual(vi.mocked(h.io.patch).mock.calls[1][1]);
  });
  it("partial file failure retains progress/key and never repeats known retirement/deletion", async () => {
    const h = harness(true, true); const original = vi.mocked(h.io.deleteDocument).getMockImplementation()!;
    vi.mocked(h.io.deleteDocument).mockImplementation(async (...args) => {
      if (args[1] === "unlinked") throw new ApiRequestError(409, { message: "blocked" } as never);
      await original(...args);
    });
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect(await session.run(signal())).toMatchObject({ phase: "BLOCKED", deletedDocumentIds: ["proof"], pendingDocumentIds: ["unlinked"] });
    vi.mocked(h.io.deleteDocument).mockImplementation(original);
    expect((await session.resume("VERIFY", signal())).phase).toBe("VERIFYING");
    expect((await session.resume("RETRY_VERIFIED_DELETE", signal())).phase).toBe("EXPENSE_UNSAVED");
    expect(h.io.patch).toHaveBeenCalledTimes(1);
    expect(vi.mocked(h.io.deleteDocument).mock.calls.filter(call => call[1] === "proof")).toHaveLength(1);
  });
  it("unknown DELETE only completes after GET proves inactive", async () => {
    const h = harness(false); vi.mocked(h.io.deleteDocument).mockImplementation(async (_r, id) => {
      h.snapshot().documents = h.snapshot().documents.filter(d => d.id !== id); throw new Error("lost response");
    });
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect(await session.run(signal())).toMatchObject({ phase: "EXPENSE_UNSAVED", deletedDocumentIds: ["proof"] });
    expect(h.io.deleteDocument).toHaveBeenCalledTimes(1);
  });
  it.each(["actor", "revision", "new-operation"])("blocks stale preview: %s", async change => {
    const h = harness(); const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    if (change === "actor") h.context({ actorId: "other" });
    if (change === "revision") h.snapshot().refund.revision = "8";
    if (change === "new-operation") h.snapshot().refund.movements.push({ ...h.snapshot().refund.movements[0], id: "new" });
    expect((await session.run(signal())).phase).toBe("BLOCKED"); expect(h.io.patch).not.toHaveBeenCalled(); expect(h.io.deleteDocument).not.toHaveBeenCalled();
  });
  it("previews GLOBAL + SPECIFIC + unlinked without adopting foreign/extra/fiscal documents", async () => {
    const h = harness(true, true);
    h.snapshot().refund.movements[0].document_ids.push("unlinked");
    h.snapshot().refund.movements[0].document_coverage!.push({ document_id: "unlinked", scope: "GLOBAL", source_allocation_ids: [] });
    const p = await previewRefundRetirement(h.io, signal()); expect(p.documents.map(d => d.id)).toEqual(["proof", "unlinked"]);
    expect(p.movements[0].document_coverage?.map(c => c.scope)).toEqual(["SPECIFIC", "GLOBAL"]);
    h.snapshot().documents[0].payment_request_id = "foreign";
    await expect(previewRefundRetirement(h.io, signal())).rejects.toThrow();
  });
  it("unreadable and stale asynchronous context fail closed", async () => {
    const h = harness(); vi.mocked(h.io.read).mockImplementationOnce(async () => { h.context({ epoch: "new" }); return h.snapshot(); });
    await expect(previewRefundRetirement(h.io, signal())).rejects.toThrow();
    vi.mocked(h.io.read).mockRejectedValue(new Error("unreadable")); await expect(previewRefundRetirement(h.io, signal())).rejects.toThrow();
    expect(h.io.patch).not.toHaveBeenCalled();
  });
  it.each(["EXACT", "EXCESS"])("after explicit expense Save reconciles empty stale root with fresh normal command: %s", async outcome => {
    const h = harness(); const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    await session.run(signal()); const intent = session.continuation()!;
    h.snapshot().refund = { ...h.snapshot().refund, required: "0.00", pending: "0.00", reconciliation_required: true,
      plan_fingerprint: "d".repeat(64), captured_plan_fingerprint: "b".repeat(64), report_revision: "e".repeat(64) };
    h.snapshot().refund.current_outcome = outcome as "EXACT" | "EXCESS";
    vi.mocked(h.io.newKey).mockReturnValue("new-save-key");
    expect((await reconcileEmptyRootAfterExpenseSave(h.io, intent, false, signal())).phase).toBe("BLOCKED");
    const result = await reconcileEmptyRootAfterExpenseSave(h.io, intent, true, signal());
    expect(result.phase).toBe("RECONCILED"); expect(result.command).toEqual({ evidence_contract_version: 2, movements: [], remove_movement_ids: [],
      expected_report_revision: "e".repeat(64), expected_refund_revision: "2", reconcile_plan_fingerprint: "d".repeat(64), idempotency_key: "new-save-key" });
    expect(result.current?.refund.can_send).toBe(false); expect(h.io.patch).toHaveBeenCalledTimes(2);
  });
  it("refresh recovery requires contextual confirmation and known authoritative no-return outcome", async () => {
    const h = harness(false); h.snapshot().documents = []; h.snapshot().refund = { ...h.snapshot().refund, refund_id: "root", required: "0.00", pending: "0.00", reconciliation_required: true };
    await expect(confirmEmptyRootResume(h.io, false, signal())).rejects.toThrow();
    await expect(confirmEmptyRootResume(h.io, true, signal())).rejects.toThrow();
    h.snapshot().refund.current_outcome = "EXACT";
    expect(await confirmEmptyRootResume(h.io, true, signal())).toMatchObject({ rootId: "root", cascadeConfirmed: true });
    expect(h.io.patch).not.toHaveBeenCalled();
  });
  it.each([undefined, null, "RETURN"] as const)("fresh current_outcome %s blocks even when history says EXACT", async outcome => {
    const h = harness(false); h.snapshot().documents = [];
    h.snapshot().refund = { ...h.snapshot().refund, refund_id: "root", required: "0.00", pending: "0.00", reconciliation_required: true, current_outcome: outcome };
    h.snapshot().settlement.rexan!.outcome = "EXACT";
    await expect(confirmEmptyRootResume(h.io, true, signal())).rejects.toThrow();
    expect(h.io.patch).not.toHaveBeenCalled();
  });
  it("no-root post-save skips PATCH; changed source or reappeared operation blocks", async () => {
    const h = harness(false); const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    await session.run(signal()); const intent = session.continuation()!;
    h.snapshot().refund.required = "0.00"; h.snapshot().refund.pending = "0.00"; h.snapshot().refund.current_outcome = "EXACT";
    expect((await reconcileEmptyRootAfterExpenseSave(h.io, intent, true, signal())).phase).toBe("SKIPPED");
    h.snapshot().refund.sources[0].origin_execution_id = "changed";
    expect((await reconcileEmptyRootAfterExpenseSave(h.io, intent, true, signal())).phase).toBe("BLOCKED");
    expect(h.io.patch).not.toHaveBeenCalled();
  });
  it("v1 linked root uses current v2 write capability without conversion or fabricated notes", async () => {
    const h = harness(); h.snapshot().refund.evidence_contract_version = 1;
    delete h.snapshot().refund.movements[0].document_coverage;
    delete h.snapshot().refund.movements[0].splits[0].justification;
    delete h.snapshot().refund.movements[0].splits[0].justification_inherited;
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect((await session.run(signal())).phase).toBe("EXPENSE_UNSAVED");
    expect(session.progress().command?.evidence_contract_version).toBe(2);
    expect(session.progress().command).not.toHaveProperty("legacy_conversion");
  });
  it("does not silently add a second operation to consent", async () => {
    const h = harness(true, true);
    h.snapshot().refund.movements.push({ ...h.snapshot().refund.movements[0], id: "op2", document_ids: ["unlinked"],
      document_coverage: [{ document_id: "unlinked", scope: "GLOBAL", source_allocation_ids: [] }] });
    const p = await previewRefundRetirement(h.io, signal()); expect(p.movements).toHaveLength(2);
    expect(() => confirmRefundRetirement(h.io, p, h.consent)).toThrow(); expect(h.io.patch).not.toHaveBeenCalled();
  });
  it("current capability and GIOF/non-owner contexts cannot authorize retirement", async () => {
    const h = harness(); const p = await previewRefundRetirement(h.io, signal()); const session = confirmRefundRetirement(h.io, p, h.consent);
    h.snapshot().refund.evidence_capability!.writable_versions = [];
    expect((await session.run(signal())).phase).toBe("BLOCKED"); expect(h.io.patch).not.toHaveBeenCalled();
    h.context({ role: "GIOF_GESTOR", actorId: "giof-1" }); await expect(previewRefundRetirement(h.io, signal())).rejects.toThrow();
    h.context({ role: "SOLICITANTE_EPE", actorId: "other" }); await expect(previewRefundRetirement(h.io, signal())).rejects.toThrow();
  });
  it.each(["ADMIN_SISTEMA", "AUDITOR_DIRECCION"])("%s cannot retire proofs on a REXAN it does not own", async role => {
    const h = harness();
    h.context({ role, actorId: "oversight-1" });
    await expect(previewRefundRetirement(h.io, signal())).rejects.toThrow(RetirementContextError);
    expect(h.io.patch).not.toHaveBeenCalled(); expect(h.io.deleteDocument).not.toHaveBeenCalled();
  });
  it("an owner ADMIN keeps retiring proofs on its own REXAN", async () => {
    const h = harness();
    h.context({ role: "ADMIN_SISTEMA" });
    await expect(previewRefundRetirement(h.io, signal())).resolves.toBeTruthy();
  });
  it("unknown DELETE still active is not marked complete or automatically repeated", async () => {
    const h = harness(false); vi.mocked(h.io.deleteDocument).mockRejectedValue(new Error("network"));
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    expect(await session.run(signal())).toMatchObject({ phase: "UNKNOWN_COMMIT", deletedDocumentIds: [], pendingDocumentIds: ["proof"] });
    await session.resume("VERIFY", signal()); expect(h.io.deleteDocument).toHaveBeenCalledTimes(1);
    vi.mocked(h.io.deleteDocument).mockImplementation(async (_r, id) => { h.snapshot().documents = h.snapshot().documents.filter(d => d.id !== id); });
    expect((await session.resume("RETRY_VERIFIED_DELETE", signal())).phase).toBe("EXPENSE_UNSAVED");
    expect(h.io.patch).not.toHaveBeenCalled();
  });
  it("explicitly adopted ALLOCATION proof remains deletable after its operation is retired", async () => {
    const h = harness(); h.snapshot().documents[0].scope_type = "ALLOCATION";
    h.snapshot().documents[0].request_allocation_id = "legacy-allocation";
    const p = await previewRefundRetirement(h.io, signal()); expect(p.documents.map(d => d.id)).toEqual(["proof"]);
    expect((await confirmRefundRetirement(h.io, p, h.consent).run(signal())).phase).toBe("EXPENSE_UNSAVED");
  });
  it("post-save unknown commit retains a normal command for explicit identical replay", async () => {
    const h = harness(false); h.snapshot().documents = []; h.snapshot().refund = { ...h.snapshot().refund, refund_id: "root", required: "0.00", pending: "0.00", reconciliation_required: true };
    h.snapshot().refund.current_outcome = "EXACT";
    const intent = await confirmEmptyRootResume(h.io, true, signal());
    const original = vi.mocked(h.io.patch).getMockImplementation()!;
    vi.mocked(h.io.patch).mockImplementationOnce(async (...args) => { await original(...args); throw new Error("lost receipt"); });
    const result = await reconcileEmptyRootAfterExpenseSave(h.io, intent, true, signal());
    expect(result.phase).toBe("UNKNOWN_COMMIT");
    vi.mocked(h.io.patch).mockResolvedValue({ revision: "1" });
    const replay = await reconcileEmptyRootAfterExpenseSave(h.io, intent, true, signal(), result.command!);
    expect(replay.phase).toBe("RECONCILED");
    expect(vi.mocked(h.io.patch).mock.calls[0][1]).toEqual(vi.mocked(h.io.patch).mock.calls[1][1]);
    expect(h.io.newKey).toHaveBeenCalledTimes(1);
  });
  it("reappeared operation after user Save blocks reconciliation without another write", async () => {
    const h = harness(); const operation = structuredClone(h.snapshot().refund.movements[0]);
    const session = confirmRefundRetirement(h.io, await previewRefundRetirement(h.io, signal()), h.consent);
    await session.run(signal()); h.snapshot().refund.movements = [operation];
    const result = await reconcileEmptyRootAfterExpenseSave(h.io, session.continuation()!, true, signal());
    expect(result.phase).toBe("BLOCKED"); expect(h.io.patch).toHaveBeenCalledTimes(1);
  });
  it("real API wrappers parse GET and serialize retirement fields on a mocked fetch transport", async () => {
    const h = harness(); const writes: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const s = h.snapshot();
      if (options?.method === "PATCH") {
        const body = JSON.parse(String(options.body)); writes.push(body);
        await h.io.patch("request", body, signal());
        return new Response(JSON.stringify({ data: { revision: "2" } }), { status: 200 });
      }
      if (options?.method === "DELETE") {
        await h.io.deleteDocument("request", path.split("/").at(-1)!, signal());
        return new Response(null, { status: 204 });
      }
      const data = path.endsWith("/refunds") ? s.refund : path.endsWith("/documents") ? s.documents
        : path.endsWith("/settlement-context") ? s.settlement : s.report;
      return new Response(JSON.stringify({ data }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const io: RetirementIO = { ...retirementApi, currentContext: h.io.currentContext, newKey: () => "wire-key" };
      const session = confirmRefundRetirement(io, await previewRefundRetirement(io, signal()), h.consent);
      expect((await session.run(signal())).phase).toBe("EXPENSE_UNSAVED");
      expect(writes).toEqual([expect.objectContaining({ command_intent: "RETIREMENT_ONLY", retirement_confirmations: [expect.objectContaining({ confirmed_not_bank_transfer: true })], idempotency_key: "wire-key" })]);
      expect(fetchMock.mock.calls.filter(call => call[1]?.method === "PATCH")).toHaveLength(1);
    } finally { vi.unstubAllGlobals(); }
  });
});
