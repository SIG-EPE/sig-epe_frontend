import type { RequestEditor } from "@/types/requests";

/** Payload editor real: sin documentos, pagos, aliases FULL ni observer hidratado. */
export function makeEditor(overrides: Partial<RequestEditor> = {}): RequestEditor {
  return {
    view: "editor", id: "editor-1", request_code: "SOL-1", sequential_number: null,
    request_type: "ADVANCE", status: "DRAFT", fiscal_year: 2026, requested_amount: "120.00",
    currency: "PEN", budget_month: 10, budget_planning_line_id: "poa-1", organizational_unit_id: "unit-1",
    concept: "Borrador editor", scheduled_rendition_at: null, related_request_id: null,
    supplier_ruc: null, supplier_name: null, supplier_document_type: null, supplier_document_number: null,
    declares_rus: null, declares_casa_de_retiro: null, uit_year_applied: null, uit_amount_applied: null,
    document_type: null, has_associated_contract: false, beneficiary_name: null,
    beneficiary_document_type: null, beneficiary_document_number: null, bank_code: null, bank_name: null,
    account_type: null, bank_account: null, bank_cci: null, notes: null, requester_id: "owner",
    requester: { id: "owner", first_name: "Persona", last_name: "Solicitante" },
    created_at: "2026-10-19T00:00:00Z", updated_at: "2026-10-19T00:00:00Z",
    fx_policy_version: null, planning_line: null, relatedRequest: null, observations: [],
    allocations: [{ id: "allocation-1", payment_request_id: "editor-1", budget_planning_line_id: "poa-1",
      amount: "120.00", currency: "PEN", budget_month: 10, fiscal_year: 2026, org_unit_id: "unit-1", sort_order: 0,
      planning_line: { id: "poa-1", line_code: "POA-1", currency: "PEN", resource_description: "Línea de prueba",
        planning_type: "ACTIVITY", unit_price: 120, quantity: 1, total_cost: 120, status: "APPROVED",
        fiscal_year: { id: "year-1", year: 2026 }, org_unit: { id: "unit-1", name: "Unidad" },
        category: null, program: null, action: null, territory: null, funding_sources: [] } }],
    ...overrides,
  };
}
