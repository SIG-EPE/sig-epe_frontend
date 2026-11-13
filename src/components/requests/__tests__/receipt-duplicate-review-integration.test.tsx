import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestDocumentsCard } from "@/components/requests/request-documents-card";
import { ROLE_CODE } from "@/lib/constants";
import { bindGiofLeaseCredential, clearGiofLeaseCredentials } from "@/lib/giof-work-lease-session";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import type { AuthUser } from "@/types/auth";
import type { PaymentRequest, RequestDocument, RequestReceiptReview } from "@/types/requests";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const root = "/requests/source-request/receipts/source-receipt";
const decisionSnapshot = "b".repeat(64);
const openSnapshot = "a".repeat(64);
const request = { id: "source-request", request_type: "REIMBURSEMENT", status: "DRAFT", requester_id: "actor", fiscal_year: 2026, currency: "PEN", requested_amount: 120 } as PaymentRequest;
const sourceDocument = { id: "source-document", payment_request_id: request.id, document_category: "RECEIPT", safe_filename: "source.pdf", original_filename: "source.pdf", mime_type: "application/pdf", size_bytes: 50, upload_status: "PERMANENT", drive_web_url: "https://drive.google.com/file/d/source/view" } as RequestDocument;
const review = {
  receipt: { id: "source-receipt", request_id: request.id, document_id: sourceDocument.id, receipt_type: "INVOICE", issuer_document_type: "RUC", issuer_document_number: "20123456789", issuer_name: "Supplier", series: "F001", number: "1", issue_date: "2026-10-01", amount: 120, currency: "PEN", duplicate_status: "POSSIBLE_DUPLICATE", ocr_status: "SUCCESS", confirmed_at: null },
  latest_extraction: null, candidate_open_snapshot: openSnapshot,
  duplicate_review_snapshot: decisionSnapshot, can_resolve_duplicate: true,
  duplicate_candidates: [{ receipt_id: "candidate-receipt", request_id: "candidate-request", document_id: "candidate-document", issuer_document_number: "20123456789", series: "F001", number: "1", issue_date: "2026-10-01", amount: 120 }],
} as RequestReceiptReview;

function json(data: unknown) {
  return new Response(JSON.stringify({ data }), { headers: { "Content-Type": "application/json" } });
}

function server(
  initial = review,
  mutation?: () => Promise<Response>,
  listWithoutReviewAuthority = false,
  correctionMutation?: () => Promise<Response>,
  document = sourceDocument,
  previewResponse?: () => Promise<Response>,
) {
  let current = structuredClone(initial);
  const calls: { path: string; init?: RequestInit }[] = [];
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname + url.search;
    calls.push({ path, init });
    if (path === `/requests/${request.id}/documents/${document.id}/preview`) {
      return previewResponse ? previewResponse() : new Response("%PDF-1.4\nSOURCE\n%%EOF", {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="source.pdf"' },
      });
    }
    if (path === root && (!init?.method || init.method === "GET")) return json(current);
    if (path === `${root}/duplicate-review`) {
      if (mutation) return mutation();
      const body = JSON.parse(String(init?.body)) as { action: "NOT_DUPLICATE" | "DUPLICATE_CONFIRMED"; reason: string };
      current = { ...current, receipt: { ...current.receipt, duplicate_status: body.action === "NOT_DUPLICATE" ? "NOT_DUPLICATE_REVIEWED" : "DUPLICATE_CONFIRMED", confirmed_at: null }, can_resolve_duplicate: false,
        duplicate_resolution: { ...body, actor_id: "actor", actor_role: ROLE_CODE.GIOF_GESTOR, decided_at: "2026-10-06T12:00:00Z", fresh: true } };
      return json(current);
    }
    if (path === `${root}/confirm`) {
      current = { ...current, receipt: { ...current.receipt, confirmed_at: "2026-10-06T12:10:00Z", confirmed_by_id: "actor" } };
      return json(current);
    }
    if (path === root && init?.method === "PATCH") {
      if (correctionMutation) return correctionMutation();
      const correction = JSON.parse(String(init.body));
      current = initial.duplicate_classification_reason === "INCOMPLETE_EXTRACTION"
        ? { ...initial, receipt: { ...initial.receipt, ...correction, duplicate_status: "UNIQUE", ocr_status: "SUCCESS" },
          duplicate_classification_reason: null, duplicate_review_snapshot: undefined, can_resolve_duplicate: false }
        : { ...review, receipt: { ...review.receipt, ...correction }, duplicate_resolution: undefined, duplicate_review_snapshot: "c".repeat(64) };
      return json(current);
    }
    if (path === `${root}/retry-ocr`) {
      current = { ...review, receipt: { ...review.receipt, confirmed_at: null }, duplicate_resolution: undefined };
      return json(current);
    }
    if (path.startsWith(`${root}/candidates/`)) return new Response("%PDF-1.4\nCANDIDATE\n%%EOF", { headers: { "Content-Type": "application/pdf" } });
    if (path === `/requests/${request.id}/receipts`) {
      const listReview = listWithoutReviewAuthority
        ? { ...current, duplicate_review_snapshot: undefined, can_resolve_duplicate: undefined, duplicate_resolution: undefined }
        : current;
      return json([listReview]);
    }
    if (path === `/requests/${request.id}/documents`) return json([document]);
    throw new Error(`Unexpected fixture route: ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, setCurrent: (next: RequestReceiptReview) => { current = next; } };
}

async function openReview() {
  render(<RequestDocumentsCard request={request} />);
  fireEvent.click(await screen.findByRole("button", { name: "Revisar duplicado" }));
  return screen.getByRole("dialog");
}

async function enterReason(value = "  Facturas distintas verificadas  ") {
  fireEvent.change(await screen.findByLabelText("Motivo de la decisión"), { target: { value } });
}

describe("duplicate decision through existing dialog, real hook and API wrapper", () => {
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { value: vi.fn(), configurable: true });
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
    clearQueryCache();
    clearGiofLeaseCredentials();
    useAuthStore.setState({ user: { id: "actor", role: { code: ROLE_CODE.GIOF_GESTOR } } as AuthUser, accessToken: "fixture-token", isLoading: false });
    bindGiofLeaseCredential({
      requestId: request.id,
      pool: "REQUEST",
      assignmentVersion: "version-7",
      ownerId: "actor",
      token: "lease-token",
      expiresAt: "2099-01-01T00:00:00Z",
      ttlSeconds: 300,
      heartbeatIntervalSeconds: 30,
      heartbeatAt: "2026-10-06T12:00:00Z",
    });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:comparison") });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); clearQueryCache(); clearGiofLeaseCredentials(); useAuthStore.getState().clearAuth(); });

  it.each(["application/pdf", "image/jpeg", "image/png"])("loads current %s through the actual authenticated document route in the real modal", async (mime) => {
    const fixture = server(review, undefined, false, undefined, sourceDocument, async () => new Response("synthetic-current-bytes", {
      headers: { "Content-Type": `${mime}; charset=binary`, "Content-Disposition": 'inline; filename="source.pdf"' },
    }));
    await openReview();
    const preview = mime === "application/pdf"
      ? await screen.findByTitle("Vista del documento actual")
      : await screen.findByAltText("Documento actual");
    expect(preview).toHaveAttribute("src", "blob:comparison");
    const path = `/requests/${request.id}/documents/${sourceDocument.id}/preview`;
    const downloads = fixture.calls.filter(call => call.path === path);
    expect(downloads).toHaveLength(1);
    expect(downloads[0].init).toMatchObject({ method: "GET", cache: "no-store", credentials: "include", signal: expect.any(AbortSignal) });
    const headers = new Headers(downloads[0].init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer fixture-token");
    expect(headers.has("x-giof-lease-token")).toBe(false);
    expect(headers.has("x-giof-assignment-version")).toBe(false);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(blob.type).toBe(mime);
    expect(await blob.text()).toBe("synthetic-current-bytes");
    expect(fixture.calls.some(call => /candidates|drive\.google|fixture-token|snapshot|\?/.test(call.path))).toBe(false);
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Edición conservada" } });
    act(() => useAuthStore.setState({ accessToken: "rotated-token" }));
    expect(screen.getByLabelText("Proveedor")).toHaveValue("Edición conservada");
    expect(fixture.calls.filter(call => call.path === path)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(downloads[0].init?.signal?.aborted).toBe(true);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:comparison");
  });

  it.each([403, 404, 200])("keeps the correction form on current-document permission/invalid MIME response %s", async (status) => {
    server(review, undefined, false, undefined, sourceDocument, async () => new Response(
      status === 200 ? "<html>private details</html>" : JSON.stringify({ message: "private provider details" }),
      { status, headers: { "Content-Type": status === 200 ? "text/html" : "application/json" } },
    ));
    await openReview();
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Conservado" } });
    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent("private");
    expect(screen.getByLabelText("Proveedor")).toHaveValue("Conservado");
    expect(screen.getByRole("button", { name: "Guardar corrección" })).toBeEnabled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("posts exact SOURCE route, trimmed reason, review token and existing lease; requires separate fresh confirmation", async () => {
    const { calls } = server();
    await openReview();
    await enterReason();
    fireEvent.click(screen.getByRole("button", { name: "No es duplicado" }));
    await within(screen.getByRole("dialog")).findByText(/La decisión no aprueba/);
    const post = calls.find((call) => call.path === `${root}/duplicate-review`)!;
    expect(JSON.parse(String(post.init?.body))).toEqual({ action: "NOT_DUPLICATE", reason: "Facturas distintas verificadas", snapshot: decisionSnapshot });
    expect(post.init?.method).toBe("POST");
    const headers = new Headers(post.init?.headers);
    expect(headers.get("Authorization")).toBe("Bearer fixture-token");
    expect(headers.get("x-giof-assignment-version")).toBe("version-7");
    expect(headers.get("x-giof-lease-token")).toBe("lease-token");
    expect(calls.filter((call) => call.path.endsWith("/confirm"))).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar datos" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar comprobante" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls.filter((call) => call.path === `${root}/confirm`)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ver documento source.pdf/ })).toHaveAttribute("href", sourceDocument.drive_web_url);
    expect(calls.some((call) => call.init?.method === "DELETE")).toBe(false);
  });

  it.each([ROLE_CODE.GIOF_GESTOR, ROLE_CODE.SOLICITANTE_EPE])("omits duplicate panel for complete UNIQUE with no matches (%s)", async (role) => {
    useAuthStore.setState({ user: { id: "actor", role: { code: role } } as AuthUser });
    const { calls } = server({ ...review, receipt: { ...review.receipt, duplicate_status: "UNIQUE", issuer_document_type: "RUC" },
      duplicate_candidates: [], duplicate_classification_reason: null, can_resolve_duplicate: false });
    render(<RequestDocumentsCard request={request} />);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
    expect(screen.queryByRole("region", { name: "Revisión de duplicado" })).not.toBeInTheDocument();
    expect(screen.queryByText("Sin autorización vigente para resolver el duplicado.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actualizar revisión de duplicado" })).not.toBeInTheDocument();
    expect(calls.some((call) => call.path === root)).toBe(false);
  });

  it.each([ROLE_CODE.GIOF_GESTOR, ROLE_CODE.SOLICITANTE_EPE])("keeps upload type readonly and repairs missing issuer explicitly before separate confirmation (%s)", async (role) => {
    useAuthStore.setState({ user: { id: "actor", role: { code: role } } as AuthUser });
    const initial: RequestReceiptReview = { ...review, receipt: { ...review.receipt, issuer_document_type: null, issue_date: null, amount: null },
      duplicate_classification_reason: "INCOMPLETE_EXTRACTION", duplicate_candidates: [], can_resolve_duplicate: false };
    const fixture = server(initial, undefined, false, undefined, { ...sourceDocument, document_category: "INVOICE" });
    render(<RequestDocumentsCard request={request} />);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
    expect(screen.queryByText("Sin autorización vigente para resolver el duplicado.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Tipo de comprobante")).toHaveTextContent("Factura");
    expect(screen.queryByRole("combobox", { name: "Tipo de comprobante" })).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Tipo de documento del emisor" }));
    await user.click(screen.getByRole("option", { name: "RUC" }));
    fireEvent.change(screen.getByLabelText("Fecha del comprobante"), { target: { value: "2026-10-01" } });
    fireEvent.change(screen.getByLabelText("Total"), { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar corrección" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const patch = fixture.calls.find((call) => call.init?.method === "PATCH")!;
    expect(JSON.parse(String(patch.init?.body))).toMatchObject({ issuer_document_type: "RUC", issue_date: "2026-10-01", amount: 120,
      issuer_document_number: initial.receipt.issuer_document_number, series: initial.receipt.series, number: initial.receipt.number });
    expect(JSON.parse(String(patch.init?.body))).not.toHaveProperty("receipt_type");
    expect(JSON.parse(String(patch.init?.body))).not.toHaveProperty("document_category");
    expect(fixture.calls.some((call) => call.path.endsWith("/confirm") || call.path.endsWith("/duplicate-review"))).toBe(false);
    expect(fixture.calls.slice(fixture.calls.indexOf(patch) + 1).some((call) => call.path === `/requests/${request.id}/receipts`)).toBe(true);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
    expect(screen.getByLabelText("Tipo de comprobante")).toHaveTextContent("Factura");
    expect(screen.queryByRole("combobox", { name: "Tipo de documento del emisor" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("RUC")).toHaveValue(initial.receipt.issuer_document_number);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar datos" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar comprobante" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(fixture.calls.filter((call) => call.path.endsWith("/confirm"))).toHaveLength(1);
    expect(fixture.calls.filter((call) => call.init?.method === "PATCH")).toHaveLength(1);
  });

  it.each(["RUC", "DNI", "CE"])("preserves known issuer %s without an ordinary dropdown or classification PATCH", async (issuerType) => {
    const issuerNumber = issuerType === "DNI" ? "01234567" : issuerType === "CE" ? "AB1234" : review.receipt.issuer_document_number;
    const fixture = server({ ...review, receipt: { ...review.receipt, issuer_document_type: issuerType, issuer_document_number: issuerNumber, duplicate_status: "UNIQUE" }, duplicate_candidates: [] }, undefined, false, undefined,
      { ...sourceDocument, document_category: "SALES_RECEIPT" });
    render(<RequestDocumentsCard request={request} />);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
    expect(screen.getByLabelText("Tipo de comprobante")).toHaveTextContent("Boleta de venta");
    expect(screen.queryByRole("combobox", { name: "Tipo de documento del emisor" })).not.toBeInTheDocument();
    expect(screen.getByLabelText(issuerType)).toHaveValue(issuerNumber);
    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "Updated issuer" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar corrección" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const body = JSON.parse(String(fixture.calls.find((call) => call.init?.method === "PATCH")?.init?.body));
    expect(body).not.toHaveProperty("issuer_document_type");
    expect(body).not.toHaveProperty("receipt_type");
    expect(body).not.toHaveProperty("document_category");
    expect(body).toMatchObject({ issuer_name: "Updated issuer", issuer_document_number: issuerNumber });
  });

  it.each([["DNI", "1234567"], ["DNI", "123456789"], ["DNI", "1e234567"], ["RUC", "1234567890A"], ["CE", "AB-1234"]])(
    "blocks malformed %s correction without stripping input", async (type, number) => {
      const fixture = server({ ...review, receipt: { ...review.receipt, issuer_document_type: type }, duplicate_candidates: [] });
      render(<RequestDocumentsCard request={request} />);
      fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
      const input = screen.getByLabelText(type);
      expect(input).not.toHaveAttribute("aria-invalid", "true");
      fireEvent.change(input, { target: { value: number } });
      fireEvent.blur(input);
      expect(input).toHaveValue(number);
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByRole("button", { name: "Guardar corrección" })).toBeDisabled();
      expect(fixture.calls.some(call => call.init?.method === "PATCH")).toBe(false);
    });

  it("keeps the number on type change and reports its incompatible format", async () => {
    server({ ...review, receipt: { ...review.receipt, issuer_document_type: null }, duplicate_candidates: [] });
    render(<RequestDocumentsCard request={request} />);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox", { name: "Tipo de documento del emisor" }));
    await user.click(screen.getByRole("option", { name: "DNI" }));
    expect(screen.getByLabelText("DNI")).toHaveValue(review.receipt.issuer_document_number);
    expect(screen.getByLabelText("DNI")).toHaveAttribute("maxlength", "8");
    expect(screen.getByLabelText("DNI")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Guardar corrección" })).toBeDisabled();
  });

  it.each([null, "UNKNOWN"])("keeps missing/invalid issuer %s actionable without inferring RUC", async (issuerType) => {
    server({ ...review, receipt: { ...review.receipt, issuer_document_type: issuerType, duplicate_status: "UNIQUE" }, duplicate_candidates: [] });
    render(<RequestDocumentsCard request={request} />);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
    expect(screen.getByRole("combobox", { name: "Tipo de documento del emisor" })).toBeEnabled();
    expect(screen.getByLabelText("Documento del emisor")).toHaveValue(review.receipt.issuer_document_number);
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
  });

  it.each([
    ["RECEIPT", "OTHER", "vuelve a subirlo con la categoría correcta"],
    ["CASH_RECEIPT", "OTHER", "no se confirma como comprobante fiscal"],
    ["SALES_RECEIPT", "INVOICE", "Guarda la corrección para alinear"],
  ] as const)("explains blocked %s/%s without allowing type editing or confirmation", async (category, receiptType, message) => {
    server({ ...review, receipt: { ...review.receipt, receipt_type: receiptType, duplicate_status: "UNIQUE" }, duplicate_candidates: [] }, undefined, false, undefined,
      { ...sourceDocument, document_category: category });
    render(<RequestDocumentsCard request={request} />);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
    expect(screen.getByText(new RegExp(message))).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Tipo de comprobante" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
    if (category === "RECEIPT") expect(screen.getByText("Comprobante")).toBeInTheDocument();
  });

  it("retains true duplicate and suppresses financial confirmation without deleting the source", async () => {
    const { calls } = server();
    await openReview(); await enterReason();
    fireEvent.click(screen.getByRole("button", { name: "Duplicado confirmado" }));
    await within(screen.getByRole("dialog")).findByText("El archivo se conserva y no es evidencia financiera.");
    expect(JSON.parse(String(calls.find((call) => call.path.endsWith("/duplicate-review"))?.init?.body)).action).toBe("DUPLICATE_CONFIRMED");
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
    expect(calls.some((call) => call.init?.method === "DELETE" || call.path.endsWith("/confirm"))).toBe(false);
    expect(screen.getByRole("link", { name: /Ver documento source.pdf/ })).toHaveAttribute("href", sourceDocument.drive_web_url);
  });

  it.each(["", "short", " ".repeat(12), "x".repeat(1001)])("blocks invalid trimmed reason %j before a request", async (reason) => {
    const { calls } = server(); await openReview(); await enterReason(reason);
    const button = screen.getByRole("button", { name: "No es duplicado" });
    expect(button).toBeDisabled(); fireEvent.click(button);
    expect(calls.some((call) => call.path.endsWith("/duplicate-review"))).toBe(false);
  });

  it.each([undefined, false])("has no decision actions without explicit server can_resolve_duplicate=%s", async (flag) => {
    const { calls } = server({ ...review, can_resolve_duplicate: flag }); await openReview();
    await waitFor(() => expect(calls.some((call) => call.path === root)).toBe(true));
    expect(screen.queryByRole("button", { name: "No es duplicado" })).not.toBeInTheDocument();
  });

  it("keeps genuine typed fiscal matches visible when the server denies duplicate resolution", async () => {
    server({ ...review, duplicate_classification_reason: "FISCAL_MATCH", can_resolve_duplicate: false });
    await openReview();
    await screen.findByText("Sin autorización vigente para resolver el duplicado.");
    expect(screen.getByRole("region", { name: "Revisión de duplicado" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actualizar revisión de duplicado" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "No es duplicado" })).not.toBeInTheDocument();
  });

  it("retains ordinary corrections after an unknown PATCH result without automatic replay or confirmation", async () => {
    const { calls } = server({ ...review, receipt: { ...review.receipt, duplicate_status: "UNIQUE" },
      duplicate_candidates: [], duplicate_classification_reason: null, can_resolve_duplicate: false }, undefined, false,
    async () => new Response(JSON.stringify({ message: "Resultado desconocido" }), { status: 500 }));
    render(<RequestDocumentsCard request={request} />);
    fireEvent.click(await screen.findByRole("button", { name: /Revisar datos del comprobante/ }));
    fireEvent.change(screen.getByLabelText("Total"), { target: { value: "121" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar corrección" }));
    await screen.findByText(/Resultado desconocido/);
    expect(screen.getByLabelText("Total")).toHaveValue(121);
    expect(calls.filter((call) => call.init?.method === "PATCH")).toHaveLength(1);
    expect(calls.some((call) => call.path.endsWith("/confirm") || call.path.endsWith("/duplicate-review"))).toBe(false);
  });

  it("shows no decision affordance for non-GIOF even if a fixture advertises authority", async () => {
    useAuthStore.setState({ user: { id: "actor", role: { code: ROLE_CODE.SOLICITANTE_EPE } } as AuthUser });
    server(); render(<RequestDocumentsCard request={request} />);
    await screen.findByRole("link", { name: /Ver documento source.pdf/ });
    expect(screen.queryByRole("button", { name: "Revisar duplicado" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Revisar datos del comprobante/ }));
    expect(screen.queryByLabelText("Motivo de la decisión")).not.toBeInTheDocument();
  });

  it.each([401, 403, 409])("refreshes after %s without silently accepting or retrying POST, preserving reason for unchanged actor", async (status) => {
    const fixture = server(review, async () => {
      fixture.setCurrent({ ...review, duplicate_review_snapshot: "c".repeat(64) });
      return new Response(JSON.stringify({ message: "Revisión cambió", statusCode: status }), { status, headers: { "Content-Type": "application/json" } });
    });
    await openReview(); await enterReason("Motivo que se conserva");
    fireEvent.click(screen.getByRole("button", { name: "No es duplicado" }));
    await screen.findByRole("alert");
    await waitFor(() => expect(screen.getByLabelText("Motivo de la decisión")).toHaveValue("Motivo que se conserva"));
    expect(fixture.calls.filter((call) => call.path === root)).toHaveLength(2);
    expect(fixture.calls.filter((call) => call.path.endsWith("/duplicate-review"))).toHaveLength(1);
    expect(screen.queryByText(/La decisión no aprueba/)).not.toBeInTheDocument();
  });

  it("fails closed if refresh repeats a rejected token", async () => {
    server(review, async () => new Response(JSON.stringify({ message: "STALE" }), { status: 409 }));
    await openReview(); await enterReason(); fireEvent.click(screen.getByRole("button", { name: "No es duplicado" }));
    await screen.findByText("Sin autorización vigente para resolver el duplicado.");
    expect(screen.queryByRole("button", { name: "No es duplicado" })).not.toBeInTheDocument();
  });

  it("aborts on close and ignores a late successful mutation", async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    const { calls } = server(review, () => pending);
    await openReview(); await enterReason(); fireEvent.click(screen.getByRole("button", { name: "No es duplicado" }));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith("/duplicate-review"))).toBe(true));
    const signal = calls.find((call) => call.path.endsWith("/duplicate-review"))?.init?.signal;
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(signal?.aborted).toBe(true);
    await act(async () => { finish(json({ ...review, receipt: { ...review.receipt, duplicate_status: "NOT_DUPLICATE_REVIEWED" } })); await pending; });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Ver documento source.pdf/ })).toHaveAttribute("href", sourceDocument.drive_web_url);
  });

  it("can compare candidate bytes inside the review dialog using only the OPEN snapshot", async () => {
    const { calls } = server(); const dialog = await openReview();
    fireEvent.click(await within(dialog).findByRole("button", { name: "Ver comprobante candidato" }));
    await screen.findByTitle("Vista del comprobante candidato");
    expect(calls.some((call) => call.path === `${root}/candidates/candidate-receipt/document?snapshot=${openSnapshot}`)).toBe(true);
    expect(calls.some((call) => call.path.endsWith("/duplicate-review"))).toBe(false);
  });

  it("shows stale server summary but does not allow confirming it", async () => {
    server({ ...review, receipt: { ...review.receipt, duplicate_status: "NOT_DUPLICATE_REVIEWED" }, duplicate_resolution: { action: "NOT_DUPLICATE", reason: "Antes era distinto", actor_id: "actor", actor_role: ROLE_CODE.GIOF_GESTOR, decided_at: "2026-10-01", fresh: false } });
    render(<RequestDocumentsCard request={request} />);
    await screen.findByText(/La decisión anterior ya no está vigente/);
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
  });

  it("omits missing audit details for true duplicate without inventing an actor or reason", async () => {
    server({ ...review, receipt: { ...review.receipt, duplicate_status: "DUPLICATE_CONFIRMED" }, duplicate_resolution: undefined, can_resolve_duplicate: false });
    render(<RequestDocumentsCard request={request} />);
    await screen.findByText(/Detalle de decisión no disponible/);
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
  });

  it.each([undefined, "A".repeat(64), "abc"])("fails closed with missing/invalid review snapshot %s even with a valid OPEN token", async (snapshot) => {
    server({ ...review, duplicate_review_snapshot: snapshot });
    await openReview();
    await screen.findByText("Sin autorización vigente para resolver el duplicado.");
    expect(screen.queryByRole("button", { name: "No es duplicado" })).not.toBeInTheDocument();
  });

  it("disables decisions for unsaved fiscal edits and replaces old summary with correction response", async () => {
    server({ ...review, receipt: { ...review.receipt, duplicate_status: "NOT_DUPLICATE_REVIEWED" }, duplicate_resolution: { action: "NOT_DUPLICATE", reason: "Decisión anterior", actor_id: "actor", actor_role: ROLE_CODE.GIOF_GESTOR, decided_at: "2026-10-01", fresh: true } });
    await openReview();
    await enterReason();
    fireEvent.change(screen.getByLabelText("Total"), { target: { value: "121" } });
    expect(screen.getByRole("button", { name: "No es duplicado" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Guardar corrección" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText("Decisión anterior")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
  });

  it("replaces old decision after OCR retry with the terminal server response", async () => {
    const { calls } = server({ ...review, receipt: { ...review.receipt, ocr_status: "REQUIRES_REVIEW", duplicate_status: "NOT_DUPLICATE_REVIEWED" }, duplicate_resolution: { action: "NOT_DUPLICATE", reason: "Decisión anterior", actor_id: "actor", actor_role: ROLE_CODE.GIOF_GESTOR, decided_at: "2026-10-01", fresh: true } });
    render(<RequestDocumentsCard request={request} />);
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar lectura" }));
    await waitFor(() => expect(screen.queryByText("Decisión anterior")).not.toBeInTheDocument());
    expect(calls.filter((call) => call.path === `${root}/retry-ocr`)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Confirmar datos" })).not.toBeInTheDocument();
  });

  it("aborts on actor change and closes the private review before late authority arrives", async () => {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    const fixture = server(review, () => pending);
    await openReview();
    await enterReason("Motivo del actor anterior");
    fireEvent.click(screen.getByRole("button", { name: "No es duplicado" }));
    await waitFor(() => expect(fixture.calls.some((call) => call.path.endsWith("/duplicate-review"))).toBe(true));
    const signal = fixture.calls.find((call) => call.path.endsWith("/duplicate-review"))?.init?.signal;
    fixture.setCurrent({ ...review, can_resolve_duplicate: false });
    act(() => useAuthStore.setState({ user: { id: "other-actor", role: { code: ROLE_CODE.GIOF_GESTOR } } as AuthUser }));
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => { finish(json(review)); await pending; });
    expect(screen.queryByDisplayValue("Motivo del actor anterior")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "No es duplicado" })).not.toBeInTheDocument();
  });

  it("obtains decision authority from detail when list contains only candidate OPEN fields", async () => {
    const { calls } = server(review, undefined, true);
    await openReview();
    await enterReason();
    fireEvent.click(screen.getByRole("button", { name: "No es duplicado" }));
    await within(screen.getByRole("dialog")).findByText(/La decisión no aprueba/);
    expect(calls.filter((call) => call.path === root)).toHaveLength(1);
    const body = JSON.parse(String(calls.find((call) => call.path.endsWith("/duplicate-review"))?.init?.body));
    expect(body.snapshot).toBe(decisionSnapshot);
    expect(body.snapshot).not.toBe(openSnapshot);
  });
});
