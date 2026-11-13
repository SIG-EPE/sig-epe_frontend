/** Contrato público GET actual. No representa un PaymentRequest FULL. */
export interface GlobalRefundSplit {
  source_allocation_id: string;
  origin_execution_id: string;
  amount: string;
  amount_pen: string;
  justification?: string | null;
  justification_inherited?: boolean;
}

export interface GlobalRefundMovementRead {
  id: string;
  actual_amount: string;
  justification: string;
  document_ids: string[];
  splits: GlobalRefundSplit[];
  operation_reference: string | null;
  document_coverage?: GlobalRefundDocumentCoverage[];
}

export interface GlobalRefundSourceRead {
  source_allocation_id: string;
  origin_execution_id: string;
  budget_planning_line_id: string;
  line_code: string | null;
  resource_description: string | null;
  org_unit_id: string;
  fiscal_year: number;
  currency: string;
  original_amount: string;
  original_amount_pen: string | null;
  required_return_amount: string;
  required_return_amount_pen: string;
  registered_return_amount: string | null;
  remaining_return_amount: string | null;
}

export interface GlobalRefundMovementInput {
  id: string;
  actual_amount: string;
  justification: string;
  operation_reference?: string;
  document_ids: string[];
  splits: Pick<GlobalRefundSplit, "source_allocation_id" | "origin_execution_id" | "amount">[];
}

/** Contrato v2 preparado, NO una capacidad de escritura del servidor. */
export const REFUND_COVERAGE_SCOPE = { GLOBAL: "GLOBAL", SPECIFIC: "SPECIFIC" } as const;
export type RefundCoverageScope = (typeof REFUND_COVERAGE_SCOPE)[keyof typeof REFUND_COVERAGE_SCOPE];
export interface GlobalRefundDocumentCoverage {
  document_id: string;
  scope: RefundCoverageScope;
  source_allocation_ids: string[];
}
export interface GlobalRefundEvidenceMovementInput extends Omit<GlobalRefundMovementInput, "splits"> {
  splits: (GlobalRefundMovementInput["splits"][number] & { justification: string | null })[];
  document_coverage: GlobalRefundDocumentCoverage[];
}
export interface PatchGlobalRefundEvidenceInput extends Omit<PatchGlobalRefundInput, "movements"> {
  evidence_contract_version: 2;
  movements: GlobalRefundEvidenceMovementInput[];
  command_intent?: "RETIREMENT_ONLY";
  retirement_confirmations?: GlobalRefundRetirementConfirmation[];
}

export interface GlobalRefundRetirementConfirmation {
  movement_id: string;
  reason: string;
  confirmed_not_bank_transfer: boolean;
}

/** Solo borrador local. La ejecución evita transferir una nota a otra fuente. */
export interface RefundLineNoteDraft {
  origin_execution_id: string;
  justification: string;
}
export interface RefundEvidenceDraft {
  notes: Record<string, RefundLineNoteDraft>;
  coverage: Record<string, GlobalRefundDocumentCoverage>;
}

export interface PatchGlobalRefundInput {
  expected_report_revision: string;
  expected_refund_revision: string;
  idempotency_key: string;
  movements: GlobalRefundMovementInput[];
  remove_movement_ids: string[];
  reconcile_plan_fingerprint?: string;
  legacy_conversion?: GlobalRefundLegacyConversion;
}

/** Nombres exactos de PatchGlobalRefundDto; no existe un booleano de adopción. */
export interface GlobalRefundLegacyGroup {
  movement_id: string;
  legacy_record_ids: string[];
}

export interface GlobalRefundLegacyConversion {
  expected_snapshot_fingerprint: string;
  justification: string;
  groups: GlobalRefundLegacyGroup[];
}

export interface GlobalRefundCoherenceIssue {
  row_id: string | null;
  request_allocation_id: string;
  state: string;
  code: string;
}

export interface GlobalRefundCoherence {
  state: string;
  accepted_rows_coherent: boolean;
  rows: GlobalRefundCoherenceIssue[];
}

export const GLOBAL_REFUND_CURRENT_OUTCOME = { RETURN: "RETURN", EXACT: "EXACT", EXCESS: "EXCESS" } as const;
export interface GlobalRefundReadBase {
  /** Ausente en lectores anteriores: desconocido, nunca inferir del histórico. */
  current_outcome?: (typeof GLOBAL_REFUND_CURRENT_OUTCOME)[keyof typeof GLOBAL_REFUND_CURRENT_OUTCOME] | null;
  evidence_contract_version?: number;
  evidence_capability?: GlobalRefundEvidenceCapability;
  refund_id: string | null;
  revision: string;
  report_revision: string;
  currency: string;
  required: string;
  legacy_count: number;
  can_finalize: boolean;
  movements: GlobalRefundMovementRead[];
  plan_fingerprint: string;
  captured_plan_fingerprint: string | null;
  source_fingerprint: string | null;
  /** Aditivo para lectores anteriores; la conversión exige un hash vigente. */
  legacy_snapshot_fingerprint?: string | null;
  reconciliation_required: boolean;
  sources: GlobalRefundSourceRead[];
}

export const REFUND_STORAGE_STATE = { ABSENT: "ABSENT", READY: "READY", UNAVAILABLE: "UNAVAILABLE" } as const;
export interface GlobalRefundEvidenceCapability {
  supported_versions: number[];
  readable_versions: number[];
  writable_versions: number[];
  storage_state: (typeof REFUND_STORAGE_STATE)[keyof typeof REFUND_STORAGE_STATE];
  rollout_ready: boolean;
}

export interface GlobalRefundLegacyRead extends GlobalRefundReadBase {
  legacy_blocked: true;
  legacy_references: GlobalRefundLegacyReference[];
}

/** Ausencia en respuestas anteriores solo permite lectura, nunca conversión. */
export interface GlobalRefundLegacyReference {
  id: string;
  amount?: string;
  currency?: string;
  justification?: string;
  status?: string;
  document_id?: string | null;
  settlement_allocation_id?: string;
  source_allocation_id?: string | null;
  origin_execution_id?: string;
}

export interface GlobalRefundCurrentRead extends GlobalRefundReadBase {
  legacy_blocked: false;
  registered: string;
  pending: string;
  status: string;
  blockers: string[];
  accepted_rows_coherent: boolean;
  coherence: GlobalRefundCoherence;
  can_generate_report: boolean;
  can_send: boolean;
  export_blocker: string | null;
}

export type GlobalRefundRead = GlobalRefundLegacyRead | GlobalRefundCurrentRead;
