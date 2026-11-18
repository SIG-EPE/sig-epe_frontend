import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GlobalRefundSummary } from "@/components/requests/global-refund-summary";
import { emptyRefund, registeredRefundRead } from "@/test-utils/global-refund";
import type { GlobalRefundRead } from "@/types/global-refund";

afterEach(cleanup);

const PROVISIONAL_NOTE = "Monto provisional: se calcula solo con los comprobantes agregados al informe. Agrega los comprobantes de cada línea POA o márcala «Sin gasto en esta POA» antes de registrar la devolución.";

const incoherent = (): GlobalRefundRead => ({ ...emptyRefund(), accepted_rows_coherent: false, blockers: ["ACCEPTED_ROWS_COHERENCE_REQUIRED"],
  coherence: { state: "UNKNOWN", accepted_rows_coherent: false, rows: [] } });

function renderSummary(data: GlobalRefundRead, legacyCoverage?: unknown) {
  const editor = { context: "ctx", requestId: "request", data, canWrite: true, unavailable: false, documentsKnown: true, documents: [], legacyCoverage,
    onRefresh: vi.fn(), onReadAfterSave: vi.fn() } as never;
  render(<GlobalRefundSummary data={data} error={null} loading={false} onRefresh={vi.fn()} editor={editor} />);
}

describe("provisional general refund while the report is not coherent", () => {
  it("shows the totals with the provisional note and does not offer the distribution editor", () => {
    renderSummary(incoherent());
    expect(screen.getByText("Total por devolver")).toBeInTheDocument();
    expect(screen.getByText(PROVISIONAL_NOTE)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Guardar devolución" })).not.toBeInTheDocument();
  });

  it("behaves as before once the report is coherent", () => {
    renderSummary(emptyRefund());
    expect(screen.queryByText(PROVISIONAL_NOTE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeInTheDocument();
  });

  it("keeps a saved refund and its editor even when the report is not coherent", () => {
    renderSummary({ ...registeredRefundRead({ pending: "40.00", registered: "60.00" }), accepted_rows_coherent: false,
      coherence: { state: "UNKNOWN", accepted_rows_coherent: false, rows: [] } });
    expect(screen.queryByText(PROVISIONAL_NOTE)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar devolución" })).toBeInTheDocument();
  });

  it("keeps the line-return reconciliation path available", () => {
    renderSummary(incoherent(), [{ request_allocation_id: "line-1", line_return: { returned_amount: 10 } }]);
    expect(screen.queryByText(PROVISIONAL_NOTE)).not.toBeInTheDocument();
  });
});
