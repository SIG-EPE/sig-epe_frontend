import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReturnProofUpload } from "../return-proof-upload";
import { setQueryCacheAuthNamespace } from "@/lib/query-cache";
import type { RequestDocument } from "@/types/requests";

const mocks = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@/hooks/use-requests", () => ({ useUploadRequestDocument: () => ({ uploadDocument: mocks.upload }) }));

const proof: RequestDocument = {
  id: "proof-synthetic", payment_request_id: "request-synthetic", request_allocation_id: "line-synthetic",
  scope_type: "ALLOCATION", document_category: "RETURN_PROOF", original_filename: "synthetic.png",
  safe_filename: "synthetic.png", mime_type: "image/png", size_bytes: 9, sha256_hash: "synthetic",
  storage_provider: "DRIVE", upload_status: "PERMANENT", uploaded_by_id: "actor-synthetic", created_at: "2026-01-01",
};
function deferred() {
  let resolve!: (value: RequestDocument) => void;
  const promise = new Promise<RequestDocument>((done) => { resolve = done; });
  return { promise, resolve };
}
function choose(name = "synthetic.png") {
  const file = new File(["synthetic"], name, { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Elegir constancia de devolución"), { target: { files: [file] } });
  return file;
}
function setup() {
  const onSaved = vi.fn();
  const onRefresh = vi.fn().mockResolvedValue(undefined);
  const rendered = render(<ReturnProofUpload requestId="request-synthetic" allocationId="line-synthetic" onSaved={onSaved} onRefresh={onRefresh} />);
  return { ...rendered, onSaved, onRefresh };
}

describe("ReturnProofUpload ajuste A1", () => {
  beforeEach(() => { vi.clearAllMocks(); setQueryCacheAuthNamespace("proof-session"); });

  it("retiene File y clave idempotente al reintentar un fallo sin crear registros financieros", async () => {
    mocks.upload.mockRejectedValueOnce(new Error("Fallo sintético")).mockResolvedValueOnce(proof);
    const { onSaved } = setup();
    const file = choose();
    await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Fallo sintético");
    await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(proof));
    expect(mocks.upload.mock.calls[0][1].file).toBe(file);
    expect(mocks.upload.mock.calls[1][1]).toEqual(mocks.upload.mock.calls[0][1]);
    expect(screen.getByRole("status")).toHaveTextContent("no se ha registrado una devolución");
    expect(screen.getByRole("button", { name: "Adjuntar constancia" })).toBeDisabled();
  });

  it("respuesta A no borra la elección posterior B ni permite doble envío simultáneo", async () => {
    const pending = deferred();
    mocks.upload.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ ...proof, id: "proof-b" });
    setup(); choose("a.png");
    await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    const second = choose("b.png");
    expect(screen.getByRole("button", { name: "Adjuntando constancia…" })).toBeDisabled();
    await act(async () => pending.resolve(proof));
    expect(screen.getByRole("button", { name: "Adjuntar constancia" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    expect(mocks.upload.mock.calls[1][1].file).toBe(second);
    expect(mocks.upload.mock.calls[1][1].idempotency_key).not.toBe(mocks.upload.mock.calls[0][1].idempotency_key);
  });

  it.each(["unmount", "session"])("descarta respuesta anterior al cambio de contexto %s", async (change) => {
    const pending = deferred(); mocks.upload.mockReturnValueOnce(pending.promise);
    const { onSaved, onRefresh, unmount } = setup(); choose();
    await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    if (change === "unmount") unmount(); else setQueryCacheAuthNamespace("another-session");
    await act(async () => pending.resolve(proof));
    expect(onSaved).not.toHaveBeenCalled(); expect(onRefresh).not.toHaveBeenCalled();
  });

  it("readback fallido conserva el archivo confirmado y no repite el POST", async () => {
    mocks.upload.mockResolvedValueOnce(proof);
    const { onRefresh, onSaved } = setup(); onRefresh.mockRejectedValueOnce(new Error("GET sintético"));
    choose(); await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("La constancia se guardó");
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Adjuntar constancia" })).toBeDisabled();
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });

  it("rechaza tipo no admitido y respuesta de otra solicitud", async () => {
    mocks.upload.mockResolvedValueOnce({ ...proof, payment_request_id: "foreign" });
    const { onSaved } = setup();
    fireEvent.change(screen.getByLabelText("Elegir constancia de devolución"), { target: { files: [new File(["test"], "test.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] } });
    expect(screen.getByRole("button", { name: "Adjuntar constancia" })).toBeDisabled();
    expect(mocks.upload).not.toHaveBeenCalled();
    choose(); await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No pudimos confirmar");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("C2b REQUEST no envía allocation ni purpose y conserva la clave V4 al reintentar el mismo File", async () => {
    const general = { ...proof, scope_type: "REQUEST" as const, request_allocation_id: null };
    mocks.upload.mockRejectedValueOnce(new Error("Reintento sintético")).mockResolvedValueOnce(general);
    const onSaved = vi.fn();
    render(<ReturnProofUpload requestId="request-synthetic" scope="REQUEST" onSaved={onSaved} onRefresh={async () => undefined} />);
    const file = choose();
    await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    await screen.findByText("Reintento sintético");
    await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(general));
    const input = mocks.upload.mock.calls[0][1];
    expect(input).toEqual({ file, scope_type: "REQUEST", document_category: "RETURN_PROOF", idempotency_key: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
    expect(mocks.upload.mock.calls[1][1]).toEqual(input);
  });

  it("C2b readback retry only reads documents after a confirmed REQUEST upload", async () => {
    mocks.upload.mockResolvedValue({ ...proof, scope_type: "REQUEST", request_allocation_id: null });
    const onRefresh = vi.fn().mockRejectedValueOnce(new Error("GET sintético")).mockResolvedValueOnce(undefined);
    render(<ReturnProofUpload requestId="request-synthetic" scope="REQUEST" onSaved={vi.fn()} onRefresh={onRefresh} />);
    choose(); await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    await screen.findByText(/La constancia se guardó/);
    await userEvent.click(screen.getByRole("button", { name: "Actualizar Documentos sin adjuntar de nuevo" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(onRefresh).toHaveBeenCalledTimes(2); expect(mocks.upload).toHaveBeenCalledTimes(1);
  });

  it("C2b REQUEST ignores a late upload after the child receives another request", async () => {
    const pending = deferred(); mocks.upload.mockReturnValueOnce(pending.promise);
    const onSaved = vi.fn(); const onRefresh = vi.fn();
    const view = render(<ReturnProofUpload requestId="request-synthetic" scope="REQUEST" onSaved={onSaved} onRefresh={onRefresh} />);
    choose(); await userEvent.click(screen.getByRole("button", { name: "Adjuntar constancia" }));
    view.rerender(<ReturnProofUpload requestId="request-next" scope="REQUEST" onSaved={onSaved} onRefresh={onRefresh} />);
    await act(async () => pending.resolve({ ...proof, scope_type: "REQUEST", request_allocation_id: null }));
    expect(onSaved).not.toHaveBeenCalled(); expect(onRefresh).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Adjuntar constancia" })).toBeDisabled();
  });
});
