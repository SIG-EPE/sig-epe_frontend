import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthorizedDocumentPreview } from "../authorized-document-preview";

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
