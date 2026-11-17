import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthorizedDocumentPreview } from "../authorized-document-preview";
import { ApiRequestError } from "@/lib/api-client";

const pdf = () => ({ blob: new Blob(["synthetic"], { type: "application/pdf" }), filename: "receipt.pdf" });
beforeEach(() => {
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:private") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("loads once across field renders, labels native PDF and releases on close", async () => {
  const load = vi.fn().mockResolvedValue(pdf());
  const view = render(<AuthorizedDocumentPreview resourceKey="A" load={load} />);
  expect(await screen.findByTitle("Vista del documento actual")).toHaveAttribute("src", "blob:private");
  view.rerender(<AuthorizedDocumentPreview resourceKey="A" load={(signal) => load(signal)} />);
  expect(load).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(load.mock.calls[0][0].aborted).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:private");
});

it("aborts A, ignores late A and never displays it after switching to B", async () => {
  let finish!: (result: ReturnType<typeof pdf>) => void;
  const loadA = vi.fn((_signal: AbortSignal) => new Promise<ReturnType<typeof pdf>>((resolve) => { finish = resolve; }));
  const loadB = vi.fn().mockResolvedValue({ blob: new Blob(["B"], { type: "image/png" }), filename: null });
  const view = render(<AuthorizedDocumentPreview resourceKey="A" load={loadA} />);
  view.rerender(<AuthorizedDocumentPreview resourceKey="B" load={loadB} />);
  expect(await screen.findByAltText("Documento actual")).toBeInTheDocument();
  await act(async () => finish(pdf()));
  expect(loadA.mock.calls[0][0].aborted).toBe(true);
  expect(screen.queryByTitle("Vista del documento actual")).not.toBeInTheDocument();
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
});

it.each(["text/html", "image/svg+xml", ""])("rejects unsupported MIME %s", async (type) => {
  render(<AuthorizedDocumentPreview resourceKey="A" load={async () => ({ blob: new Blob(["synthetic"], { type }), filename: null })} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("PDF, JPEG o PNG");
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it("shows a safe error for rejected load", async () => {
  render(<AuthorizedDocumentPreview resourceKey="A" load={async () => { throw new Error("private storage details"); }} />);
  expect(await screen.findByRole("alert")).not.toHaveTextContent("private storage");
});

it("shows the format text only for an invalid document response", async () => {
  const invalid = new ApiRequestError(200, { statusCode: 200, code: "INVALID_DOCUMENT_RESPONSE", message: "Formato de comprobante no válido. Solo PDF, JPEG o PNG.",
    error: "Invalid Document Response", timestamp: "2026-11-16T00:00:00.000Z", path: "/documents/A" } as ConstructorParameters<typeof ApiRequestError>[1]);
  render(<AuthorizedDocumentPreview resourceKey="A" load={async () => { throw invalid; }} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Solo se admiten PDF, JPEG o PNG.");
  expect(screen.queryByRole("button", { name: "Reintentar" })).not.toBeInTheDocument();
});

it.each([
  ["a server error", new ApiRequestError(500, { statusCode: 500, message: "Internal server error", error: "Error", timestamp: "2026-11-16T00:00:00.000Z", path: "/documents/A" })],
  ["a network error", new TypeError("Failed to fetch")],
])("after %s says the document could not load and retries on demand", async (_kind, failure) => {
  const load = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(pdf());
  render(<AuthorizedDocumentPreview resourceKey="A" load={load} />);
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("No se pudo cargar el documento.");
  expect(alert).not.toHaveTextContent(/PDF, JPEG o PNG/);
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByTitle("Vista del documento actual")).toHaveAttribute("src", "blob:private");
  expect(load).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("revokes a broken image and offers a fallback without retaining its bytes", async () => {
  render(<AuthorizedDocumentPreview resourceKey="A" load={async () => ({ blob: new Blob(["synthetic"], { type: "image/jpeg" }), filename: null })} />);
  fireEvent.error(await screen.findByAltText("Documento actual"));
  expect(screen.getByRole("alert")).toBeInTheDocument();
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:private");
});

it("cleans StrictMode's abandoned load before publishing the active resource", async () => {
  const load = vi.fn().mockResolvedValue(pdf());
  const view = render(<StrictMode><AuthorizedDocumentPreview resourceKey="A" load={load} /></StrictMode>);
  await waitFor(() => expect(screen.getByTitle("Vista del documento actual")).toBeInTheDocument());
  expect(load.mock.calls[0][0].aborted).toBe(true);
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
});
