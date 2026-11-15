import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { RequestDocumentsCard } from "@/components/requests/request-documents-card";
import { api } from "@/lib/api-client";
import { ROLE_CODE } from "@/lib/constants";
import { clearQueryCache } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import {
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_STATUS,
  REQUEST_TYPE,
  type PaymentRequest,
  type RequestDocument,
} from "@/types/requests";

vi.mock("@/lib/api-client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    postForm: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    documentBlob: vi.fn(),
  },
  ApiRequestError: class ApiRequestError extends Error {},
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function draftRequest(): PaymentRequest {
  return {
    id: "req-1",
    request_code: "SOL-1",
    sequential_number: null,
    request_type: REQUEST_TYPE.ADVANCE,
    status: REQUEST_STATUS.DRAFT,
    fiscal_year: 2026,
    requested_amount: 100,
    currency: REQUEST_CURRENCY.PEN,
    concept: "Solicitud de prueba",
    requester_id: "user-1",
    budget_planning_line_id: null,
    budget_month: 1,
    organizational_unit_id: null,
    scheduled_rendition_at: null,
    related_request_id: null,
    supplier_ruc: null,
    supplier_name: null,
    document_type: null,
    has_associated_contract: false,
    beneficiary_name: null,
    beneficiary_document_type: null,
    beneficiary_document_number: null,
    bank_code: null,
    bank_name: null,
    account_type: null,
    bank_account: null,
    bank_cci: null,
    submitted_at: null,
    observed_at: null,
    approved_at: null,
    rejected_at: null,
    paid_at: null,
    disbursed_at: null,
    amount_disbursed: null,
    notes: null,
    created_at: "2026-05-01T10:00:00.000Z",
    updated_at: "2026-05-01T10:00:00.000Z",
  };
}

function savedOther(file: File): RequestDocument {
  return {
    id: crypto.randomUUID(),
    payment_request_id: "req-1",
    document_category: REQUEST_DOCUMENT_CATEGORY.OTHER,
    original_filename: file.name,
    safe_filename: file.name,
    mime_type: "application/pdf",
    size_bytes: file.size,
    storage_provider: "DRIVE",
    upload_status: "PERMANENT",
    created_at: "2026-05-01T10:00:00.000Z",
  } as RequestDocument;
}

describe("RequestDocumentsCard «Otro documento» title in step 2", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearQueryCache();
    Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { value: vi.fn(), configurable: true });
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { value: vi.fn(), configurable: true });
    // El solicitante es dueño del borrador (paso 2 del formulario).
    useAuthStore.setState({
      user: { id: "user-1", firstName: "Persona", lastName: "Prueba", email: null, documentNumber: "00000000",
        onboardingCompleted: true, authSource: "LOCAL", role: { code: ROLE_CODE.SOLICITANTE_EPE, name: "Solicitante" } },
      accessToken: "token",
      isLoading: false,
    });
    vi.mocked(api.get).mockResolvedValue([]);
    vi.mocked(api.postForm).mockImplementation(async (_url, body) => savedOther((body as FormData).get("file") as File));
  });

  async function chooseOther(...names: string[]) {
    const user = userEvent.setup();
    render(<RequestDocumentsCard request={draftRequest()} />);
    await user.click(screen.getByRole("combobox", { name: /categoría/i }));
    await user.click(screen.getByRole("option", { name: /otro documento/i }));
    fireEvent.change(screen.getByLabelText(/^archivo$/i), {
      target: { files: names.map((name) => new File(["pdf"], name, { type: "application/pdf" })) },
    });
    return user;
  }

  it("prefills an editable, valid title from the file name and sends it", async () => {
    const user = await chooseOther('RENDICIÓN "correo" <final>.pdf');
    const title = screen.getByRole("textbox", { name: 'Título de RENDICIÓN "correo" <final>.pdf' });
    expect(title).toHaveValue("RENDICIÓN correo final");
    expect(title).not.toHaveAttribute("aria-invalid", "true");
    await user.click(screen.getByRole("button", { name: /agregar.*cola/i }));
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(1));
    expect((vi.mocked(api.postForm).mock.calls[0][1] as FormData).get("display_name")).toBe("RENDICIÓN correo final");
  });

  it("keeps the prefilled title editable", async () => {
    const user = await chooseOther("correo.pdf");
    const title = screen.getByRole("textbox", { name: "Título de correo.pdf" });
    await user.clear(title);
    await user.type(title, "Correo de sustento");
    await user.click(screen.getByRole("button", { name: /agregar.*cola/i }));
    await user.click(screen.getByRole("button", { name: /^adjuntar$/i }));
    await waitFor(() => expect(api.postForm).toHaveBeenCalledTimes(1));
    expect((vi.mocked(api.postForm).mock.calls[0][1] as FormData).get("display_name")).toBe("Correo de sustento");
  });
});
