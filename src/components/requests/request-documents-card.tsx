"use client";
import { Skeleton } from "@/components/ui/skeleton";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  Info,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { useRequestAnnualUit } from "@/hooks/use-request-currency";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useRequestDocumentUploadQueue,
  type RequestDocumentUploadQueueController,
} from "@/hooks/use-request-document-upload-queue";
import {
  useConfirmRequestReceiptReview,
  useDeleteRequestDocument,
  useRequestDocuments,
  useRequestReceiptReviews,
  useRequestRenditionReport,
  useRetryRequestReceiptOcr,
  useResolveRequestReceiptDuplicate,
  useSupplierDocumentEvidence,
  useUpdateRequestReceiptReview,
  useUploadRequestDocument,
} from "@/hooks/use-requests";
import { ROLE_CODE, ROLE_LABELS, type RoleCode } from "@/lib/constants";
import { isGiofOperationalRole } from "@/lib/role-capabilities";
import { api, ApiRequestError } from "@/lib/api-client";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { useUploadNavigationGuard } from "@/hooks/use-upload-navigation-guard";
import {
  REQUEST_DOCUMENT_UPLOAD_BATCH_STATE,
  REQUEST_DOCUMENT_UPLOAD_FILE_STATE,
} from "@/lib/request-document-upload-queue";
import { getSafeDocumentUrl } from "@/lib/safe-url";
import { getRequiredDocumentUploadCategories } from "@/lib/request-document-policy";
import { supplierContractRecommendation, isValidPartyDocumentNumber } from "@/lib/request-supplier-policy";
import { getRequestDocumentInformation, REQUEST_DOCUMENT_INFORMATION, SUPPLIER_DOCUMENT_SUGGESTIONS } from "@/lib/request-document-information";
import { cn } from "@/lib/utils";
import {
  canManageRequestDocuments,
  formatRequestDateTime,
  formatRequestDocumentSize,
  getApiErrorMessage,
  isFetchTransportFailure,
  getRequestDocumentCategoryLabel,
  getRequestDocumentPreviewBlob,
  getRequestDocumentAccept,
  getRequestDocumentAcceptedFormatsLabel,
  getRequestDocumentBusinessDisplayName,
  getOtherDocumentBusinessMetadata,
  getRequestDocumentMimeLabel,
  getRequestDocumentPermissionMessage,
  getRequestDocumentStorageProviderLabel,
  getRequestDocumentUploadStatusLabel,
  getRequiredDocumentChecklist,
  getPlannedRequestDocumentCategories,
  REQUEST_DOCUMENT_PRESENTATION_GROUP,
  REQUEST_DOCUMENT_PRESENTATION_GROUP_LABELS,
  formatRequestCurrency,
  REQUEST_DOCUMENT_CATEGORY_OPTIONS,
  BENEFICIARY_DOCUMENT_TYPE_OPTIONS,
  getBeneficiaryDocumentHelp,
  getBeneficiaryDocumentInputMode,
  getBeneficiaryDocumentMaxLength,
  REQUEST_DOCUMENT_UPLOAD_SUCCESS_MESSAGE,
  validateRequestDocumentFile,
  validateOtherDocumentDisplayName,
  getOtherDocumentTitleFromFileName,
} from "@/lib/requests";
import { useAuthStore } from "@/stores/auth-store";
import {
  REQUEST_CURRENCY,
  REQUEST_DOCUMENT_CATEGORY,
  REQUEST_DOCUMENT_PURPOSE,
  REQUEST_DOCUMENT_SCOPE_TYPE,
  REQUEST_DOCUMENT_UPLOAD_STATUS,
  REQUEST_RECEIPT_DUPLICATE_STATUS,
  REQUEST_RECEIPT_CLASSIFICATION_REASON,
  REQUEST_RECEIPT_DUPLICATE_REVIEW_ACTION,
  type RequestReceiptDuplicateReviewAction,
  REQUEST_RECEIPT_OCR_STATUS,
  REQUEST_RECEIPT_TYPE,
  type RequestReceiptType,
  REQUEST_RENDITION_REPORT_STATUS,
  REQUEST_STATUS,
  REQUEST_TYPE,
  SUPPLIER_DOCUMENT_ACTIVITY_STATE,
  SUPPLIER_DOCUMENT_ELIGIBILITY_STATE,
  SUPPLIER_DOCUMENT_PROJECTION_REASON,
  type PaymentRequest,
  type RequestReadRequest,
  type RequestFormAllocation,
  type RequestAllocation,
  type RequestDocument,
  type RequestDocumentCategory,
  type RequiredDocumentChecklistItem,
  type RequestReceiptReview,
  type SupplierProjectedDocument,
  type UpdateRequestReceiptReviewInput,
} from "@/types/requests";
import { SettlementUploadFileRow } from "./settlement-preparation/settlement-upload-file-row";

import { RequestDocumentProvenanceBadge } from "./request-document-provenance-badge";
import { ReturnProofUpload } from "./return-proof-upload";
import { useGlobalRefund } from "@/hooks/use-global-refund";
import { globalRefundReportSource, hasKnownNoRefund } from "@/lib/global-refund";
import { fileManualBlockReason, isFileManualCategory, isFileManualEligible } from "@/lib/file-manual-expense";
import { FileManualExpenseDialog } from "./file-manual-expense-dialog";
import { getDetailManualRow, partitionDetailReports } from "@/lib/submitted-detail-documents";
import { isRenditionCollectionReady } from "@/lib/rendition-resource-availability";
import { RequestPoaSelect } from "./request-poa-select";
import { AuthorizedDocumentPreview } from "./authorized-document-preview";
import type { ApiDownloadResult } from "@/lib/api-client";
import type { ReportPresentationContext } from "@/types/workbook-preview";

import { coherentReceiptSource } from "@/lib/receipt-source-confirmation";
import { RECEIPT_DATE_WINDOW_BADGE_LABEL, getReceiptDateWindowMessage } from "@/lib/receipt-date-window";

interface RequestDocumentsCardProps {
  receiptSourceTarget?: import("@/types/requests").ReceiptSourceTarget | null;
  onReceiptSourceTargetConsumed?: () => void;
  request: RequestReadRequest;
  /** Only "giof" exposes report Drive links here; "requester" and "reader" use the report card's preview. */
  presentationContext?: ReportPresentationContext;
  // Permite inyectar el transporte autorizado en pruebas del visor.
  currentDocumentPreviewLoader?: (requestId: string, documentId: string, signal: AbortSignal) => Promise<ApiDownloadResult>;
  guidanceAllocations?: RequestAllocation[];
  backendMissingMessages?: string[];
  readOnly?: boolean;
  structuredReportLocked?: boolean;
  documents?: RequestDocument[];
  documentsLoading?: boolean;
  documentsError?: Error | null;
  documentsResource?: ReturnType<typeof useRequestDocuments>;
  receiptsResource?: ReturnType<typeof useRequestReceiptReviews>;
  reportResource?: ReturnType<typeof useRequestRenditionReport>;
  globalRefundResource?: ReturnType<typeof useGlobalRefund>;
  supplierEvidenceResource?: ReturnType<typeof useSupplierDocumentEvidence>;
  onDocumentsChanged?: () => Promise<void> | void;
  hideOptionalUploader?: boolean;
  uploadQueue?: RequestDocumentUploadQueueController;
  hideUploadQueueMonitor?: boolean;
  /** Rendition preparation step 2: receipts uploader first, then what still needs work. */
  settlementStepLayout?: boolean;
}

interface ReceiptReviewFormState {
  issuer_document_type: string;
  issuer_document_number: string;
  issuer_name: string;
  series: string;
  number: string;
  issue_date: string;
  amount: string;
  currency: string;
}

interface ReceiptCandidateViewerProps {
  review: RequestReceiptReview;
  onRefresh: () => Promise<unknown> | void;
}

interface CandidatePreview {
  url: string;
  mime: string;
  filename: string | null;
}

interface CandidatePreviewResource {
  controller: AbortController;
  url: string | null;
}

// Solo affordance de UX: el servidor vuelve a autorizar ambos comprobantes en cada lectura.
export function ReceiptCandidateViewer(props: ReceiptCandidateViewerProps) {
  const user = useAuthStore((state) => state.user);
  const role = user?.role?.code;
  const { review } = props;
  if (
    (role !== ROLE_CODE.GIOF_GESTOR && role !== ROLE_CODE.GIOF_MANAGER) ||
    !review.candidate_open_snapshot ||
    !/^[a-f0-9]{64}$/.test(review.candidate_open_snapshot) ||
    review.duplicate_candidates.length === 0
  ) {
    return null;
  }

  const identity = [
    getQueryCacheAuthNamespace(),
    user?.id,
    role,
    review.receipt.request_id,
    review.receipt.id,
    review.candidate_open_snapshot,
    ...review.duplicate_candidates.map((candidate) => candidate.receipt_id),
  ].join(":");
  return <ActiveReceiptCandidateViewer key={identity} {...props} />;
}

function ActiveReceiptCandidateViewer({
  review,
  onRefresh,
}: ReceiptCandidateViewerProps) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<CandidatePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const resource = useRef<CandidatePreviewResource | null>(null);

  function release(): void {
    resource.current?.controller.abort();
    if (resource.current?.url) URL.revokeObjectURL(resource.current.url);
    resource.current = null;
  }

  function close(): void {
    release();
    setOpen(false);
    setPreview(null);
    setError(null);
  }

  useEffect(() => {
    const namespace = getQueryCacheAuthNamespace();
    const actor = useAuthStore.getState().user;
    const unsubscribe = useAuthStore.subscribe(() => {
      const currentActor = useAuthStore.getState().user;
      if (
        getQueryCacheAuthNamespace() !== namespace ||
        !currentActor ||
        currentActor.id !== actor?.id ||
        currentActor.role?.code !== actor?.role?.code
      ) {
        close();
      }
    });
    return () => {
      unsubscribe();
      release();
    };
  }, []);

  async function showCandidate(candidateReceiptId: string): Promise<void> {
    release();
    setPreview(null);
    setError(null);
    setOpen(true);
    const controller = new AbortController();
    const current: CandidatePreviewResource = { controller, url: null };
    resource.current = current;
    const namespace = getQueryCacheAuthNamespace();
    const path = `/requests/${encodeURIComponent(review.receipt.request_id)}/receipts/${encodeURIComponent(review.receipt.id)}/candidates/${encodeURIComponent(candidateReceiptId)}/document?snapshot=${encodeURIComponent(review.candidate_open_snapshot!)}`;
    try {
      const result = await api.documentBlob(path, { signal: controller.signal });
      if (
        controller.signal.aborted ||
        resource.current !== current ||
        getQueryCacheAuthNamespace() !== namespace
      ) {
        return;
      }
      current.url = URL.createObjectURL(result.blob);
      setPreview({
        url: current.url,
        mime: result.blob.type,
        filename: result.filename,
      });
    } catch (caught) {
      if (
        controller.signal.aborted ||
        resource.current !== current ||
        getQueryCacheAuthNamespace() !== namespace
      ) {
        return;
      }
      release();
      const unavailable =
        caught instanceof ApiRequestError &&
        (caught.status === 403 || caught.status === 404);
      const message = unavailable
        ? "El comprobante candidato ya no está disponible o la revisión cambió. Actualiza la revisión e intenta nuevamente."
        : "No se pudo abrir el comprobante candidato. Solo se admiten PDF, JPEG o PNG. Intenta nuevamente.";
      setError(message);
      toast.error(message);
      if (unavailable) {
        void Promise.resolve().then(onRefresh).catch(() => undefined);
      }
    }
  }

  return (
    <>
      {review.duplicate_candidates.map((candidate, index) => (
        <div key={candidate.receipt_id} className="mt-2">
          {review.duplicate_candidates.length > 1 && <p>Candidato {index + 1}</p>}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void showCandidate(candidate.receipt_id)}
          >
            Ver comprobante candidato
          </Button>
        </div>
      ))}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value) close();
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Comprobante candidato</DialogTitle>
            <DialogDescription>
              Consulta del comprobante relacionado. Esta vista no confirma ni
              adjudica un duplicado.
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert">{error}</p>
          ) : preview ? (
            <>
              {preview.filename && (
                <p className="break-words">{preview.filename}</p>
              )}
              {preview.mime === "application/pdf" ? (
                <iframe
                  title="Vista del comprobante candidato"
                  src={preview.url}
                  className="h-[60vh] w-full"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <img
                  alt="Comprobante candidato"
                  src={preview.url}
                  className="max-h-[60vh] w-full object-contain"
                />
              )}
            </>
          ) : (
            <p role="status">Cargando comprobante candidato…</p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cerrar comprobante candidato
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Advisory only: GIOF decides; saving, confirming and reporting stay available. */
function ReceiptDateWindowNotice({ review }: { review: RequestReceiptReview }) {
  const message = getReceiptDateWindowMessage(review.date_window_warning);
  if (!message) return null;
  return (
    <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
      <Badge variant="outline" className="border-amber-400 text-amber-900 dark:text-amber-100">
        {RECEIPT_DATE_WINDOW_BADGE_LABEL}
      </Badge>
      <p className="break-words">{message}</p>
    </div>
  );
}

function ReceiptDuplicateSummary({ review }: { review: RequestReceiptReview }) {
  const decision = review.duplicate_resolution;
  if (!decision) {
    return review.receipt.duplicate_status ===
      REQUEST_RECEIPT_DUPLICATE_STATUS.DUPLICATE_CONFIRMED ? (
      <p>
        Duplicado confirmado. El archivo se conserva y no es evidencia financiera.
        Detalle de decisión no disponible.
      </p>
    ) : null;
  }
  return (
    <div className="space-y-1 text-sm">
      <p>
        {decision.action === REQUEST_RECEIPT_DUPLICATE_REVIEW_ACTION.NOT_DUPLICATE
          ? "No es duplicado"
          : "Duplicado confirmado"} · {formatRequestDateTime(decision.decided_at)}
      </p>
      {/* El servidor no envía el nombre de quien decidió: se muestra su rol, nunca el código ni el ID. */}
      <p className="break-words">Revisado por: {ROLE_LABELS[decision.actor_role as RoleCode] ?? "Finanzas (GIOF)"}</p>
      <p className="break-words">{decision.reason}</p>
      <p>
        {decision.fresh
          ? decision.action === REQUEST_RECEIPT_DUPLICATE_REVIEW_ACTION.NOT_DUPLICATE
            ? review.receipt.confirmed_at
              ? "Decisión vigente. Datos del comprobante confirmados."
              : "La decisión no aprueba el comprobante. Revisa los datos y realiza una nueva confirmación separada."
            : "El archivo se conserva y no es evidencia financiera."
          : "La revisión cambió. La decisión anterior ya no está vigente; actualiza y revisa nuevamente."}
      </p>
    </div>
  );
}

interface ReceiptDuplicateDecisionProps {
  review: RequestReceiptReview;
  onUpdated: (review: RequestReceiptReview) => void;
  onBusyChange: (busy: boolean) => void;
  disabled: boolean;
}

// Se monta dentro de la revisión existente. Roles y flags son UX, nunca autoridad.
function ReceiptDuplicateDecision({
  review,
  onUpdated,
  onBusyChange,
  disabled,
}: ReceiptDuplicateDecisionProps) {
  const [current, setCurrent] = useState<RequestReceiptReview | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const rejectedSnapshot = useRef<string | undefined>(undefined);
  const onUpdatedRef = useRef(onUpdated);
  onUpdatedRef.current = onUpdated;
  const { resolveReceiptDuplicate } = useResolveRequestReceiptDuplicate();
  const requestId = review.receipt.request_id;
  const receiptId = review.receipt.id;

  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);

  async function refresh(previousSnapshot?: string): Promise<void> {
    if (previousSnapshot) rejectedSnapshot.current = previousSnapshot;
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setCurrent(null);
    setBusy(true);
    try {
      const fresh = await api.get<RequestReceiptReview>(
        `/requests/${encodeURIComponent(requestId)}/receipts/${encodeURIComponent(receiptId)}`,
        { signal: next.signal, cache: "no-store" },
      );
      if (next.signal.aborted) return;
      if (fresh.can_resolve_duplicate !== true) setReason("");
      // A failed mutation cannot reuse the rejected token, even if a cached server response repeats it.
      setCurrent(
        rejectedSnapshot.current &&
          fresh.duplicate_review_snapshot === rejectedSnapshot.current
          ? { ...fresh, can_resolve_duplicate: false }
          : fresh,
      );
      onUpdatedRef.current(fresh);
    } catch (cause) {
      if (!next.signal.aborted) setError(getApiErrorMessage(cause));
    } finally {
      if (!next.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void refresh();
    const actor = useAuthStore.getState().user;
    const namespace = getQueryCacheAuthNamespace();
    const unsubscribe = useAuthStore.subscribe(() => {
      const next = useAuthStore.getState().user;
      if (
        next?.id !== actor?.id ||
        next?.role?.code !== actor?.role?.code ||
        getQueryCacheAuthNamespace() !== namespace
      ) {
        controller.current?.abort();
        setCurrent(null);
        setReason("");
      }
    });
    return () => {
      unsubscribe();
      controller.current?.abort();
    };
    // Identity is also keyed by the parent; changing a snapshot must not reset the reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId, receiptId]);

  const validReason = reason.trim().length >= 10 && reason.trim().length <= 1000;
  const canResolve =
    current?.can_resolve_duplicate === true &&
    /^[a-f0-9]{64}$/.test(current.duplicate_review_snapshot ?? "");

  async function resolve(
    action: RequestReceiptDuplicateReviewAction,
  ): Promise<void> {
    if (!current || !canResolve || !validReason || busy || disabled) return;
    const next = new AbortController();
    controller.current?.abort();
    controller.current = next;
    setBusy(true);
    setError(null);
    const snapshot = current.duplicate_review_snapshot!;
    try {
      const result = await resolveReceiptDuplicate(
        requestId,
        receiptId,
        { action, reason, snapshot },
        next.signal,
      );
      if (next.signal.aborted) return;
      setCurrent(result);
      onUpdatedRef.current(result);
    } catch (cause) {
      if (next.signal.aborted) return;
      setCurrent(null);
      setError(getApiErrorMessage(cause));
      // Only GET refresh. Never silently retry or accept the decision.
      await refresh(snapshot);
    } finally {
      if (!next.signal.aborted) setBusy(false);
    }
  }

  return (
    <section
      className="space-y-3 rounded-md border p-3"
      aria-label="Revisión de duplicado"
    >
      <ReceiptDuplicateSummary review={current ?? review} />
      {current && (
        <ReceiptCandidateViewer review={current} onRefresh={() => refresh()} />
      )}
      {busy && <p role="status">Actualizando revisión…</p>}
      {error && (
        <p role="alert">
          {error}. Actualiza la revisión antes de decidir nuevamente.
        </p>
      )}
      {canResolve && (
        <>
          <label htmlFor="receipt-duplicate-reason">Motivo de la decisión</label>
          <Input
            id="receipt-duplicate-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-describedby="receipt-duplicate-reason-help"
            disabled={busy || disabled}
          />
          <p id="receipt-duplicate-reason-help" className="text-sm">
            Obligatorio: entre 10 y 1000 caracteres, sin espacios al inicio o final.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={!validReason || busy || disabled}
              onClick={() => void resolve(REQUEST_RECEIPT_DUPLICATE_REVIEW_ACTION.NOT_DUPLICATE)}
            >
              No es duplicado
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!validReason || busy || disabled}
              onClick={() => void resolve(REQUEST_RECEIPT_DUPLICATE_REVIEW_ACTION.DUPLICATE_CONFIRMED)}
            >
              Duplicado confirmado
            </Button>
          </div>
        </>
      )}
      {!busy && !canResolve && (
        <p>Sin autorización vigente para resolver el duplicado.</p>
      )}
      {!busy && (
        <Button type="button" variant="outline" onClick={() => void refresh()}>
          Actualizar revisión de duplicado
        </Button>
      )}
    </section>
  );
}

interface ChecklistAttachButtonProps {
  item: RequiredDocumentChecklistItem;
  disabled: boolean;
  isUploading: boolean;
  onAttach: (category: RequestDocumentCategory, file: File) => void;
  onBeforeSelect?: (category: RequestDocumentCategory, select: () => void) => void;
}

type DocumentUploadAction = string;

const UPLOAD_CONTEXT_CHANGE_KIND = {
  CATEGORY: "category",
} as const;

type UploadContextChangeKind =
  (typeof UPLOAD_CONTEXT_CHANGE_KIND)[keyof typeof UPLOAD_CONTEXT_CHANGE_KIND];

interface PendingUploadContextChange {
  kind: UploadContextChangeKind;
  value: string;
}

interface UploadScopeOptions {
  scope_type?: typeof REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION;
  request_allocation_id?: string;
}

interface PendingDocumentInformation {
  category: RequestDocumentCategory;
  information: string;
  select: () => void;
  identity: string;
  uploaderCategory: RequestDocumentCategory | "";
}

function ChecklistAttachButton({
  item,
  disabled,
  isUploading,
  onAttach,
  onBeforeSelect,
}: ChecklistAttachButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  function handleInputChange(event: ChangeEvent<HTMLInputElement>): void {
    const selectedFile = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (selectedFile) onAttach(item.category, selectedFile);
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        className="sr-only"
        tabIndex={-1}
        accept={getRequestDocumentAccept(item.category)}
        aria-label={`Seleccionar ${item.label}`}
        disabled={disabled}
        onChange={handleInputChange}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 min-w-11 max-w-full h-auto whitespace-normal text-left self-start sm:self-center"
        disabled={disabled}
        onClick={() => {
          const select = () => {
            if (inputRef.current && !inputRef.current.disabled) inputRef.current.click();
          };
          if (onBeforeSelect) onBeforeSelect(item.category, select);
          else select();
        }}
      >
        <Upload className="size-4" />
        {isUploading ? "Subiendo..." : `Adjuntar ${item.label}`}
      </Button>
    </>
  );
}

const RECEIPT_SOURCE_TARGET_UNAVAILABLE = "No se pudo abrir el comprobante; recarga el paso 2.";
const RECEIPT_RELOADED_NOTICE = "Se cargaron los datos guardados; se descartaron tus cambios no guardados.";
const RECEIPT_SAVE_OUTCOME_UNKNOWN = "No sabemos si se guardó. Recarga el comprobante antes de reintentar.";
const RECEIPT_CURRENCY_LABEL = { [REQUEST_CURRENCY.PEN]: "Soles (PEN)", [REQUEST_CURRENCY.USD]: "Dólares (USD)" } as const;
type ResolvedReceiptCurrency = keyof typeof RECEIPT_CURRENCY_LABEL;
function isResolvedReceiptCurrency(value: unknown): value is ResolvedReceiptCurrency {
  return value === REQUEST_CURRENCY.PEN || value === REQUEST_CURRENCY.USD;
}

/**
 * The reading keeps the request currency on the receipt and drops the total when the document is in
 * another currency, so the form alone would invite booking S/ 7.00 as USD 7.00. Say what was read.
 */
function getDetectedReceiptCurrencyWarning(review: RequestReceiptReview | null, requestCurrency: unknown): string | null {
  const fields = review?.latest_extraction?.extracted_fields;
  const detected = (fields?.currency as { value?: unknown } | undefined)?.value;
  const amount = (fields?.amount as { value?: unknown } | undefined)?.value;
  if (!isResolvedReceiptCurrency(detected) || !isResolvedReceiptCurrency(requestCurrency) || detected === requestCurrency) return null;
  const read = typeof amount === "number" && Number.isFinite(amount) ? ` por ${formatRequestCurrency(amount, detected)}` : "";
  return `La lectura detectó un comprobante en ${RECEIPT_CURRENCY_LABEL[detected]}${read}, pero esta solicitud está en ${RECEIPT_CURRENCY_LABEL[requestCurrency]}. Si el comprobante está en ${RECEIPT_CURRENCY_LABEL[detected]}, no lo confirmes: elimínalo, porque no se puede usar en esta solicitud.`;
}

/** A transport failure or timeout leaves the server outcome unknown: the write may have committed. */
function isLostSaveResponse(error: unknown): boolean {
  if (error instanceof ApiRequestError) return !error.status;
  // Solo la falla de red de fetch deja el resultado en duda; un TypeError local es un error del navegador.
  if (error instanceof TypeError) return isFetchTransportFailure(error);
  const name = typeof error === "object" && error !== null && "name" in error ? error.name : null;
  return name === "AbortError" || name === "TimeoutError";
}

/** Messages are joined with a following sentence; drop a trailing period to avoid "..". */
function withoutTrailingPeriod(message: string): string {
  return message.replace(/\.\s*$/, "");
}

function getRequestDocumentWebUrl(document: RequestDocument): string | null {
  return getSafeDocumentUrl(document.drive_web_url);
}

function getSupplierDocumentStatusText(
  document: SupplierProjectedDocument,
): string {
  const activity =
    document.activity_state === SUPPLIER_DOCUMENT_ACTIVITY_STATE.ACTIVE
      ? "Activo"
      : "Inactivo";
  const eligibility =
    document.eligibility_state === SUPPLIER_DOCUMENT_ELIGIBILITY_STATE.ELIGIBLE
      ? "Cuenta para el requisito documental."
      : "No cuenta para el requisito.";

  const reasonByCode: Record<
    NonNullable<SupplierProjectedDocument["reason_code"]>,
    string
  > = {
    [SUPPLIER_DOCUMENT_PROJECTION_REASON.PRIMARY_DOCUMENT_REQUIRED]:
      "Falta un documento principal válido.",
    [SUPPLIER_DOCUMENT_PROJECTION_REASON.DOCUMENT_INELIGIBLE]:
      "El documento no cumple los requisitos.",
    [SUPPLIER_DOCUMENT_PROJECTION_REASON.REQUEST_OWNERSHIP_MISMATCH]:
      "El documento no pertenece a esta solicitud.",
    [SUPPLIER_DOCUMENT_PROJECTION_REASON.DOCUMENT_DELETED]:
      "El documento fue eliminado.",
    [SUPPLIER_DOCUMENT_PROJECTION_REASON.DOCUMENT_NOT_PERMANENT]:
      "Aún no terminó de guardarse.",
    [SUPPLIER_DOCUMENT_PROJECTION_REASON.CATEGORY_NOT_PRIMARY]:
      "Es un documento complementario.",
  };
  const reason = document.reason_code
    ? reasonByCode[document.reason_code]
    : document.eligible
      ? "Documento principal."
      : "Estado pendiente de confirmación.";

  return `${activity} · ${eligibility} ${reason}`;
}

const RECEIPT_DOCUMENT_CATEGORIES = new Set<string>([
  REQUEST_DOCUMENT_CATEGORY.RECEIPT,
  REQUEST_DOCUMENT_CATEGORY.INVOICE,
  REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT,
  REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
  REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT,
]);

// A refund proof uploaded as an expense would count as spending; its file name usually says what it is.
const RETURN_PROOF_FILE_NAME = /devoluci[oó]n|reintegro/i;

function isFiscalReceiptDocument(document: RequestDocument): boolean {
  return RECEIPT_DOCUMENT_CATEGORIES.has(document.document_category);
}

function fixedReceiptTypeForUpload(document?: RequestDocument): RequestReceiptType | undefined {
  switch (document?.document_category) {
    case REQUEST_DOCUMENT_CATEGORY.INVOICE: return REQUEST_RECEIPT_TYPE.INVOICE;
    case REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT: return REQUEST_RECEIPT_TYPE.FEE_RECEIPT;
    case REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT: return REQUEST_RECEIPT_TYPE.SALES_RECEIPT;
    case REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT: return REQUEST_RECEIPT_TYPE.OTHER;
    default: return undefined;
  }
}

function isKnownIssuerDocumentType(value?: string | null): boolean {
  return BENEFICIARY_DOCUMENT_TYPE_OPTIONS.some((option) => option.value === value);
}

function hasFiscalDuplicateReview(review: RequestReceiptReview): boolean {
  return review.duplicate_classification_reason === REQUEST_RECEIPT_CLASSIFICATION_REASON.FISCAL_MATCH ||
    review.duplicate_candidates.length > 0 ||
    review.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.NOT_DUPLICATE_REVIEWED ||
    review.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.DUPLICATE_CONFIRMED;
}

interface SupplierDocumentCategoryCard {
  category: RequestDocumentCategory;
  label: string;
  formats: string;
  supportsOcr?: boolean;
}

const SUPPLIER_PRIMARY_DOCUMENT_CARDS: readonly SupplierDocumentCategoryCard[] =
  [
    {
      category: REQUEST_DOCUMENT_CATEGORY.INVOICE,
      label: "Factura",
      formats: "PDF, JPG, JPEG o PNG",
      supportsOcr: true,
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT,
      label: "Recibo por honorarios",
      formats: "PDF, JPG, JPEG o PNG",
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
      label: "Boleta",
      formats: "PDF, JPG, JPEG o PNG",
      supportsOcr: true,
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT,
      label: "Recibo de caja",
      formats: "PDF, JPG, JPEG o PNG",
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.QUOTATION,
      label: "Cotización",
      formats: "PDF, JPG, JPEG o PNG",
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.CONTRACT,
      label: "Contrato o convenio",
      formats: "PDF",
    },
  ];

const SUPPLIER_COMPLEMENTARY_DOCUMENT_CARDS: readonly SupplierDocumentCategoryCard[] =
  [
    {
      category: REQUEST_DOCUMENT_CATEGORY.EVIDENCE,
      label: "Evidencias",
      formats: "PDF, JPG, JPEG, PNG, XLSX, DOCX, RAR o ZIP",
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.FOURTH_CATEGORY_SUSPENSION,
      label: "Suspensión de 4ta categoría",
      formats: "PDF",
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.MOBILITY_SHEET,
      label: "Planilla de movilidad",
      formats: "PDF o XLSX",
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.SWORN_DECLARATION,
      label: "Declaración Jurada",
      formats: "PDF, XLSX o DOCX",
    },
    {
      category: REQUEST_DOCUMENT_CATEGORY.OTHER,
      label: "Otros documentos",
      formats: "PDF, JPG, JPEG, PNG, XLSX, DOCX, RAR o ZIP",
    },
  ];

function getPendingRequiredDocumentCategories(
  checklist: RequiredDocumentChecklistItem[],
): Set<RequestDocumentCategory> {
  return new Set(
    checklist
      .filter((item) => item.required && !item.satisfied)
      .map((item) => item.category),
  );
}

function getOptionalDocumentCategoryOptions(
  checklist: RequiredDocumentChecklistItem[],
): typeof REQUEST_DOCUMENT_CATEGORY_OPTIONS {
  const pendingRequiredCategories =
    getPendingRequiredDocumentCategories(checklist);

  return REQUEST_DOCUMENT_CATEGORY_OPTIONS.filter(
    (option) => !pendingRequiredCategories.has(option.value),
  );
}

function getGenericDocumentCategoryOptions(
  checklist: RequiredDocumentChecklistItem[],
  excludedCategories: Set<RequestDocumentCategory>,
): typeof REQUEST_DOCUMENT_CATEGORY_OPTIONS {
  const options = getOptionalDocumentCategoryOptions(checklist);
  if (excludedCategories.size === 0) return options;
  return options.filter((option) => !excludedCategories.has(option.value));
}

// Rendition step 2 uploads become report rows, and a row can only be backed by these
// categories. The first one is the default.
const SETTLEMENT_STEP_RECEIPT_CATEGORIES: readonly RequestDocumentCategory[] = [
  REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT,
  REQUEST_DOCUMENT_CATEGORY.INVOICE,
  REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT,
  REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT,
  REQUEST_DOCUMENT_CATEGORY.OTHER,
];

function getSettlementStepCategoryOptions(
  options: typeof REQUEST_DOCUMENT_CATEGORY_OPTIONS,
): typeof REQUEST_DOCUMENT_CATEGORY_OPTIONS {
  return SETTLEMENT_STEP_RECEIPT_CATEGORIES.flatMap((value) =>
    options.filter((option) => option.value === value),
  );
}

function getDefaultOptionalDocumentCategory(
  options: readonly { value: RequestDocumentCategory; label: string }[],
): RequestDocumentCategory | "" {
  return (
    options.find(
      (option) => option.value === REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
    )?.value ??
    options[0]?.value ??
    ""
  );
}

function isAllocationScopedDocument(document: RequestDocument): boolean {
  return (
    document.scope_type === REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION ||
    Boolean(document.request_allocation_id)
  );
}

function getRequestLevelDocuments(
  documents: RequestDocument[],
): RequestDocument[] {
  return documents.filter((document) => !isAllocationScopedDocument(document));
}

function getAllocationDocuments(
  allocation: RequestFormAllocation,
  documents: RequestDocument[],
): RequestDocument[] {
  const directDocuments = allocation.documents ?? [];
  if (!allocation.id) return directDocuments;

  const scopedDocuments = documents.filter(
    (document) => document.request_allocation_id === allocation.id,
  );
  const byId = new Map<string, RequestDocument>();
  [...directDocuments, ...scopedDocuments].forEach((document) =>
    byId.set(document.id, document),
  );

  return Array.from(byId.values());
}

function getPlanningLineDisplay(allocation: RequestFormAllocation): string {
  const line = allocation.planning_line ?? allocation.budgetPlanningLine;
  const code = line?.line_code?.trim();
  const description = line?.resource_description?.trim();

  return (
    [code, description].filter(Boolean).join(" · ") || "Línea POA sin detalle"
  );
}

function getAllocationSummary(allocation: RequestFormAllocation): string {
  const line = allocation.planning_line ?? allocation.budgetPlanningLine;
  const orgUnit = allocation.org_unit ?? line?.org_unit ?? null;
  const fiscalYear = allocation.fiscal_year ?? line?.fiscal_year?.year ?? null;
  const parts = [
    orgUnit?.name ? `Unidad: ${orgUnit.name}` : null,
    fiscalYear ? `Año fiscal: ${fiscalYear}` : null,
    `Monto: ${formatRequestCurrency(Number(allocation.amount ?? 0), allocation.currency ?? null)}`,
  ].filter((part): part is string => Boolean(part));

  return parts.join(" · ");
}

function getAllocationChecklist(): ReturnType<
  typeof getRequiredDocumentChecklist
> {
  return {
    items: [],
    conditionalNotes: [],
    missingMessages: [],
    isComplete: true,
  };
}

function isReceiptOcrPending(receiptReview: RequestReceiptReview): boolean {
  return [receiptReview.receipt.ocr_status, receiptReview.latest_extraction?.status].some(
    (status) => status === REQUEST_RECEIPT_OCR_STATUS.PENDING ||
      status === REQUEST_RECEIPT_OCR_STATUS.PROCESSING,
  );
}

function getReceiptStatusLabel(receiptReview?: RequestReceiptReview, confirmedLabel = "Comprobante registrado"): string {
  if (!receiptReview) return "Procesando comprobante";
  if (receiptReview.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.DUPLICATE_CONFIRMED)
    return "Duplicado confirmado · no financiero";
  if (receiptReview.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.NOT_DUPLICATE_REVIEWED)
    return receiptReview.duplicate_resolution?.fresh === true
      ? receiptReview.receipt.confirmed_at ? confirmedLabel : "No es duplicado · pendiente de nueva confirmación"
      : "Decisión de duplicado no vigente";
  const status = receiptReview.receipt.ocr_status;
  if (isReceiptOcrPending(receiptReview))
    return "Procesando comprobante";
  if (status === REQUEST_RECEIPT_OCR_STATUS.FAILED) return "Requiere revisión";
  if (receiptReview.duplicate_classification_reason === REQUEST_RECEIPT_CLASSIFICATION_REASON.FISCAL_MATCH ||
      (receiptReview.duplicate_classification_reason === undefined && receiptReview.duplicate_candidates.length > 0))
    return "Comprobante duplicado por revisar";
  if (receiptReview.duplicate_classification_reason === REQUEST_RECEIPT_CLASSIFICATION_REASON.UNRECOGNIZED_DOCUMENT)
    return "No se pudo identificar un comprobante";
  if (receiptReview.duplicate_classification_reason === REQUEST_RECEIPT_CLASSIFICATION_REASON.INCOMPLETE_EXTRACTION)
    return "Datos incompletos · requiere revisión";
  if (receiptReview.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.POSSIBLE_DUPLICATE)
    return "Requiere revisión";
  if (receiptReview.receipt.confirmed_at) return confirmedLabel;
  if (
    status === REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW ||
    status === REQUEST_RECEIPT_OCR_STATUS.FAILED
  )
    return "Requiere revisión";
  if (status === REQUEST_RECEIPT_OCR_STATUS.SUCCESS)
    return "Pendiente de confirmación";
  return "Lectura automática disponible";
}

function getReceiptStatusVariant(
  receiptReview?: RequestReceiptReview,
): "default" | "secondary" | "destructive" | "outline" {
  if (!receiptReview) return "outline";
  if (receiptReview.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.DUPLICATE_CONFIRMED)
    return "destructive";
  if (receiptReview.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.NOT_DUPLICATE_REVIEWED)
    return receiptReview.duplicate_resolution?.fresh === true ? "secondary" : "destructive";
  if (isReceiptOcrPending(receiptReview)) return "outline";
  if (receiptReview.receipt.ocr_status === REQUEST_RECEIPT_OCR_STATUS.FAILED) return "secondary";
  if (
    receiptReview.duplicate_classification_reason === REQUEST_RECEIPT_CLASSIFICATION_REASON.FISCAL_MATCH ||
    (receiptReview.duplicate_classification_reason === undefined && receiptReview.duplicate_candidates.length > 0)
  )
    return "destructive";
  if (receiptReview.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.POSSIBLE_DUPLICATE ||
      receiptReview.duplicate_classification_reason) return "secondary";
  if (
    receiptReview.receipt.ocr_status ===
      REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW ||
    receiptReview.receipt.ocr_status === REQUEST_RECEIPT_OCR_STATUS.FAILED
  )
    return "secondary";
  if (
    receiptReview.receipt.confirmed_at ||
    receiptReview.receipt.ocr_status === REQUEST_RECEIPT_OCR_STATUS.SUCCESS
  )
    return "default";
  return "outline";
}

function canConfirmReceiptReview(receiptReview: RequestReceiptReview, document?: RequestDocument): boolean {
  const receipt = receiptReview.receipt;
  const fixedType = fixedReceiptTypeForUpload(document);
  if (fixedType !== undefined && fixedType !== receipt.receipt_type) return false;
  if (receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.DUPLICATE_CONFIRMED ||
      receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.POSSIBLE_DUPLICATE ||
      (receiptReview.duplicate_candidates.length > 0 && receipt.duplicate_status !== REQUEST_RECEIPT_DUPLICATE_STATUS.NOT_DUPLICATE_REVIEWED) ||
      (receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.NOT_DUPLICATE_REVIEWED &&
       (receiptReview.duplicate_resolution?.action !== REQUEST_RECEIPT_DUPLICATE_REVIEW_ACTION.NOT_DUPLICATE ||
        receiptReview.duplicate_resolution.fresh !== true))) return false;
  return Boolean(
    !receipt.confirmed_at &&
    isKnownIssuerDocumentType(receipt.issuer_document_type) &&
    Object.values(REQUEST_RECEIPT_TYPE).some((type) => type === receipt.receipt_type) && receipt.receipt_type !== REQUEST_RECEIPT_TYPE.OTHER &&
    isValidPartyDocumentNumber(receipt.issuer_document_type, receipt.issuer_document_number) &&
    receipt.series &&
    receipt.number &&
    receipt.issue_date &&
    receipt.amount !== null &&
    (receipt.currency === REQUEST_CURRENCY.PEN ||
      receipt.currency === REQUEST_CURRENCY.USD),
  );
}

function toDateInputValue(value?: string | null): string {
  return value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? "";
}

function getReceiptReviewFormState(
  receiptReview: RequestReceiptReview,
): ReceiptReviewFormState {
  return {
    issuer_document_type: receiptReview.receipt.issuer_document_type ?? "",
    issuer_document_number: receiptReview.receipt.issuer_document_number ?? "",
    issuer_name: receiptReview.receipt.issuer_name ?? "",
    series: receiptReview.receipt.series ?? "",
    number: receiptReview.receipt.number ?? "",
    issue_date: toDateInputValue(receiptReview.receipt.issue_date),
    amount:
      receiptReview.receipt.amount === null
        ? ""
        : String(receiptReview.receipt.amount),
    currency:
      receiptReview.receipt.currency === REQUEST_CURRENCY.PEN ||
      receiptReview.receipt.currency === REQUEST_CURRENCY.USD
        ? receiptReview.receipt.currency
        : "",
  };
}

function getReceiptReviewPayload(
  formState: ReceiptReviewFormState,
  receiptReview: RequestReceiptReview,
): UpdateRequestReceiptReviewInput {
  const amount = Number(formState.amount);
  return {
    ...(formState.issuer_document_type !== (receiptReview.receipt.issuer_document_type ?? "") &&
      isKnownIssuerDocumentType(formState.issuer_document_type)
      ? { issuer_document_type: formState.issuer_document_type } : {}),
    issuer_document_number: formState.issuer_document_number.trim().toUpperCase(),
    issuer_name: formState.issuer_name.trim(),
    series: formState.series.trim().toUpperCase(),
    number: formState.number.trim(),
    issue_date: formState.issue_date,
    amount: formState.amount.trim() !== "" && Number.isFinite(amount) ? amount : undefined,
    currency:
      formState.currency === REQUEST_CURRENCY.USD
        ? REQUEST_CURRENCY.USD
        : formState.currency === REQUEST_CURRENCY.PEN
          ? REQUEST_CURRENCY.PEN
          : undefined,
  };
}

function getReceiptValueSummary(receiptReview: RequestReceiptReview): string {
  const receipt = receiptReview.receipt;
  const serieNumber =
    [receipt.series, receipt.number].filter(Boolean).join("-") ||
    "sin serie/número";
  const provider = receipt.issuer_name?.trim() || "proveedor no detectado";
  const amount =
    receipt.amount === null
      ? "monto no detectado"
      : receipt.currency === "PEN" || receipt.currency === "USD"
        ? `${receipt.currency} ${receipt.amount}`
        : `${receipt.amount} · Moneda pendiente de resolución`;
  return `${provider} · ${serieNumber} · ${amount}`;
}

function getReceiptConfirmationLabel(
  requestType: PaymentRequest["request_type"],
  document: RequestDocument | undefined,
): string {
  if (requestType === REQUEST_TYPE.ADVANCE_SETTLEMENT)
    return "Confirmar para informe";
  if (requestType !== REQUEST_TYPE.SUPPLIER_PAYMENT)
    return "Confirmar comprobante";
  const category = document?.document_category_normalized ?? document?.document_category;
  if (category === REQUEST_DOCUMENT_CATEGORY.INVOICE) return "Confirmar Factura";
  if (category === REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT)
    return "Confirmar Boleta";
  return "Confirmar comprobante";
}

export function RequestDocumentsCard({
  request,
  presentationContext,
  currentDocumentPreviewLoader = getRequestDocumentPreviewBlob,
  guidanceAllocations = [],
  backendMissingMessages = [],
  readOnly = false,
  structuredReportLocked = false,
  documents: controlledDocuments,
  documentsLoading,
  documentsError,
  documentsResource,
  receiptsResource,
  reportResource: providedReportResource,
  globalRefundResource,
  supplierEvidenceResource,
  onDocumentsChanged,
  hideOptionalUploader = false,
  uploadQueue: injectedUploadQueue,
  hideUploadQueueMonitor = false,
  settlementStepLayout: requestedSettlementStepLayout = false,
  receiptSourceTarget,
  onReceiptSourceTargetConsumed,
}: RequestDocumentsCardProps) {
  const user = useAuthStore((state) => state.user);
  const authLoading = useAuthStore((state) => state.isLoading);
  const manualSession = useAuthStore(() => getQueryCacheAuthNamespace());
  const [manualDocumentId, setManualDocumentId] = useState<string | null>(null);
  const [manualPoaDrafts, setManualPoaDrafts] = useState<Record<string, string>>({});
  const [selectedManualIds, setSelectedManualIds] = useState<Set<string>>(new Set());
  const [manualBatchMessage, setManualBatchMessage] = useState<string | null>(null);
  const manualContext = JSON.stringify([manualSession, request.id, request.status, user?.id, user?.role?.code, request.giof_work?.assignmentVersion]);
  const [manualDraftContext, setManualDraftContext] = useState(manualContext);
  if (manualDraftContext !== manualContext) { setManualDraftContext(manualContext); setManualDocumentId(null); setManualPoaDrafts({}); setSelectedManualIds(new Set()); setManualBatchMessage(null); }
  const internalReportResource = useRequestRenditionReport(request.id,
    request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT && !providedReportResource);
  const reportResource = providedReportResource ?? (request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT ? internalReportResource : undefined);
  function getManualAllocations(document: RequestDocument) {
    return (request.allocations ?? []).filter(item => item.id && (!item.payment_request_id || item.payment_request_id === request.id)
      && item.currency === request.currency && (!document.request_allocation_id || item.id === document.request_allocation_id));
  }
  function getManualAllocationId(document: RequestDocument) {
    const allocations = getManualAllocations(document);
    return manualPoaDrafts[document.id] ?? (reportResource?.report?.request_id === request.id ? reportResource.report.rows?.find(item => item.request_document_id === document.id && item.request_id === request.id)?.request_allocation_id : undefined)
      ?? document.request_allocation_id ?? (allocations.length === 1 ? allocations[0].id! : "");
  }
  const roleCode = user?.role?.code;
  const effectiveStructuredReportLocked =
    structuredReportLocked && request.status !== REQUEST_STATUS.OBSERVED;
  const canManage = canManageRequestDocuments(
    roleCode,
    request.status,
    request,
    user?.id,
  );
  const canManageActions =
    canManage && !readOnly && !effectiveStructuredReportLocked;
  const showDraftDocumentHint = canManage && (request.status === REQUEST_STATUS.DRAFT || request.status === REQUEST_STATUS.OBSERVED);
  const canManageReturnProofWhileLocked =
    canManage &&
    !readOnly &&
    effectiveStructuredReportLocked &&
    request.status === REQUEST_STATUS.OBSERVED;
  const permissionMessage = getRequestDocumentPermissionMessage(
    roleCode,
    request.status,
    request,
    user?.id,
  );
  const internalDocuments = useRequestDocuments(request.id, {
    enabled: !documentsResource,
  });
  const effectiveDocumentsResource = documentsResource ?? internalDocuments;
  const documents = controlledDocuments ?? effectiveDocumentsResource.documents;
  const isLoading = documentsLoading ?? effectiveDocumentsResource.isLoading;
  const isRefreshingDocuments = effectiveDocumentsResource.isRefreshing;
  const error = documentsError ?? effectiveDocumentsResource.error;
  const refetch = async (): Promise<void> => {
    await Promise.all([
      onDocumentsChanged ? onDocumentsChanged() : effectiveDocumentsResource.refetch({ background: true, throwOnError: true }),
      request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT
        ? reportResource?.refetchOrThrow({ background: true }) : undefined,
    ]);
  };
  const internalReceipts = useRequestReceiptReviews(request.id, {
    enabled: !receiptsResource,
  });
  const effectiveReceiptsResource = receiptsResource ?? internalReceipts;
  const {
    receipts,
    isLoading: receiptsLoading,
    isRefreshing: receiptsRefreshing,
    error: receiptsError,
    refetch: refetchReceipts,
    upsertReceipt,
  } = effectiveReceiptsResource;
  const internalSupplierEvidence = useSupplierDocumentEvidence(
    request.id,
    request.request_type,
    { enabled: !supplierEvidenceResource },
  );
  const effectiveSupplierEvidence =
    supplierEvidenceResource ?? internalSupplierEvidence;
  const { uploadDocument, isLoading: uploading } = useUploadRequestDocument();
  const { deleteDocument, isLoading: deleting } = useDeleteRequestDocument();
  const { updateReceiptReview, saveAndConfirmReceipt, isLoading: updatingReceipt } =
    useUpdateRequestReceiptReview();
  const { confirmReceiptReview, isLoading: confirmingReceipt } =
    useConfirmRequestReceiptReview();
  const { retryReceiptOcr, isLoading: retryingReceiptOcr } =
    useRetryRequestReceiptOcr();
  const [category, setCategory] = useState<RequestDocumentCategory | "">(
    REQUEST_DOCUMENT_CATEGORY.REQUEST_SUPPORT,
  );
  const [file, setFile] = useState<File | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [returnProofLookalikes, setReturnProofLookalikes] = useState<string[]>([]);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [otherDisplayName, setOtherDisplayName] = useState("");
  const [otherQueueDrafts, setOtherQueueDrafts] = useState<
    { id: string; file: File; title: string }[]
  >([]);
  const [expandedDocumentGroups, setExpandedDocumentGroups] = useState<Record<string, boolean>>({});
  const [otherFile, setOtherFile] = useState<File | null>(null);
  const [otherTitleError, setOtherTitleError] = useState<string | null>(null);
  const [otherFileError, setOtherFileError] = useState<string | null>(null);
  const [otherUploadStatus, setOtherUploadStatus] = useState<string | null>(
    null,
  );
  const [documentToDelete, setDocumentToDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [receiptToReview, setReceiptToReview] =
    useState<RequestReceiptReview | null>(null);
  const reviewContextRef = useRef<string | null>(null);
  const reviewGeneration = useRef(0);
  const sourceOperation = useRef<AbortController | null>(null);
  const [savingSource, setSavingSource] = useState(false);
  const [sourceReloadRequired, setSourceReloadRequired] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const sourceIncluded = Boolean(receiptToReview && coherentReceiptSource(receiptToReview, request.id));
  const reviewedDocument = documents.find((document) =>
    document.id === receiptToReview?.receipt.document_id &&
    !document.deleted_at && document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT &&
    document.payment_request_id === request.id &&
    receiptToReview?.receipt.request_id === request.id);
  const [resolvingDuplicate, setResolvingDuplicate] = useState(false);
  const [poaDrafts, setPoaDrafts] = useState<Record<string, string>>({});
  const [poaErrors, setPoaErrors] = useState<Record<string, string>>({});
  const [selectedReceiptIds, setSelectedReceiptIds] = useState<Set<string>>(
    new Set(),
  );
  const [batchPoaId, setBatchPoaId] = useState("");
  const [pendingTagTargets, setPendingTagTargets] = useState<
    Record<string, string>
  >({});
  const [poaSuccesses, setPoaSuccesses] = useState<Record<string, boolean>>({});
  const [taggingReceiptId, setTaggingReceiptId] = useState<string | null>(null);
  const [reconcilingTags, setReconcilingTags] = useState(Boolean(reportResource));
  const tagOperationRef = useRef<AbortController | null>(null);
  const tagMountedRef = useRef(true);
  const [receiptToConfirm, setReceiptToConfirm] =
    useState<RequestReceiptReview | null>(null);
  const [issuerIdentityTouched, setIssuerIdentityTouched] = useState(false);
  const [receiptForm, setReceiptForm] = useState<ReceiptReviewFormState | null>(
    null,
  );
  const [activeUploadAction, setActiveUploadAction] =
    useState<DocumentUploadAction | null>(null);
  const [pendingUploadContextChange, setPendingUploadContextChange] =
    useState<PendingUploadContextChange | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [documentInformation, setDocumentInformation] = useState<PendingDocumentInformation | null>(null);
  const [suggestedDocumentConditions, setSuggestedDocumentConditions] = useState<Partial<Record<RequestDocumentCategory, string>>>({});
  const pendingInformationRef = useRef(documentInformation);
  const bypassInformationRef = useRef(false);
  const otherDraftsRef = useRef<HTMLDivElement>(null);
  const queueMonitorRef = useRef<HTMLDivElement>(null);
  const queueWasRunningRef = useRef(false);
  const operationErrorRef = useRef<HTMLDivElement>(null);
  const supplierEvidenceErrorRef = useRef<HTMLDivElement>(null);
  const supplierPrimaryHeadingRef = useRef<HTMLHeadingElement>(null);
  const supplierEvidenceWasUnavailableRef = useRef(false);
  const otherTitleInputRef = useRef<HTMLInputElement>(null);
  const otherFileInputRef = useRef<HTMLInputElement>(null);
  const deleteFocusReturnRef = useRef<HTMLElement | null>(null);
  const deleteErrorRef = useRef<HTMLDivElement>(null);
  const deleteInFlightRef = useRef(false);
  const internalUploadQueue = useRequestDocumentUploadQueue({
    requestId: request.id,
    requestType: request.request_type,
    documents,
    receipts,
    upsertDocument: effectiveDocumentsResource.upsertDocument,
    commitSupplierEvidence: effectiveSupplierEvidence.commitEvidence,
    refreshDocuments: refetch,
    refreshSupplierEvidence: effectiveSupplierEvidence.refetch,
    refreshReceipts: () => refetchReceipts({ background: true }),
  });
  const uploadQueue = injectedUploadQueue ?? internalUploadQueue;
  const allocationGroups: RequestFormAllocation[] = request.allocations ?? [];
  const displayAllocationGroups =
    allocationGroups.length > 0 ? allocationGroups : guidanceAllocations;
  const isAdvanceSettlement =
    request.request_type === REQUEST_TYPE.ADVANCE_SETTLEMENT;
  const settlementStepLayout = requestedSettlementStepLayout && isAdvanceSettlement;
  const internalGlobalRefund = useGlobalRefund(request.id,
    !globalRefundResource && isAdvanceSettlement && Boolean(reportResource?.report)
      && [REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED].includes(request.status as "DRAFT" | "OBSERVED"),
    globalRefundReportSource(reportResource?.report));
  const globalProofResource = globalRefundResource ?? internalGlobalRefund;
  const globalProofData = globalProofResource.data;
  const noGlobalProofRequired = !globalProofResource.loading && !globalProofResource.error
    && !reportResource?.error && !reportResource?.isLoading && !reportResource?.isRefreshing
    && reportResource?.report?.request_id === request.id && globalProofData?.currency === request.currency
    && hasKnownNoRefund(globalProofData);
  const canPrepareGlobalProof = canManageActions
    && Boolean(reportResource?.report?.request_id === request.id) && !reportResource?.error
    && !reportResource?.isLoading && !reportResource?.isRefreshing
    && [REQUEST_STATUS.DRAFT, REQUEST_STATUS.OBSERVED].includes(request.status as "DRAFT" | "OBSERVED")
    && !globalProofResource.loading && !globalProofResource.error && globalProofData && !globalProofData.legacy_blocked
    && globalProofData.source_fingerprint !== null && globalProofData.accepted_rows_coherent
    && globalProofData.coherence.accepted_rows_coherent && globalProofData.coherence.state === "COHERENT"
    && BigInt(globalProofData.required.replace(".", "")) > BigInt(0);
  const isAdvance = request.request_type === REQUEST_TYPE.ADVANCE;
  const useSimpleAdvanceUploader =
    isAdvance && request.status === REQUEST_STATUS.DRAFT && canManageActions;
  const isContextualDocumentFlow =
    isAdvance || request.request_type === REQUEST_TYPE.REIMBURSEMENT;
  const isSupplierPayment =
    request.request_type === REQUEST_TYPE.SUPPLIER_PAYMENT;
  const documentToDeleteRecord = documentToDelete
    ? (documents.find((document) => document.id === documentToDelete) ?? null)
    : null;
  const documentToDeleteName = documentToDeleteRecord
    ? getRequestDocumentBusinessDisplayName(documentToDeleteRecord)
    : null;
  const hasAllocationGroups = allocationGroups.length > 0;
  const hasDisplayAllocationGroups = displayAllocationGroups.length > 0;
  const isUsingGuidanceAllocations =
    isAdvanceSettlement &&
    !hasAllocationGroups &&
    guidanceAllocations.length > 0;
  const hasAllocationDocumentGroups =
    hasAllocationGroups && !isAdvanceSettlement;
  const settlementReceiptDocumentsById = new Map<string, RequestDocument>();
  const legacyReceiptAllocationById = new Map<string, string>();
  for (const allocation of allocationGroups) {
    for (const document of allocation.documents ?? []) {
      if (allocation.id)
        legacyReceiptAllocationById.set(document.id, allocation.id);
      settlementReceiptDocumentsById.set(document.id, document);
    }
  }
  // El recurso actual prevalece sobre las copias históricas incluidas en la POA.
  for (const document of documents)
    settlementReceiptDocumentsById.set(document.id, document);
  const settlementReceiptDocuments = isAdvanceSettlement
    ? (readOnly ? documents : Array.from(settlementReceiptDocumentsById.values())).filter(
        (document) =>
          (isFiscalReceiptDocument(document) || isFileManualEligible(document, receipts.find(item => item.receipt?.document_id === document.id))) &&
          document.payment_request_id === request.id && !document.deleted_at &&
          document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT &&
          document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA,
      )
    : [];
  const settlementReceiptDocumentIds = new Set(
    settlementReceiptDocuments.map((document) => document.id),
  );
  const receiptByDocumentId = new Map(
    receipts
      .filter((review) => review.receipt?.document_id)
      .map((review) => [review.receipt.document_id, review.receipt]),
  );
  const detailReportKnown = Boolean(reportResource?.report?.request_id === request.id && Array.isArray(reportResource.report.rows)
    && !reportResource.error && !reportResource.isLoading && !reportResource.isRefreshing);
  const detailReceiptsKnown = isRenditionCollectionReady(effectiveReceiptsResource);
  const detailDocumentsKnown = controlledDocuments !== undefined
    ? !isLoading && !isRefreshingDocuments && !error : isRenditionCollectionReady(effectiveDocumentsResource);
  function getReadOnlyManualRow(document: RequestDocument) {
    if (document.document_category === REQUEST_DOCUMENT_CATEGORY.OTHER && !detailReceiptsKnown) return undefined;
    return detailReportKnown ? getDetailManualRow(request.id, request.currency, document, reportResource?.report,
      receipts.find(review => review.receipt?.request_id === request.id && review.receipt.document_id === document.id)) : undefined;
  }
  function isDetailAssignmentUnknown(document: RequestDocument): boolean {
    if (!readOnly || !isFileManualCategory(document)) return false;
    // Una fila manual aceptada de RHE/caja no exige una extracción OCR inexistente.
    if (getReadOnlyManualRow(document) && document.document_category !== REQUEST_DOCUMENT_CATEGORY.OTHER) return false;
    return !detailReportKnown || !detailReceiptsKnown;
  }
  const detailAssignmentsPending = (readOnly && !detailDocumentsKnown) || settlementReceiptDocuments.some(isDetailAssignmentUnknown);
  function getSettlementReceiptAllocationId(
    document: RequestDocument,
  ): string | null {
    if (readOnly && isFileManualCategory(document)) {
      const manualRow = getReadOnlyManualRow(document);
      if (manualRow) return manualRow.request_allocation_id;
      if (isFileManualEligible(document, receipts.find(item => item.receipt?.document_id === document.id))) return null;
    }
    const row = reportResource?.report?.rows?.find(item => item.request_document_id === document.id
      && (!readOnly || detailReportKnown && item.request_id === request.id && item.report_id === reportResource.report?.id
        && item.row_type !== "MANUAL_EXTRA"));
    if (row) return row.request_allocation_id || null;
    if (isFileManualEligible(document, receipts.find(item => item.receipt?.document_id === document.id))) return null;
    const receipt = receiptByDocumentId.get(document.id);
    // null también es autoritativo: no debe reaparecer una asignación antigua.
    if (receipt) return receipt.request_allocation_id ?? null;
    return (
      document.request_allocation_id ??
      legacyReceiptAllocationById.get(document.id) ??
      null
    );
  }
  const requestLevelDocuments = getRequestLevelDocuments(documents);
  const requestLevelGeneralDocuments = requestLevelDocuments.filter(
    (document) =>
      document.document_category !== REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF &&
      (!readOnly || !isAdvanceSettlement || document.document_category !== REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT) &&
      !settlementReceiptDocumentIds.has(document.id),
  );
  const detailReports = partitionDetailReports(request.id, documents, detailReportKnown ? reportResource?.report : null);
  const legacyUnscopedReturnProofs = requestLevelDocuments.filter(
    (document) =>
      document.document_category === REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
  );
  const globalReturnProofs = [...new Map(documents.filter(document =>
    document.payment_request_id === request.id && !document.deleted_at && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA
      && document.document_category === REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF
      && document.scope_type === REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST && document.request_allocation_id == null
  ).map(document => [document.id, document])).values()];
  const linkedGlobalProofIds = new Set(globalProofData?.movements.flatMap(movement => movement.document_ids) ?? []);
  const allocationReturnProofs = documents.filter(
    (document) =>
      document.document_category === REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF &&
      document.payment_request_id === request.id &&
      !document.deleted_at &&
      document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA &&
      document.scope_type === REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION &&
      document.request_allocation_id,
  );
  const restrictGenericReturnProof =
    isAdvanceSettlement && hasDisplayAllocationGroups;
  const genericExcludedCategories = new Set<RequestDocumentCategory>();
  if (isAdvanceSettlement) {
    genericExcludedCategories.add(REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF);
    genericExcludedCategories.add(REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF);
    genericExcludedCategories.add(REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT);
  }
  const annualUitLookupEnabled =
    request.request_type === REQUEST_TYPE.SUPPLIER_PAYMENT &&
    request.currency === "PEN" &&
    request.uit_year_applied == null &&
    request.uit_amount_applied == null;
  const annualUit = useRequestAnnualUit(
    request.fiscal_year,
    annualUitLookupEnabled,
  );
  const baseChecklist = getRequiredDocumentChecklist(
    request.request_type,
    documents,
    request,
    receipts.map((item) => item.receipt),
    annualUit.annualUit,
    effectiveSupplierEvidence.evidence,
  );
  const contractItem = baseChecklist.items.find(
    (item) => item.key === "supplier-contract",
  );
  const hasUitSnapshot =
    request.uit_year_applied != null || request.uit_amount_applied != null;
  const advisoryUit = hasUitSnapshot
    ? request.uit_year_applied != null
      ? request.uit_amount_applied
      : null
    : annualUit.annualUit;
  const showContractRecommendation =
    contractItem?.satisfied === false &&
    supplierContractRecommendation(
      request.currency,
      String(request.requested_amount),
      advisoryUit,
    ) === true;
  const checklist = restrictGenericReturnProof
    ? {
        ...baseChecklist,
        items: baseChecklist.items.filter(
          (item) => item.category !== REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
        ),
        missingMessages: baseChecklist.missingMessages.filter(
          (message) =>
            !message.toLowerCase().includes("constancia de devolución"),
        ),
        isComplete: baseChecklist.items.some(
          (item) => item.category === REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
        )
          ? baseChecklist.items
              .filter(
                (item) =>
                  item.category !== REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF,
              )
              .every((item) => !item.required || item.satisfied)
          : baseChecklist.isComplete,
      }
    : baseChecklist;
  const pendingRequiredCategories = getPendingRequiredDocumentCategories(checklist.items);
  const contextualOptions = isContextualDocumentFlow
    ? getPlannedRequestDocumentCategories(request.request_type, [...pendingRequiredCategories]).filter(
        (entry) => entry.placement === "grouped" &&
          !(request.request_type === REQUEST_TYPE.REIMBURSEMENT &&
            !checklist.isComplete && RECEIPT_DOCUMENT_CATEGORIES.has(entry.category)),
      )
    : [];
  const optionalCategoryOptions = isContextualDocumentFlow
    ? contextualOptions.filter((entry) => entry.category !== REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF).map((entry) => ({ value: entry.category, label: entry.label }))
    : settlementStepLayout
    ? getSettlementStepCategoryOptions(getGenericDocumentCategoryOptions(checklist.items, genericExcludedCategories))
    : getGenericDocumentCategoryOptions(checklist.items, genericExcludedCategories);
  const hasOptionalCategoryOptions = optionalCategoryOptions.length > 0;
  const acceptedFormatsLabel = category
    ? getRequestDocumentAcceptedFormatsLabel(category)
    : "selecciona una categoría";
  const uploadActionsDisabled =
    uploading || activeUploadAction !== null || uploadQueue.isRunning;
  const queuedPendingItems = uploadQueue.items.filter(
    (item) => item.state === REQUEST_DOCUMENT_UPLOAD_FILE_STATE.QUEUED,
  );
  const uploadButtonDisabled =
    uploadActionsDisabled ||
    Boolean(validationError) ||
    queuedPendingItems.length === 0;
  const hasUploadInProgress =
    uploadQueue.isRunning || activeUploadAction !== null;
  const queueSuccessMessage =
    uploadQueue.state.batchState ===
      REQUEST_DOCUMENT_UPLOAD_BATCH_STATE.SETTLED &&
    uploadQueue.summary.saved > 0 &&
    uploadQueue.summary.errors === 0 &&
    uploadQueue.summary.persistentWarnings === 0
      ? `${uploadQueue.summary.saved} documento${uploadQueue.summary.saved === 1 ? " adjuntado" : "s adjuntados"} correctamente.`
      : null;
  const supplierEvidenceUnavailable =
    request.request_type === REQUEST_TYPE.SUPPLIER_PAYMENT &&
    (effectiveSupplierEvidence.isInitialLoading ||
      effectiveSupplierEvidence.isRefreshing ||
      effectiveSupplierEvidence.error !== null ||
      effectiveSupplierEvidence.evidence === null);
  const supplierEvidencePending = effectiveSupplierEvidence.isInitialLoading || effectiveSupplierEvidence.isRefreshing;

  function tagIdentity(): string {
    const auth = useAuthStore.getState();
    return JSON.stringify([
      request.id, auth.user?.id, auth.user?.role?.code,
      auth.accessToken, auth.isLoading, getQueryCacheAuthNamespace(),
    ]);
  }

  function documentInformationIdentity(): string {
    const actor = useAuthStore.getState().user;
    return JSON.stringify([request.id, request.request_type, request.currency, request.fiscal_year, actor?.id, actor?.role?.code, getQueryCacheAuthNamespace()]);
  }

  function showDocumentInformation(nextCategory: RequestDocumentCategory, select: () => void): void {
    if (!canManageActions || uploadActionsDisabled) return;
    const information = getRequestDocumentInformation(nextCategory, {
      advisoryUit,
      currency: request.currency,
      fiscalYear: request.fiscal_year,
      uitYear: hasUitSnapshot ? request.uit_year_applied : annualUit.data?.year,
    });
    if (!information) {
      select();
      return;
    }
    const pending = { category: nextCategory, information, select, identity: documentInformationIdentity(), uploaderCategory: category };
    pendingInformationRef.current = pending;
    setDocumentInformation(pending);
  }

  function closeDocumentInformation(): void {
    pendingInformationRef.current = null;
    setDocumentInformation(null);
  }

  function continueDocumentSelection(): void {
    const pending = pendingInformationRef.current;
    closeDocumentInformation();
    if (!pending || !canManageActions || uploadActionsDisabled ||
      pending.identity !== documentInformationIdentity() || pending.uploaderCategory !== category) return;
    const suggestion = isSupplierPayment ? SUPPLIER_DOCUMENT_SUGGESTIONS[pending.category] : undefined;
    if (suggestion) {
      setSuggestedDocumentConditions((current) => {
        const next = { ...current };
        for (const target of suggestion.categories) next[target] = suggestion.condition;
        return next;
      });
    }
    pending.select();
  }

  const currentInformationIdentity = documentInformationIdentity();
  useLayoutEffect(() => {
    pendingInformationRef.current = null;
    setDocumentInformation(null);
    setSuggestedDocumentConditions({});
  }, [currentInformationIdentity]);

  const currentTagIdentity = tagIdentity();
  useLayoutEffect(() => {
    tagMountedRef.current = true;
    tagOperationRef.current?.abort();
    tagOperationRef.current = null;
    setTaggingReceiptId(null);
    setPoaDrafts({});
    setPoaErrors({});
    setSelectedReceiptIds(new Set());
    setBatchPoaId("");
    setPendingTagTargets({});
    setPoaSuccesses({});
    // Volver a abrir no revierte un PATCH aceptado: releer antes de editar.
    let active = true;
    if (isAdvanceSettlement && reportResource && !readOnly) {
      setReconcilingTags(true);
      void Promise.all([
        refetchReceipts({ background: true }),
        effectiveDocumentsResource.refetch({ background: true }),
        reportResource.refetchOrThrow({ background: true }),
      ]).catch(() => {
        if (active) setPoaErrors({ refresh: "No se pudo actualizar el informe. Actualiza antes de continuar." });
      }).finally(() => { if (active) setReconcilingTags(false); });
    } else {
      setReconcilingTags(false);
    }
    const unsubscribe = useAuthStore.subscribe(() => {
      if (tagIdentity() !== currentTagIdentity) tagOperationRef.current?.abort();
    });
    return () => {
      active = false;
      tagMountedRef.current = false;
      unsubscribe();
      tagOperationRef.current?.abort();
      tagOperationRef.current = null;
    };
    // Los recursos existentes mantienen la autoridad; no crear otro fetcher.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTagIdentity]);

  useLayoutEffect(() => {
    if (!canManageActions) tagOperationRef.current?.abort();
  }, [canManageActions]);

  function getPoaTagBlockReason(
    document: RequestDocument,
    review?: RequestReceiptReview,
  ): string | null {
    const auth = useAuthStore.getState();
    if (isFileManualEligible(document, review)) return "La POA de este archivo se guarda con el gasto manual.";
    if (!isAdvanceSettlement || !canManageActions || !auth.accessToken || auth.isLoading)
      return "No tienes permiso para cambiar la POA.";
    if (document.payment_request_id !== request.id || document.deleted_at ||
      document.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT ||
      !isFiscalReceiptDocument(document) ||
      document.document_purpose === REQUEST_DOCUMENT_PURPOSE.EXTRA)
      return "El documento no está disponible para asignar una POA.";
    if (document.scope_type !== REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST ||
      document.request_allocation_id || legacyReceiptAllocationById.has(document.id))
      return "Documento histórico asociado a una POA; no se puede reasignar.";
    if (!review || receiptsLoading || receiptsRefreshing || receiptsError)
      return "Comprobante pendiente de lectura; espera antes de asignar la POA.";
    if (review.receipt.request_id !== request.id) return "Comprobante no disponible.";
    const terminalStatuses: string[] = [
      REQUEST_RECEIPT_OCR_STATUS.SUCCESS, REQUEST_RECEIPT_OCR_STATUS.FAILED,
      REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW,
    ];
    if (!terminalStatuses.includes(review.receipt.ocr_status) ||
      (review.latest_extraction && !terminalStatuses.includes(review.latest_extraction.status)))
      return "Lectura del comprobante en curso; espera antes de asignar la POA.";
    const report = reportResource?.report;
    if (!providedReportResource || !report || report.request_id !== request.id || reportResource?.isLoading ||
      reportResource?.isRefreshing || reportResource?.error || isLoading ||
      isRefreshingDocuments || error || reconcilingTags || poaErrors.refresh)
      return "Espera a que se actualice el informe para asignar la POA.";
    if ([REQUEST_RENDITION_REPORT_STATUS.EXPORT_PENDING,
      REQUEST_RENDITION_REPORT_STATUS.EXPORTED, REQUEST_RENDITION_REPORT_STATUS.SUBMITTED]
      .some((status) => status === report.status) && request.status !== REQUEST_STATUS.OBSERVED)
      return "El informe está bloqueado; no se puede cambiar la POA.";
    if (report.rows.some((row) => row.request_receipt_id === review.receipt.id ||
      row.request_document_id === document.id))
      return "Comprobante incluido en el informe; no se puede cambiar la POA.";
    if (!request.currency || review.receipt.currency !== request.currency)
      return "Revisa la moneda del comprobante antes de asignar la POA.";
    return null;
  }

  // The server rejects a receipt whose currency differs from the request's, so the form says so
  // before saving instead of surfacing a generic currency error afterwards.
  const receiptCurrencyMismatch = receiptForm && isResolvedReceiptCurrency(request.currency) &&
    isResolvedReceiptCurrency(receiptForm.currency) && receiptForm.currency !== request.currency
    ? `La solicitud está en ${RECEIPT_CURRENCY_LABEL[request.currency]}. Un comprobante en ${RECEIPT_CURRENCY_LABEL[receiptForm.currency]} no se puede usar en esta solicitud.`
    : null;

  const receiptMutationBusy = Boolean(taggingReceiptId) || reconcilingTags || updatingReceipt ||
    confirmingReceipt || retryingReceiptOcr || resolvingDuplicate || deleting;

  // Cada await vuelve a consultar el render comprometido, nunca el cierre inicial del lote.
  const tagAuthorityRef = useRef({
    receipts,
    settlementReceiptDocumentsById,
    allocationGroups,
    request,
    getPoaTagBlockReason,
  });
  useLayoutEffect(() => {
    tagAuthorityRef.current = {
      receipts,
      settlementReceiptDocumentsById,
      allocationGroups,
      request,
      getPoaTagBlockReason,
    };
  });

  // Solo el GET posterior confirma los éxitos, incluso si el transporte falló tras aceptar PATCH.
  useEffect(() => {
    if (taggingReceiptId || reconcilingTags || receiptsLoading || receiptsRefreshing ||
      receiptsError || isLoading || isRefreshingDocuments || error ||
      !reportResource?.report || reportResource.isLoading || reportResource.isRefreshing ||
      reportResource.error || poaErrors.refresh) return;
    const resolved = receipts.filter((item) => item.receipt && pendingTagTargets[item.receipt.id] &&
      item.receipt.request_allocation_id === pendingTagTargets[item.receipt.id]);
    if (!resolved.length) return;
    setSelectedReceiptIds((current) => {
      const next = new Set(current);
      for (const item of resolved) next.delete(item.receipt.id);
      return next;
    });
    setPendingTagTargets((current) => {
      const next = { ...current };
      for (const item of resolved) delete next[item.receipt.id];
      return next;
    });
    setPoaErrors((current) => {
      const next = { ...current };
      for (const item of resolved) {
        if (item.receipt.document_id) delete next[item.receipt.document_id];
      }
      return next;
    });
    setPoaDrafts((current) => {
      const next = { ...current };
      for (const item of resolved) {
        if (item.receipt.document_id) delete next[item.receipt.document_id];
      }
      return next;
    });
    setPoaSuccesses((current) => ({ ...current,
      ...Object.fromEntries(resolved.filter((item) => item.receipt.document_id)
        .map((item) => [item.receipt.document_id, true])) }));
  }, [receipts, pendingTagTargets, taggingReceiptId, reconcilingTags, receiptsLoading,
    receiptsRefreshing, receiptsError, isLoading, isRefreshingDocuments, error, reportResource, poaErrors.refresh]);

  async function reconcilePoaTags(): Promise<void> {
    const identity = tagIdentity();
    const isCurrent = () => tagMountedRef.current && tagIdentity() === identity;
    setReconcilingTags(true);
    setPoaErrors((current) => ({ ...current, refresh: "" }));
    try {
      await Promise.all([refetchReceipts({ background: true }),
        effectiveDocumentsResource.refetch({ background: true }),
        reportResource?.refetchOrThrow({ background: true })]);
    } catch {
      if (isCurrent()) setPoaErrors((current) => ({ ...current, refresh: "No se pudo verificar el resultado. Actualiza antes de reintentar." }));
    } finally {
      if (isCurrent()) setReconcilingTags(false);
    }
  }

  async function handleTagReceipts(targets: Record<string, string>): Promise<void> {
    if (tagOperationRef.current || receiptMutationBusy || receiptToReview || receiptToConfirm || reconcilingTags) return;
    if (!Object.keys(targets).length) return;
    const controller = new AbortController();
    const identity = tagIdentity();
    const isCurrent = () => !controller.signal.aborted &&
      tagOperationRef.current === controller && tagIdentity() === identity;
    tagOperationRef.current = controller;
    setPendingTagTargets((current) => ({ ...current, ...targets }));
    try {
      for (const [receiptId, allocationId] of Object.entries(targets)) {
        if (!isCurrent()) break;
        const current = tagAuthorityRef.current;
        const review = current.receipts.find((item) => item.receipt?.id === receiptId);
        const document = review?.receipt.document_id
          ? current.settlementReceiptDocumentsById.get(review.receipt.document_id) : undefined;
        const allocation = current.allocationGroups.find((item) => item.id === allocationId);
        const reason = document && review ? current.getPoaTagBlockReason(document, review) : "Comprobante no disponible.";
        if (!document || !review || reason || !allocation || allocation.currency !== current.request.currency ||
          (allocation.payment_request_id && allocation.payment_request_id !== current.request.id)) {
          setPoaErrors((previous) => ({ ...previous, batch: reason || "La POA no pertenece a esta rendición." }));
          break;
        }
        if (review.receipt.request_allocation_id === allocationId) continue;
        setTaggingReceiptId(receiptId);
        setPoaErrors((previous) => ({ ...previous, batch: "", [document.id]: "" }));
        setPoaSuccesses((previous) => ({ ...previous, [document.id]: false }));
        try {
          controller.signal.throwIfAborted();
          await updateReceiptReview(request.id, receiptId,
            { request_allocation_id: allocationId }, controller.signal);
          // No fabricar confirmaciones ni grupos; la lectura final resuelve el resultado.
        } catch (tagError) {
          if (!isCurrent()) break;
          setPoaErrors((previous) => ({ ...previous, [document.id]: getApiErrorMessage(tagError) }));
        }
      }
    } finally {
      // Cancelar no deshace PATCH: reconciliar aun con signal abortado si sigue abierto.
      if (tagOperationRef.current === controller && tagIdentity() === identity) {
        // The last PATCH has returned, so «Guardando POA...» ends here and the reads run in the
        // background. reconcilingTags keeps the POA actions and «Confirmar datos» disabled, and
        // tagOperationRef keeps another batch out, until the reads answer.
        const reconciliation = reconcilePoaTags();
        setTaggingReceiptId(null);
        await reconciliation;
        if (tagOperationRef.current === controller) tagOperationRef.current = null;
      }
    }
  }

  async function handleTagReceipt(documentId: string): Promise<void> {
    const review = receipts.find((item) => item.receipt.document_id === documentId);
    if (review && poaDrafts[documentId])
      await handleTagReceipts({ [review.receipt.id]: poaDrafts[documentId] });
  }

  const selectedEligibleReceipts = receipts.filter((review) => {
    if (!isAdvanceSettlement || !review.receipt || !selectedReceiptIds.has(review.receipt.id)) return false;
    const document = review.receipt.document_id
      ? settlementReceiptDocumentsById.get(review.receipt.document_id) : undefined;
    return document && !getPoaTagBlockReason(document, review);
  });
  function canStageManualPoa(document: RequestDocument): boolean {
    const auth = useAuthStore.getState();
    const report = reportResource?.report;
    const review = receipts.find(item => item.receipt?.document_id === document.id);
    const rows = report?.rows?.filter(item => item.request_document_id === document.id) ?? [];
    return isAdvanceSettlement && canManageActions && Boolean(auth.accessToken) && !auth.isLoading
      && document.payment_request_id === request.id && isFileManualEligible(document, review)
      && report?.request_id === request.id && report.currency === request.currency && Array.isArray(report.rows)
      && (report.status === "DRAFT" || report.status === "OBSERVED" || request.status === REQUEST_STATUS.OBSERVED)
      && !reportResource?.error && !reportResource?.isLoading && !reportResource?.isRefreshing
      && !isLoading && !isRefreshingDocuments && !error && !receiptsLoading && !receiptsRefreshing && !receiptsError
      && !receiptMutationBusy && !receiptToReview && !receiptToConfirm && !manualDocumentId && !poaErrors.refresh
      && rows.length <= 1 && (!rows[0] || (rows[0].row_type === "MANUAL_EXTRA" && rows[0].request_id === request.id
        && !rows[0].request_receipt_id && !rows[0].request_ocr_extraction_id))
      && getManualAllocations(document).length > 0;
  }
  const selectedEligibleManuals = documents.filter(document => selectedManualIds.has(document.id) && canStageManualPoa(document));
  useEffect(() => {
    const report = reportResource?.report;
    if (report?.request_id !== request.id || reportResource?.isLoading || reportResource?.isRefreshing || reportResource?.error) return;
    setManualPoaDrafts(current => {
      const resolved = Object.keys(current).filter(id => report.rows.some(row => row.request_document_id === id
        && row.request_id === request.id && row.request_allocation_id === current[id]));
      if (!resolved.length) return current;
      const next = { ...current };
      for (const id of resolved) delete next[id];
      return next;
    });
  }, [reportResource?.report, reportResource?.isLoading, reportResource?.isRefreshing, reportResource?.error, request.id]);
  const selectedEligibleCount = selectedEligibleReceipts.length + selectedEligibleManuals.length;
  async function handleGlobalPoa(): Promise<void> {
    if (receiptMutationBusy || manualDocumentId || receiptToReview || receiptToConfirm) return;
    const allocation = allocationGroups.find(item => item.id === batchPoaId && item.currency === request.currency
      && (!item.payment_request_id || item.payment_request_id === request.id));
    if (!allocation) return;
    const eligible = selectedEligibleManuals.filter(document => getManualAllocations(document).some(item => item.id === batchPoaId));
    if (eligible.length) {
      setManualPoaDrafts(current => ({ ...current, ...Object.fromEntries(eligible.map(document => [document.id, batchPoaId])) }));
      setSelectedManualIds(current => new Set([...current].filter(id => !eligible.some(document => document.id === id))));
      setManualBatchMessage(`POA preparada para ${eligible.length} archivos. Se guardará al registrar cada gasto.`);
    }
    await handleTagReceipts(Object.fromEntries(selectedEligibleReceipts.map(review => [review.receipt.id, batchPoaId])));
  }
  const failedTagTargets = Object.fromEntries(selectedEligibleReceipts
    .filter((review) => pendingTagTargets[review.receipt.id])
    .map((review) => [review.receipt.id, pendingTagTargets[review.receipt.id]]));

  useEffect(() => {
    if (uploadQueue.isRunning) {
      queueWasRunningRef.current = true;
    } else if (queueWasRunningRef.current && uploadQueue.summary.errors > 0) {
      queueWasRunningRef.current = false;
      queueMonitorRef.current?.querySelector<HTMLElement>('[aria-label^="Reintentar "]')?.focus();
    }
  }, [uploadQueue.isRunning, uploadQueue.summary.errors]);

  useUploadNavigationGuard({
    active:
      !injectedUploadQueue &&
      (uploadQueue.isNavigationBlocked || activeUploadAction !== null),
    message:
      "Hay documentos pendientes o en curso. Si sales, el archivo activo puede terminar en el servidor aunque esta ventana deje de mostrarlo.",
  });

  useEffect(() => {
    if (optionalCategoryOptions.some((option) => option.value === category))
      return;
    setCategory(getDefaultOptionalDocumentCategory(optionalCategoryOptions));
    setFile(null);
    setValidationError(null);
  }, [category, optionalCategoryOptions]);

  useEffect(() => {
    if (!operationError) return;
    operationErrorRef.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "center",
    });
    operationErrorRef.current?.focus({ preventScroll: true });
  }, [operationError]);

  useEffect(() => {
    if (!deleteError) return;
    deleteErrorRef.current?.focus({ preventScroll: true });
  }, [deleteError]);

  useEffect(() => {
    if (!effectiveSupplierEvidence.error) return;
    supplierEvidenceErrorRef.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "center",
    });
    supplierEvidenceErrorRef.current
      ?.querySelector<HTMLElement>('[role="alert"]')
      ?.focus({ preventScroll: true });
  }, [effectiveSupplierEvidence.error]);

  useEffect(() => {
    if (supplierEvidenceUnavailable) {
      supplierEvidenceWasUnavailableRef.current = true;
      return;
    }
    if (!supplierEvidenceWasUnavailableRef.current) return;
    supplierEvidenceWasUnavailableRef.current = false;
    supplierPrimaryHeadingRef.current?.focus({ preventScroll: true });
  }, [supplierEvidenceUnavailable]);

  function handleQueueFileChange(fileList: FileList | null): void {
    const selectedFiles = Array.from(fileList ?? []);
    setFile(selectedFiles[0] ?? null);
    setSuccessMessage(null);
    if (selectedFiles.length === 0) return;
    // Only a rendition has refund proofs to mistake for a receipt.
    setReturnProofLookalikes(isAdvanceSettlement && category && RECEIPT_DOCUMENT_CATEGORIES.has(category)
      ? selectedFiles.map((selectedFile) => selectedFile.name).filter((name) => RETURN_PROOF_FILE_NAME.test(name)) : []);
    if (!category) {
      setValidationError("Selecciona una categoría para adjuntar documentos.");
      return;
    }
    if (category === REQUEST_DOCUMENT_CATEGORY.OTHER) {
      setOtherQueueDrafts((drafts) => [
        ...drafts,
        // Mismo título precargado y editable que en los documentos extra.
        ...selectedFiles.map((selectedFile) => ({
          id: crypto.randomUUID(),
          file: selectedFile,
          title: getOtherDocumentTitleFromFileName(selectedFile.name),
        })),
      ]);
      setValidationError(null);
      return;
    }
    uploadQueue.enqueue(selectedFiles, {
      category,
      requiresAllocation: false,
    });
    setValidationError(null);
  }

  function applyUploadContextChange(change: PendingUploadContextChange): void {
    uploadQueue.reset();
    setReturnProofLookalikes([]);
    setOtherQueueDrafts([]);
    if (change.kind === UPLOAD_CONTEXT_CHANGE_KIND.CATEGORY) {
      const nextCategory = change.value as RequestDocumentCategory;
      setCategory(nextCategory);
      setValidationError(validateRequestDocumentFile(file, nextCategory));
    }
    setPendingUploadContextChange(null);
  }

  function requestUploadContextChange(
    change: PendingUploadContextChange,
  ): void {
    if (otherQueueDrafts.length > 0) {
      setValidationError("Agrega o retira los archivos seleccionados antes de cambiar la categoría.");
      return;
    }
    if (uploadQueue.isNavigationBlocked) {
      setPendingUploadContextChange(change);
      return;
    }
    applyUploadContextChange(change);
  }

  function handleCategoryChange(value: string): void {
    requestUploadContextChange({
      kind: UPLOAD_CONTEXT_CHANGE_KIND.CATEGORY,
      value,
    });
  }

  function addOtherDraftsToQueue(): void {
    if (otherQueueDrafts.length === 0) return;
    const invalidDraft = otherQueueDrafts.find((draft) =>
      validateOtherDocumentDisplayName(draft.title),
    );
    if (invalidDraft) {
      otherDraftsRef.current?.querySelector<HTMLInputElement>(`[id="other-queue-title-${invalidDraft.id}"]`)?.focus();
      return;
    }
    uploadQueue.enqueue(otherQueueDrafts.map((draft) => draft.file), {
      category: REQUEST_DOCUMENT_CATEGORY.OTHER,
      fileTitles: otherQueueDrafts.map((draft) => draft.title),
    });
    setOtherQueueDrafts([]);
    setValidationError(null);
  }

  async function uploadSelectedFile(
    selectedFile: File,
    selectedCategory: RequestDocumentCategory,
    action: DocumentUploadAction,
    scope?: UploadScopeOptions,
    uploadInput?: { display_name?: string },
  ): Promise<boolean> {
    if (
      effectiveStructuredReportLocked &&
      selectedCategory !== REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF
    )
      return false;
    const fileError = validateRequestDocumentFile(
      selectedFile,
      selectedCategory,
    );
    if (fileError) {
      setValidationError(fileError);
      return false;
    }

    try {
      setActiveUploadAction(action);
      setOperationError(null);
      const uploaded = await uploadDocument(request.id, {
        file: selectedFile,
        document_category: selectedCategory,
        request_type: request.request_type,
        ...scope,
        ...uploadInput,
      });
      effectiveDocumentsResource.upsertDocument?.(uploaded);
      if (uploaded.supplier_document_evidence) {
        effectiveSupplierEvidence.commitEvidence(
          uploaded.supplier_document_evidence,
        );
      }
      if (uploaded.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED) {
        const warning =
          "El documento quedó guardado localmente, pero tuvo una incidencia al enviarse a Google Drive.";
        setOperationError(warning);
        toast.error(warning);
      } else {
        toast.success(REQUEST_DOCUMENT_UPLOAD_SUCCESS_MESSAGE);
        if (selectedCategory !== REQUEST_DOCUMENT_CATEGORY.OTHER) {
          setSuccessMessage(REQUEST_DOCUMENT_UPLOAD_SUCCESS_MESSAGE);
        }
      }
      if (uploaded.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED) {
        setFile(null);
      }
      setValidationError(null);
      try {
        await Promise.all([refetch(), refetchReceipts(), effectiveSupplierEvidence.refetch()]);
      } catch {
        setOperationError("El documento se guardó, pero no se pudo actualizar la información. Actualiza antes de volver a adjuntar.");
      }
      return uploaded.upload_status !== REQUEST_DOCUMENT_UPLOAD_STATUS.FAILED;
    } catch (uploadError) {
      const message = getApiErrorMessage(uploadError);
      setOperationError(message);
      toast.error(message);
      return false;
    } finally {
      setActiveUploadAction(null);
    }
  }

  function handleOtherTitleChange(value: string): void {
    setOtherDisplayName(value);
    setOtherUploadStatus(null);
    if (otherTitleError) {
      setOtherTitleError(value.trim() ? validateOtherDocumentDisplayName(value) : null);
    }
  }

  function handleOtherFileChange(fileList: FileList | null): void {
    const titleError = otherDisplayName.trim() ? validateOtherDocumentDisplayName(otherDisplayName) : null;
    if (titleError) {
      setOtherTitleError(titleError);
      otherTitleInputRef.current?.focus();
      return;
    }
    const selectedFile = fileList?.[0] ?? null;
    setOtherFile(selectedFile);
    setOtherUploadStatus(null);
    setOtherFileError(
      selectedFile
        ? validateRequestDocumentFile(
            selectedFile,
            REQUEST_DOCUMENT_CATEGORY.OTHER,
          )
        : null,
    );
  }

  async function handleOtherUpload(): Promise<void> {
    const titleError = otherDisplayName.trim() ? validateOtherDocumentDisplayName(otherDisplayName) : null;
    if (titleError) {
      setOtherTitleError(titleError);
      otherTitleInputRef.current?.focus();
      return;
    }
    if (!otherFile) {
      setOtherFileError("Selecciona un archivo para adjuntar.");
      return;
    }
    const fileError = validateRequestDocumentFile(
      otherFile,
      REQUEST_DOCUMENT_CATEGORY.OTHER,
    );
    if (fileError) {
      setOtherFileError(fileError);
      return;
    }

    setOtherTitleError(null);
    setOtherFileError(null);
    setSuccessMessage(null);
    setOtherUploadStatus("Adjuntando documento…");
    const committed = await uploadSelectedFile(
      otherFile,
      REQUEST_DOCUMENT_CATEGORY.OTHER,
      REQUEST_DOCUMENT_CATEGORY.OTHER,
      undefined,
      { display_name: otherDisplayName.trim() || undefined },
    );
    if (!committed) {
      setOtherUploadStatus(null);
      return;
    }
    setOtherDisplayName("");
    setOtherFile(null);
    if (otherFileInputRef.current) otherFileInputRef.current.value = "";
    // Sonner is the single completion announcement path for this upload.
    setOtherUploadStatus(null);
  }

  function handleUpload(): void {
    if (!category) {
      setValidationError(
        "Selecciona una categoría para adjuntar el documento.",
      );
      return;
    }

    if (queuedPendingItems.length === 0) {
      setValidationError(
        "Selecciona al menos un archivo válido para adjuntar.",
      );
      return;
    }

    setOperationError(null);
    uploadQueue.start();
    setFile(null);
    setValidationError(null);
  }

  function handleChecklistAttach(
    nextCategory: RequestDocumentCategory,
    nextFile: File,
  ): void {
    flushSync(() => {
      setCategory(nextCategory);
      setFile(nextFile);
      setSuccessMessage(null);
    });
    void uploadSelectedFile(nextFile, nextCategory, nextCategory);
  }

  function handleAllocationChecklistAttach(
    allocationId: string,
    nextCategory: RequestDocumentCategory,
    nextFile: File,
  ): void {
    void uploadSelectedFile(
      nextFile,
      nextCategory,
      `${nextCategory}:${allocationId}` as DocumentUploadAction,
      {
        scope_type: REQUEST_DOCUMENT_SCOPE_TYPE.ALLOCATION,
        request_allocation_id: allocationId,
      },
    );
  }

  async function handleDelete(documentId: string): Promise<void> {
    if (deleteInFlightRef.current) return;
    const existingDocument = documents.find(
      (document) => document.id === documentId,
    );
    if (
      effectiveStructuredReportLocked &&
      existingDocument?.document_category !==
        REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF
    )
      return;
    deleteInFlightRef.current = true;
    try {
      setOperationError(null);
      setDeleteError(null);
      await deleteDocument(request.id, documentId);
      effectiveDocumentsResource.removeDocument?.(documentId);
      toast.success("Documento eliminado correctamente");
      setDocumentToDelete(null);
      requestAnimationFrame(() =>
        deleteFocusReturnRef.current?.focus({ preventScroll: true }),
      );
      try {
        await Promise.all([refetch(), refetchReceipts({ background: true }), effectiveSupplierEvidence.refetch()]);
      } catch {
        setOperationError("El documento se eliminó, pero no se pudo actualizar la información. Actualiza antes de realizar otra operación.");
      }
    } catch (deleteError) {
      const message = getApiErrorMessage(deleteError);
      setDeleteError(message);
      toast.error(message);
    } finally {
      deleteInFlightRef.current = false;
    }
  }

  function receiptReviewContext(): string {
    const auth = useAuthStore.getState();
    return JSON.stringify([request.id, request.status, request.giof_work?.assignmentVersion, auth.user?.id, auth.user?.role?.code,
      Boolean(auth.accessToken), getQueryCacheAuthNamespace()]);
  }

  useLayoutEffect(() => {
    const invalidate = () => {
      if (reviewContextRef.current && reviewContextRef.current !== receiptReviewContext()) {
        sourceOperation.current?.abort();
        reviewGeneration.current += 1;
        sourceOperation.current = null;
        setSavingSource(false);
        reviewContextRef.current = null;
        setReceiptToReview(null);
        setReceiptForm(null);
        setResolvingDuplicate(false);
      }
    };
    invalidate();
    return useAuthStore.subscribe(invalidate);
  }, [request.id, request.status, request.giof_work?.assignmentVersion]);

  useEffect(() => () => { sourceOperation.current?.abort(); reviewContextRef.current = null; }, []);
  const consumedSourceTarget = useRef<unknown>(null);
  // El aviso por lectura fallida se retira cuando la lectura se recupera, aunque el destino ya no esté pendiente.
  const sourceTargetReadFailed = useRef(false);
  const sourceTargetFrame = useRef({ target: receiptSourceTarget, context: manualContext });
  if (sourceTargetFrame.current.target !== receiptSourceTarget) sourceTargetFrame.current = { target: receiptSourceTarget, context: manualContext };
  useEffect(() => {
    const readsSettled = !receiptsLoading && !receiptsRefreshing && !isLoading && !reconcilingTags;
    if (readsSettled && !receiptsError && !error && sourceTargetReadFailed.current) {
      sourceTargetReadFailed.current = false;
      setOperationError(current => current === RECEIPT_SOURCE_TARGET_UNAVAILABLE ? null : current);
    }
    if (!receiptSourceTarget || consumedSourceTarget.current === receiptSourceTarget) return;
    if (receiptSourceTarget.requestId !== request.id || readOnly || sourceTargetFrame.current.context !== manualContext) {
      consumedSourceTarget.current = receiptSourceTarget;
      onReceiptSourceTargetConsumed?.();
      return;
    }
    if (receiptsLoading || receiptsRefreshing || isLoading || reconcilingTags) return;
    // Keep the target pending on failed reads (a recovered read still opens it), but say why nothing opened.
    if (receiptsError || error) { sourceTargetReadFailed.current = true; setOperationError(RECEIPT_SOURCE_TARGET_UNAVAILABLE); return; }
    const matches = receipts.filter(review => review.receipt.request_id === request.id
      && review.receipt.id === receiptSourceTarget.receiptId && review.receipt.document_id === receiptSourceTarget.documentId);
    const document = documents.find(item => item.id === receiptSourceTarget.documentId && item.payment_request_id === request.id && !item.deleted_at);
    consumedSourceTarget.current = receiptSourceTarget;
    onReceiptSourceTargetConsumed?.();
    if (matches.length !== 1 || !document || !canManageActions) { setOperationError(RECEIPT_SOURCE_TARGET_UNAVAILABLE); return; }
    openReceiptReview(matches[0]);
  }, [receiptSourceTarget, request.id, manualContext, receipts, documents, receiptsLoading, receiptsRefreshing, isLoading, receiptsError, error, reconcilingTags, canManageActions, readOnly]);

  useEffect(() => {
    if (receiptToReview && reviewContextRef.current === receiptReviewContext()) {
      const field = document.getElementById("receipt-provider");
      field?.focus({ preventScroll: true });
      field?.scrollIntoView?.({ block: "center" });
    }
  }, [receiptToReview?.receipt.id]);

  function openReceiptReview(receiptReview: RequestReceiptReview): void {
    if (effectiveStructuredReportLocked || tagOperationRef.current || reconcilingTags) return;
    reviewContextRef.current = receiptReviewContext();
    reviewGeneration.current += 1;
    setReceiptToReview(receiptReview);
    setReceiptForm(getReceiptReviewFormState(receiptReview));
    setIssuerIdentityTouched(false);
    setOperationError(null);
    setSourceReloadRequired(false);
    setReviewNotice(null);
  }

  function closeReceiptReview(): void {
    reviewGeneration.current += 1;
    sourceOperation.current?.abort();
    sourceOperation.current = null;
    setSavingSource(false);
    reviewContextRef.current = null;
    setReceiptToReview(null);
    setReceiptForm(null);
    setResolvingDuplicate(false);
    setReviewNotice(null);
  }

  function openReceiptConfirm(receiptReview: RequestReceiptReview): void {
    if (effectiveStructuredReportLocked || tagOperationRef.current || reconcilingTags || !canConfirmReceiptReview(receiptReview, documents.find((document) => document.id === receiptReview.receipt.document_id))) return;
    setReceiptToConfirm(receiptReview);
    setOperationError(null);
  }

  function closeReceiptConfirm(): void {
    setReceiptToConfirm(null);
  }

  function moveReceiptConfirmToReview(): void {
    if (!receiptToConfirm) return;
    const nextReceiptReview = receiptToConfirm;
    closeReceiptConfirm();
    openReceiptReview(nextReceiptReview);
  }

  function updateReceiptFormField(
    field: keyof ReceiptReviewFormState,
    value: string,
  ): void {
    if (field === "issuer_document_type" || field === "issuer_document_number") setIssuerIdentityTouched(true);
    setReceiptForm((current) =>
      current ? { ...current, [field]: value } : current,
    );
  }

  async function handleSaveReceiptReview(): Promise<void> {
    if (!receiptToReview || !receiptForm || !canManageActions || resolvingDuplicate || effectiveStructuredReportLocked || tagOperationRef.current || reviewContextRef.current !== receiptReviewContext())
      return;
    const context = reviewContextRef.current;
    const generation = reviewGeneration.current;
    if (sourceOperation.current || sourceReloadRequired) return;
    let sourceCommitted = false;
    if (!isValidPartyDocumentNumber(receiptForm.issuer_document_type, receiptForm.issuer_document_number.trim().toUpperCase())) {
      setIssuerIdentityTouched(true);
      return;
    }
    if (receiptCurrencyMismatch) return;
    try {
      setOperationError(null);
      setReviewNotice(null);
      const source = coherentReceiptSource(receiptToReview, request.id);
      if (source) {
        if (!source.expectation || !/^[a-f0-9]{64}$/.test(source.expectation)) {
          setSourceReloadRequired(true);
          setOperationError("Recarga el comprobante para revisar su estado actual.");
          return;
        }
        const controller = new AbortController();
        sourceOperation.current = controller;
        setSavingSource(true);
        const payload = getReceiptReviewPayload(receiptForm, receiptToReview);
        const baseline = getReceiptReviewPayload(getReceiptReviewFormState(receiptToReview), receiptToReview);
        const corrections = Object.fromEntries(Object.entries(payload).filter(([key, value]) =>
          key !== "request_allocation_id" && value !== undefined && value !== baseline[key as keyof typeof baseline]));
        const accepted = await saveAndConfirmReceipt(request.id, receiptToReview.receipt.id, { expectation: source.expectation, corrections }, controller.signal);
        sourceCommitted = true;
        if (accepted.receipt_id !== source.receipt_id || accepted.row_id !== source.row_id || accepted.report_id !== source.report_id) throw new Error("La respuesta no corresponde a la fuente revisada.");
        if (controller.signal.aborted || context !== reviewContextRef.current || context !== receiptReviewContext()) return;
        // El POST confirma; las lecturas siguientes no repiten la mutación ni simulan importes.
        setSourceReloadRequired(true);
        await reloadSourceReceipt(controller);
        if (controller.signal.aborted || context !== reviewContextRef.current || context !== receiptReviewContext()) return;
        toast.success("Cambios guardados y confirmados");
        closeReceiptReview();
        return;
      }
      const updatedReceipt = await updateReceiptReview(
        request.id,
        receiptToReview.receipt.id,
        getReceiptReviewPayload(receiptForm, receiptToReview),
      );
      if (generation !== reviewGeneration.current || context !== reviewContextRef.current || context !== receiptReviewContext()) return;
      upsertReceipt?.(updatedReceipt);
      toast.success("Datos del comprobante actualizados");
      closeReceiptReview();
      await refetchReceipts({ background: true });
    } catch (reviewError) {
      if (generation !== reviewGeneration.current || context !== reviewContextRef.current || context !== receiptReviewContext()) return;
      // Without a response the write may have committed: never offer a blind resend.
      const lostResponse = !sourceCommitted && isLostSaveResponse(reviewError);
      const message = sourceCommitted ? "El servidor confirmó los cambios; falta recargar el comprobante y el informe. No vuelvas a enviar la corrección."
        : lostResponse ? RECEIPT_SAVE_OUTCOME_UNKNOWN : getApiErrorMessage(reviewError);
      setOperationError(message);
      if (sourceIncluded || lostResponse) setSourceReloadRequired(true);
      toast.error(message);
    } finally {
      if (generation === reviewGeneration.current && context === reviewContextRef.current && context === receiptReviewContext()) {
        sourceOperation.current = null;
        setSavingSource(false);
      }
    }
  }

  async function reloadSourceReceipt(controller = new AbortController(), { refillForm = false } = {}): Promise<void> {
    if (!receiptToReview) return;
    const context = reviewContextRef.current;
    const fresh = await api.get<RequestReceiptReview>(`/requests/${request.id}/receipts/${receiptToReview.receipt.id}`, { signal: controller.signal });
    const [, , refund] = await Promise.all([refetchReceipts({ background: true, throwOnError: true }), reportResource?.refetchOrThrow({ background: true }), globalRefundResource?.refetchAfterWrite()]);
    if (controller.signal.aborted || context !== reviewContextRef.current || context !== receiptReviewContext()) return;
    if (globalRefundResource && !refund) throw new Error("No se pudo actualizar la validación de devolución. Recarga el comprobante.");
    if (fresh.receipt.id !== receiptToReview.receipt.id || fresh.receipt.request_id !== request.id || fresh.receipt.document_id !== receiptToReview.receipt.document_id) throw new Error("El comprobante ya no corresponde a este archivo.");
    setReceiptToReview(fresh);
    upsertReceipt?.(fresh);
    setSourceReloadRequired(false);
    setOperationError(null);
    if (refillForm) {
      // An explicit reload shows what is stored; keeping a stale draft could overwrite someone else's save.
      setReceiptForm(getReceiptReviewFormState(fresh));
      setIssuerIdentityTouched(false);
      setReviewNotice(RECEIPT_RELOADED_NOTICE);
    }
  }

  async function handleConfirmReceiptReview(): Promise<void> {
    if (!receiptToConfirm || effectiveStructuredReportLocked || tagOperationRef.current || !canConfirmReceiptReview(receiptToConfirm, documents.find((document) => document.id === receiptToConfirm.receipt.document_id))) return;
    try {
      setOperationError(null);
      const confirmedReceipt = await confirmReceiptReview(
        request.id,
        receiptToConfirm.receipt.id,
      );
      upsertReceipt?.(confirmedReceipt);
      toast.success("Datos del comprobante confirmados");
      closeReceiptConfirm();
      await refetchReceipts({ background: true });
    } catch (confirmError) {
      const message = getApiErrorMessage(confirmError);
      setOperationError(message);
      toast.error(message);
    }
  }

  async function handleRetryReceiptOcr(
    receiptReview: RequestReceiptReview,
  ): Promise<void> {
    if (effectiveStructuredReportLocked || retryingReceiptOcr || tagOperationRef.current) return;
    try {
      setOperationError(null);
      const terminal = await retryReceiptOcr(
        request.id,
        receiptReview.receipt.id,
      );
      upsertReceipt?.(terminal);
      if (terminal.receipt.ocr_status === REQUEST_RECEIPT_OCR_STATUS.SUCCESS) {
        toast.success("Lectura completada. Revisa y confirma los datos.");
      } else if (
        terminal.receipt.ocr_status ===
        REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW
      ) {
        toast.success("Lectura completada con datos pendientes de revisión.");
      } else {
        const message =
          terminal.retry_reason === "OCR_TIMEOUT"
            ? "La lectura superó el tiempo límite. Revisa los datos manualmente o vuelve a intentar."
            : "La lectura no pudo completarse. Revisa los datos manualmente o vuelve a intentar.";
        setOperationError(message);
        toast.error(message);
      }
    } catch (retryError) {
      const message = getApiErrorMessage(retryError);
      setOperationError(message);
      toast.error(message);
    }
  }

  function renderDocumentRows(
    rows: RequestDocument[],
    options: { readOnly?: boolean; hideOcr?: boolean; reportVersion?: "latest" | "historical" } = {},
  ): ReactNode {
    if (rows.length === 0)
      return (
        <p className="text-sm text-muted-foreground">
          Sin documentos adjuntos.
        </p>
      );

    return (
      <div className="space-y-3">
        {rows.map((document) => {
          const documentWebUrl = getRequestDocumentWebUrl(document);
          const receiptReview = receipts.find(
            (item) => item.receipt?.document_id === document.id,
          );
          const manualCandidate = isAdvanceSettlement && isFileManualCategory(document);
          const manualEligible = manualCandidate && isFileManualEligible(document, receiptReview);
          const detailManualRow = readOnly ? getReadOnlyManualRow(document) : undefined;
          const manualRows = readOnly ? (detailManualRow ? [detailManualRow] : [])
            : reportResource?.report?.rows?.filter(item => item.request_document_id === document.id) ?? [];
          const manualRow = manualRows.length === 1 ? manualRows[0] : undefined;
          const manualAllocationId = getManualAllocationId(document);
          const manualAllocations = getManualAllocations(document);
          const manualAllocationValid = manualAllocations.some(item => item.id === manualAllocationId);
          const manualReportReady = detailReportKnown && (readOnly && manualRow && document.document_category !== REQUEST_DOCUMENT_CATEGORY.OTHER
            || !receiptsLoading && !receiptsRefreshing && !receiptsError && (!readOnly || detailReceiptsKnown));
          // Confirmar datos fiscales no crea la fila del informe. No anunciar ausencia
          // mientras el recurso compartido todavía se está leyendo o tiene error.
          const hasFiscalReportRow = reportResource?.report?.rows?.some(row =>
            row.request_id === request.id && row.report_id === reportResource.report?.id &&
            (row.request_receipt_id === receiptReview?.receipt.id || row.request_document_id === document.id));
          const confirmedReceiptLabel = isAdvanceSettlement
            ? !manualReportReady ? "Datos confirmados · verificando informe"
              : hasFiscalReportRow ? "Datos confirmados" : "Datos confirmados · falta incluir en el informe"
            : "Datos confirmados";
          const shouldShowReceiptReview =
            !manualEligible &&
            isFiscalReceiptDocument(document) &&
            (!isSupplierPayment ||
              document.document_category ===
                REQUEST_DOCUMENT_CATEGORY.INVOICE ||
              document.document_category ===
                REQUEST_DOCUMENT_CATEGORY.SALES_RECEIPT) &&
            !options.hideOcr &&
            (receiptsLoading || receiptReview);
          const otherMetadata = document.document_category === REQUEST_DOCUMENT_CATEGORY.OTHER
            ? getOtherDocumentBusinessMetadata(document) : null;
          const documentDisplayName = getRequestDocumentBusinessDisplayName(document);
          const showPoaTag = isAdvanceSettlement && !manualEligible && !options.readOnly &&
            isFiscalReceiptDocument(document) &&
            document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA;
          const poaTagBlockReason = showPoaTag
            ? getPoaTagBlockReason(document, receiptReview) : null;
          const poaValue = poaDrafts[document.id] ?? receiptReview?.receipt.request_allocation_id ?? "";
          const supplierProjectedDocument = isSupplierPayment
            ? effectiveSupplierEvidence.evidence?.documents.find(
                (projectedDocument) => projectedDocument.id === document.id,
              )
            : undefined;

          return (
            <div
              key={document.id}
              id={`request-document-${document.id}`}
              tabIndex={-1}
              className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 gap-3 overflow-hidden">
                <FileText className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate text-sm font-medium">
                    {documentDisplayName}
                  </p>
                  {options.reportVersion && <p className="text-xs text-muted-foreground">
                    {options.reportVersion === "latest" ? "Último informe generado" : "Histórico"} · Generado: {formatRequestDateTime(
                      options.reportVersion === "latest" ? reportResource?.report?.exported_at ?? document.created_at
                        : typeof document.metadata_json?.generated_at === "string" ? document.metadata_json.generated_at : document.created_at)}
                  </p>}
                  {otherMetadata && otherMetadata.titleSource !== "LEGACY" ? (
                    <p className="break-words text-xs text-muted-foreground">
                      {otherMetadata.titleSource === "CUSTOM" ? "Nombre personalizado" : "Nombre del archivo original"} · Archivo original: {otherMetadata.originalFilename}
                    </p>
                  ) : null}
                  {otherMetadata?.titleSource === "LEGACY" ? (
                    <p className="text-xs text-muted-foreground">
                      Nombre personalizado no registrado
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                    <Badge variant="secondary">
                      {getRequestDocumentCategoryLabel(
                        document.document_category,
                      )}
                    </Badge>
                    <RequestDocumentProvenanceBadge document={document} />
                    <span>
                      {getRequestDocumentMimeLabel(document.mime_type)}
                    </span>
                    <span>
                      {formatRequestDocumentSize(document.size_bytes)}
                    </span>
                    <span>
                      Subido: {formatRequestDateTime(document.created_at)}
                    </span>
                    <span>
                      Almacenado en:{" "}
                      {getRequestDocumentStorageProviderLabel(
                        document.storage_provider,
                      )}
                    </span>
                    <span>
                      Estado:{" "}
                      {getRequestDocumentUploadStatusLabel(
                        document.upload_status,
                      )}
                    </span>
                  </div>
                  {supplierProjectedDocument ? (
                    <p className="max-w-full break-words text-xs font-medium">
                      {getSupplierDocumentStatusText(supplierProjectedDocument)}
                    </p>
                  ) : null}
                  {manualCandidate && !manualEligible && fileManualBlockReason(receiptReview) && <p className="text-xs text-muted-foreground">{fileManualBlockReason(receiptReview)}</p>}
                  {manualEligible && manualRow && <div className="text-sm">
                    <p>{manualRow.purchase_date?.slice(0, 10)} · {manualRow.detail} · {formatRequestCurrency(Number(manualRow.amount), manualRow.currency)}</p>
                    <p>POA: {displayAllocationGroups.some(item => item.id === manualRow.request_allocation_id) ? getPlanningLineDisplay(displayAllocationGroups.find(item => item.id === manualRow.request_allocation_id)!) : manualRow.request_allocation_id}</p>
                  </div>}
                  {manualEligible && !options.readOnly && canManageActions && <div className="space-y-2 rounded-md border p-2">
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" aria-label={`Seleccionar ${documentDisplayName} para asignar POA`}
                        checked={selectedManualIds.has(document.id) && canStageManualPoa(document)} disabled={!canStageManualPoa(document)}
                        onChange={event => {
                          if (!canStageManualPoa(document)) return;
                          const checked = event.target.checked;
                          setSelectedManualIds(current => { const next = new Set(current); if (checked) next.add(document.id); else next.delete(document.id); return next; });
                        }} />
                      Seleccionar para asignar POA
                    </label>
                    <RequestPoaSelect allocations={manualAllocations} value={manualAllocationId} disabled={!canStageManualPoa(document)}
                      label={`POA de ${documentDisplayName}`} describedBy={`manual-poa-help-${document.id}`}
                      onValueChange={value => setManualPoaDrafts(current => ({ ...current, [document.id]: value }))} />
                    <p id={`manual-poa-help-${document.id}`} className="text-xs text-muted-foreground">
                      {!manualAllocationValid ? "Selecciona una línea POA para registrar el gasto." : manualAllocationId !== manualRow?.request_allocation_id ? "Asignación pendiente. Se asignará al guardar el gasto." : "POA guardada en el gasto."}
                    </p>
                  </div>}
                  {manualEligible && !manualReportReady && <div className="text-xs"><p role="status">{readOnly
                    ? reportResource?.error || receiptsError ? "No se pudo verificar el informe y las lecturas del archivo." : "Cargando informe para verificar el gasto..."
                    : reportResource?.isLoading || reportResource?.isRefreshing ? "Cargando informe para verificar el gasto..." : "No se pudo verificar el informe y las lecturas del archivo."}</p>
                    {(!readOnly || reportResource?.error || receiptsError) &&
                    <Button type="button" variant="outline" size="sm" disabled={reportResource?.isLoading || reportResource?.isRefreshing || receiptsLoading || receiptsRefreshing} onClick={() => void Promise.all([reportResource?.refetchOrThrow({ background: true }), refetchReceipts({ background: true })]).catch(() => undefined)}>Reintentar carga del gasto</Button>
                    }
                  </div>}
                  {showPoaTag && (
                    <div className="space-y-2 rounded-md border p-2">
                      {poaTagBlockReason ? (
                        <p className="text-xs text-muted-foreground">{poaTagBlockReason}</p>
                      ) : (
                        <>
                          <label className="flex items-center gap-2 text-xs">
                            <input type="checkbox"
                              aria-label={`Seleccionar ${documentDisplayName} para asignar POA`}
                              checked={Boolean(receiptReview && selectedReceiptIds.has(receiptReview.receipt.id))}
                              disabled={receiptMutationBusy || Boolean(receiptToReview || receiptToConfirm)}
                              onChange={(event) => {
                                const checked = event.target.checked;
                                if (!receiptReview || getPoaTagBlockReason(document, receiptReview)) return;
                                setSelectedReceiptIds((current) => {
                                  const next = new Set(current);
                                  if (checked) next.add(receiptReview.receipt.id);
                                  else next.delete(receiptReview.receipt.id);
                                  return next;
                                });
                              }} />
                            Seleccionar para asignar POA
                          </label>
                          <p className="text-xs text-muted-foreground">
                            Asigna la POA y luego confirma los datos del comprobante. Si cambias la POA después de confirmar, tendrás que confirmar de nuevo. Esto no lo agrega al informe.
                          </p>
                          <RequestPoaSelect value={poaValue} disabled={receiptMutationBusy || Boolean(receiptToReview || receiptToConfirm)}
                            label={`POA de ${documentDisplayName}`} currency={request.currency}
                            allocations={allocationGroups.filter(item => !item.payment_request_id || item.payment_request_id === request.id)}
                            onValueChange={(value) => setPoaDrafts((current) => ({ ...current, [document.id]: value }))} />
                          <Button type="button" size="sm" variant="outline"
                            aria-label={`Guardar POA de ${documentDisplayName}`}
                            disabled={receiptMutationBusy || Boolean(receiptToReview || receiptToConfirm) || !poaValue || poaValue === receiptReview?.receipt.request_allocation_id}
                            onClick={() => void handleTagReceipt(document.id)}>
                            {taggingReceiptId === receiptReview?.receipt.id ? "Guardando POA..." : "Guardar POA"}
                          </Button>
                        </>
                      )}
                      {poaErrors[document.id] && <p role="alert" className="text-xs text-destructive">{poaErrors[document.id]}</p>}
                      {poaSuccesses[document.id] && <p role="status" className="text-xs">POA asignada. Revisa y confirma nuevamente los datos antes de incluirlos en el informe.</p>}
                      {receiptReview && pendingTagTargets[receiptReview.receipt.id] && !poaErrors[document.id] &&
                        <p role="status" className="text-xs">Asignación pendiente de verificar o reintentar.</p>}
                    </div>
                  )}
                  {shouldShowReceiptReview && (
                    <div
                      className="mt-2 w-full min-w-0 rounded-md bg-muted p-2 text-xs sm:p-3"
                      role="status"
                      aria-live="polite"
                      aria-atomic="true"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={getReceiptStatusVariant(receiptReview)}>
                          {getReceiptStatusLabel(receiptReview, confirmedReceiptLabel)}
                        </Badge>
                        <span className="text-muted-foreground">
                          Lectura automática del comprobante
                        </span>
                      </div>
                      {receiptReview ? (
                        <div className="mt-2 space-y-1 break-words text-muted-foreground">
                          <p>{getReceiptValueSummary(receiptReview)}</p>
                          {receiptReview.receipt.issuer_document_number && (
                            <p>
                              {isKnownIssuerDocumentType(receiptReview.receipt.issuer_document_type) ? receiptReview.receipt.issuer_document_type : "Documento del emisor"}:{" "}
                              {receiptReview.receipt.issuer_document_number}
                            </p>
                          )}
                          {receiptReview.receipt.issue_date && (
                            <p>Fecha: {receiptReview.receipt.issue_date}</p>
                          )}
                          <ReceiptDateWindowNotice review={receiptReview} />
                          {!receiptReview.receipt.confirmed_at && (
                            <div className="space-y-2 rounded-md border border-primary/30 bg-background p-2">
                              <p className="font-medium text-foreground">
                                {isAdvanceSettlement
                                  ? "Confirma los datos para usar este comprobante en el Informe de rendición. "
                                  : "Confirma los datos de este comprobante. "}
                                Si algún valor no coincide, selecciona Revisar
                                datos antes de confirmar.
                              </p>
                              {canManageActions && (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  className="min-h-11 min-w-11 max-w-full w-full sm:w-auto"
                                  onClick={() =>
                                    openReceiptReview(receiptReview)
                                  }
                                  autoFocus
                                >
                                  Revisar datos del comprobante
                                </Button>
                              )}
                            </div>
                          )}
                          {receiptReview.latest_extraction?.error_message && (
                            <p>
                              Necesita revisión manual para completar la
                              información.
                            </p>
                          )}
                          {receiptReview.duplicate_candidates.length > 0 && (
                            <p>
                              Ya existe un comprobante con la misma serie y
                              número en otra solicitud activa.
                            </p>
                          )}
                          <ReceiptCandidateViewer
                            review={receiptReview}
                            onRefresh={() => effectiveReceiptsResource.refetch()}
                          />
                          <ReceiptDuplicateSummary review={receiptReview} />
                        </div>
                      ) : (
                        <p className="mt-2 text-muted-foreground">
                          Estamos leyendo el comprobante para ayudarte a validar
                          sus datos.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                {manualEligible && !options.readOnly && canManageActions && <Button id={`manual-expense-${document.id}`} type="button" size="sm" disabled={!manualReportReady || !manualAllocationValid || manualRows.length > 1 || Boolean(manualRow && manualRow.row_type !== "MANUAL_EXTRA")}
                  onClick={() => setManualDocumentId(document.id)}>{manualRow ? "Editar gasto" : "Registrar gasto"}</Button>}
                {manualEligible && manualRow && manualRow.row_type !== "MANUAL_EXTRA" && <p className="text-xs">Este archivo ya está incluido por la vía fiscal. Revisa la fila del informe.</p>}
                {manualEligible && manualRows.length > 1 && <p className="text-xs">Hay más de una fila para este archivo. Revisa el informe antes de continuar.</p>}
                {!manualEligible && receiptReview && !readOnly && !effectiveStructuredReportLocked &&
                  (roleCode === ROLE_CODE.GIOF_GESTOR || roleCode === ROLE_CODE.GIOF_MANAGER) &&
                  receiptReview.receipt.duplicate_status !== REQUEST_RECEIPT_DUPLICATE_STATUS.UNIQUE && (
                    <Button type="button" variant="outline" onClick={() => openReceiptReview(receiptReview)}>
                      {receiptReview.duplicate_classification_reason === REQUEST_RECEIPT_CLASSIFICATION_REASON.FISCAL_MATCH ||
                        receiptReview.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.DUPLICATE_CONFIRMED ||
                        receiptReview.receipt.duplicate_status === REQUEST_RECEIPT_DUPLICATE_STATUS.NOT_DUPLICATE_REVIEWED ||
                        (receiptReview.duplicate_classification_reason === undefined && receiptReview.duplicate_candidates.length > 0)
                        ? "Revisar duplicado" : "Revisar clasificación"}
                    </Button>
                  )}
                {documentWebUrl && (!options.reportVersion || presentationContext === "giof" && !authLoading && Boolean(user?.id)) ? (
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="min-h-11 min-w-11 max-w-full w-full sm:w-auto"
                  >
                    <a
                      href={documentWebUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={
                        options.readOnly
                          ? `Ver documento ${documentDisplayName} (se abre en una pestaña nueva)`
                          : `Ver documento ${documentDisplayName}`
                      }
                    >
                      <ExternalLink className="size-4" />
                      Ver documento
                    </a>
                  </Button>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {options.reportVersion ? options.reportVersion === "latest" ? "Consulta la vista del informe en la sección de rendición." : "Archivo histórico conservado." : "Enlace no disponible"}
                  </p>
                )}
                {!manualEligible && receiptReview &&
                  !options.readOnly &&
                  canManageActions &&
                  receiptReview.receipt.confirmed_at && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11 min-w-11 max-w-full w-full sm:w-auto"
                      onClick={() => openReceiptReview(receiptReview)}
                    >
                      Revisar datos
                    </Button>
                  )}
                {!manualEligible && receiptReview &&
                  !options.readOnly &&
                  canManageActions &&
                   canConfirmReceiptReview(receiptReview, document) && (
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-11 min-w-11 max-w-full w-full sm:w-auto"
                      onClick={() => openReceiptConfirm(receiptReview)}
                      // Same guard as openReceiptConfirm: a POA save and its reads come first.
                      disabled={confirmingReceipt || Boolean(taggingReceiptId) || reconcilingTags}
                    >
                      {confirmingReceipt ? "Confirmando..." : "Confirmar datos"}
                    </Button>
                  )}
                {!manualEligible && receiptReview &&
                  !options.readOnly &&
                  canManageActions &&
                  // Igual que el backend: solo los roles operativos GIOF.
                  isGiofOperationalRole(roleCode) &&
                  (receiptReview.receipt.ocr_status ===
                    REQUEST_RECEIPT_OCR_STATUS.FAILED ||
                    receiptReview.receipt.ocr_status ===
                      REQUEST_RECEIPT_OCR_STATUS.REQUIRES_REVIEW) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11 min-w-11 max-w-full w-full sm:w-auto"
                      onClick={() => void handleRetryReceiptOcr(receiptReview)}
                      disabled={retryingReceiptOcr}
                    >
                      {retryingReceiptOcr
                        ? "Reintentando lectura..."
                        : "Reintentar lectura"}
                    </Button>
                  )}
                {!options.readOnly &&
                  (canManageActions ||
                    (canManageReturnProofWhileLocked &&
                      document.document_category ===
                        REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF)) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11 min-w-11 max-w-full w-full sm:w-auto"
                      aria-label={`Eliminar ${documentDisplayName}`}
                      onClick={(event) => {
                        deleteFocusReturnRef.current =
                          event.currentTarget.closest<HTMLElement>("article") ??
                          event.currentTarget;
                        setDeleteError(null);
                        setDocumentToDelete(document.id);
                      }}
                      disabled={deleting || linkedGlobalProofIds.has(document.id)}
                      title={linkedGlobalProofIds.has(document.id) ? "Quita el vínculo de la operación primero" : undefined}
                    >
                      <Trash2 className="size-4" />
                      {deleting && documentToDelete === document.id
                        ? "Eliminando..."
                        : "Eliminar"}
                    </Button>
                  )}
                {linkedGlobalProofIds.has(document.id) && <p className="text-xs text-muted-foreground">Quita el vínculo de la operación primero para eliminar esta constancia.</p>}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  function renderSupplierCategoryCard(
    card: SupplierDocumentCategoryCard,
  ): ReactNode {
    const categoryDocuments = requestLevelGeneralDocuments.filter(
      (document) => document.document_category === card.category,
    );
    const isOther = card.category === REQUEST_DOCUMENT_CATEGORY.OTHER;
    const hasAttachedDocument = categoryDocuments.some((document) => {
      const projection = effectiveSupplierEvidence.evidence?.documents.find((entry) => entry.id === document.id);
      return document.payment_request_id === request.id && !document.deleted_at &&
        (document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.PERMANENT ||
          document.upload_status === REQUEST_DOCUMENT_UPLOAD_STATUS.SYNCED) &&
        (!projection || projection.activity_state === SUPPLIER_DOCUMENT_ACTIVITY_STATE.ACTIVE);
    });
    const suggestedCondition = canManageActions && !hasAttachedDocument
      ? suggestedDocumentConditions[card.category]
      : undefined;
    const item: RequiredDocumentChecklistItem = {
      key: `supplier-${card.category}`,
      category: card.category,
      label: card.label,
      description: "",
      required: false,
      satisfied: categoryDocuments.length > 0,
      acceptedFormatsLabel: card.formats,
      missingMessage: "",
    };

    return (
      <article
        key={card.category}
        data-testid={`supplier-category-${card.category}`}
        data-category={card.category}
        className={cn(
          "space-y-3 rounded-md border p-4",
          suggestedCondition &&
            "border-amber-600 bg-amber-50 dark:border-amber-400 dark:bg-amber-950/20",
        )}
        id={`supplier-category-${card.category}`}
        aria-label={card.label}
        tabIndex={-1}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold">{card.label}</h4>
              {card.supportsOcr ? (
                <Badge variant="outline">Lectura automática</Badge>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">{card.formats}</p>
          </div>
          {canManageActions ? (
            isOther ? null : (
              <ChecklistAttachButton
                item={item}
                disabled={uploadActionsDisabled}
                isUploading={activeUploadAction === card.category}
                onAttach={handleChecklistAttach}
                onBeforeSelect={showDocumentInformation}
              />
            )
          ) : null}
        </div>
        {suggestedCondition ? (
          <div className="space-y-1 text-sm">
            <p className="font-medium text-amber-950 dark:text-amber-100">Documento sugerido</p>
            <p className="text-amber-950 dark:text-amber-100">{suggestedCondition}</p>
          </div>
        ) : null}
        {isOther ? (
          canManageActions ? (
            <div className="grid grid-cols-1 gap-3 rounded-md bg-muted/40 p-3 sm:grid-cols-2 sm:items-end">
              <div className="space-y-2 sm:col-span-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="supplier-other-display-name"
                >
                  Nombre del documento
                </label>
                <Input
                  ref={otherTitleInputRef}
                  id="supplier-other-display-name"
                  value={otherDisplayName}
                  maxLength={121}
                  aria-invalid={otherTitleError ? true : undefined}
                  aria-describedby={`supplier-other-title-description${otherTitleError ? " supplier-other-title-error" : ""}`}
                  className="min-h-11 max-w-full"
                  disabled={uploadActionsDisabled}
                  onChange={(event) =>
                    handleOtherTitleChange(event.target.value)
                  }
                  onBlur={() =>
                    setOtherTitleError(
                      otherDisplayName.trim() ? validateOtherDocumentDisplayName(otherDisplayName) : null,
                    )
                  }
                />
                <p
                  id="supplier-other-title-description"
                  className="text-xs text-muted-foreground"
                >
                   Nombre opcional de 3 a 120 caracteres. En blanco se usa el nombre original del archivo.
                </p>
                {otherTitleError ? (
                  <p
                    id="supplier-other-title-error"
                    role="alert"
                    className="text-xs text-destructive"
                  >
                    {otherTitleError}
                  </p>
                ) : null}
              </div>
              <div className="space-y-2">
                <label
                  className="text-sm font-medium"
                  htmlFor="supplier-other-file"
                >
                  Archivo
                </label>
                <Input
                  ref={otherFileInputRef}
                  id="supplier-other-file"
                  type="file"
                  aria-label="Archivo de Otros documentos"
                  accept={getRequestDocumentAccept(
                    REQUEST_DOCUMENT_CATEGORY.OTHER,
                  )}
                  aria-invalid={otherFileError ? true : undefined}
                  aria-describedby={`supplier-other-file-description${otherFileError ? " supplier-other-file-error" : ""}`}
                  className="min-h-11 max-w-full"
                  disabled={
                    uploadActionsDisabled ||
                   (Boolean(otherDisplayName.trim()) && validateOtherDocumentDisplayName(otherDisplayName) !== null)
                  }
                  onChange={(event) =>
                    handleOtherFileChange(event.target.files)
                  }
                />
                <p
                  id="supplier-other-file-description"
                  className="text-xs text-muted-foreground"
                >
                   Selecciona un archivo; el nombre es opcional.
                </p>
                {otherFileError ? (
                  <p
                    id="supplier-other-file-error"
                    role="alert"
                    className="text-xs text-destructive"
                  >
                    {otherFileError}
                  </p>
                ) : null}
              </div>
              <Button
                type="button"
                className="min-h-11 min-w-11 max-w-full sm:justify-self-start"
                aria-label="Adjuntar Otros documentos"
                aria-describedby="supplier-other-title-description supplier-other-file-description"
                disabled={
                  uploadActionsDisabled ||
                  !otherFile ||
                  Boolean(otherTitleError) ||
                  Boolean(otherFileError) ||
                   (Boolean(otherDisplayName.trim()) && validateOtherDocumentDisplayName(otherDisplayName) !== null)
                }
                onClick={() => void handleOtherUpload()}
              >
                <Upload className="size-4" />
                {activeUploadAction === REQUEST_DOCUMENT_CATEGORY.OTHER
                  ? "Adjuntando..."
                  : "Adjuntar"}
              </Button>
              {otherFile ? (
                <p className="text-xs text-muted-foreground sm:col-span-2">
                  Archivo seleccionado: {otherFile.name}
                </p>
              ) : null}
              {otherUploadStatus ? (
                <p
                  role="status"
                  aria-live="polite"
                  className="text-xs text-muted-foreground sm:col-span-2"
                >
                  {otherUploadStatus}
                </p>
              ) : null}
            </div>
          ) : null
        ) : null}
        {card.category === REQUEST_DOCUMENT_CATEGORY.CONTRACT ? (
          <>
            {request.currency === REQUEST_CURRENCY.USD ? (
              <p className="text-xs text-muted-foreground">
                Opcional para solicitudes en dólares. El umbral de ½ UIT solo se
                aplica a solicitudes en soles.
              </p>
            ) : null}
            {showContractRecommendation ? (
              <Alert
                aria-label="Recomendación de contrato"
                role="status"
                className="border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100"
              >
                <Info className="h-4 w-4" />
                <AlertDescription>
                  El total en soles alcanza o supera ½ UIT del año de la
                  solicitud. Es recomendable adjuntar un contrato o convenio
                  PDF, pero no es obligatorio para continuar.
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        ) : null}
        {effectiveSupplierEvidence.evidence === null && categoryDocuments.length === 0 ? (
          <div aria-busy={supplierEvidencePending}>
            {supplierEvidencePending ? <Skeleton className="h-8 w-full" /> : <p className="text-xs text-muted-foreground">Documentos no disponibles</p>}
          </div>
        ) : renderDocumentRows(categoryDocuments)}
      </article>
    );
  }

  function renderSupplierDocumentGroups(): ReactNode {
    const authoritativeDocuments =
      effectiveSupplierEvidence.evidence?.documents ?? [];
    const validPrimaryCount = authoritativeDocuments.filter(
      (document) =>
        document.eligible &&
        SUPPLIER_PRIMARY_DOCUMENT_CARDS.some(
          (card) => card.category === document.effective_category,
        ),
    ).length;
    const primarySatisfied =
      effectiveSupplierEvidence.evidence?.primary_satisfied === true;
    const historicalReceipts = requestLevelGeneralDocuments.filter(
      (document) =>
        document.document_category === REQUEST_DOCUMENT_CATEGORY.RECEIPT,
    );
    const paymentProofs = requestLevelGeneralDocuments.filter(
      (document) =>
        document.document_category === REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF,
    );

    return (
      <div className="space-y-4">
        <section
          aria-labelledby="supplier-primary-documents-heading"
          className="space-y-3 rounded-md border p-4"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <h3
                ref={supplierPrimaryHeadingRef}
                id="supplier-primary-documents-heading"
                className="text-sm font-semibold"
                tabIndex={-1}
              >
                Documento principal
              </h3>
              <p className="text-xs text-muted-foreground">
                El requisito documental se cumple con Factura, RH, Boleta, Recibo de caja, Cotización o Contrato/convenio. Adjuntar un documento no aprueba la solicitud.
              </p>
            </div>
            <Badge
              variant={supplierEvidenceUnavailable ? "outline" : primarySatisfied ? "secondary" : "destructive"}
              aria-busy={supplierEvidencePending}
              role="status"
              aria-live="polite"
              aria-atomic="true"
              aria-label="Estado del requisito de documento principal"
            >
              {!supplierEvidenceUnavailable && (primarySatisfied ? (
                <CheckCircle2 className="mr-1 size-3.5" aria-hidden="true" />
              ) : (
                <XCircle className="mr-1 size-3.5" aria-hidden="true" />
              ))}
              {effectiveSupplierEvidence.evidence === null
                ? supplierEvidencePending ? "Cargando…" : "No disponible"
                : supplierEvidenceUnavailable
                  ? `Último estado confirmado · ${validPrimaryCount} válidos · ${primarySatisfied ? "cumplido" : "pendiente"}`
                  : primarySatisfied
                ? `Requisito cumplido · ${validPrimaryCount} ${validPrimaryCount === 1 ? "documento principal" : "documentos principales"}`
                : `Pendiente · ${validPrimaryCount} válidos`}
            </Badge>
          </div>
          <div
            data-testid="supplier-primary-grid"
            className="grid grid-cols-1 gap-3 md:grid-cols-2"
          >
            {SUPPLIER_PRIMARY_DOCUMENT_CARDS.map(renderSupplierCategoryCard)}
          </div>
        </section>

        <section
          aria-labelledby="supplier-other-main-documents-heading"
          className="space-y-3 rounded-md border p-4"
        >
          <h3 id="supplier-other-main-documents-heading" className="text-sm font-semibold">
            Otros documentos principales
          </h3>
          <p className="text-xs text-muted-foreground">
            Adjunta según el caso. Las recomendaciones no crean requisitos nuevos.
          </p>
          <div
            data-testid="supplier-complementary-grid"
            className="grid grid-cols-1 gap-3 md:grid-cols-2"
          >
            {SUPPLIER_COMPLEMENTARY_DOCUMENT_CARDS.map(
              renderSupplierCategoryCard,
            )}
          </div>
        </section>

        {!canManageActions ? (
          <p className="text-sm text-muted-foreground">
            {readOnly
              ? "Vista de solo lectura: los documentos se gestionan desde el flujo de edición del borrador."
              : permissionMessage}
          </p>
        ) : null}

        {historicalReceipts.length > 0 ? (
          <section
            aria-labelledby="supplier-historical-documents-heading"
            className="space-y-3 rounded-md border p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="supplier-historical-documents-heading"
                className="text-sm font-semibold"
              >
                Documentos históricos
              </h3>
              <Badge variant="outline">Solo lectura</Badge>
            </div>
            {renderDocumentRows(historicalReceipts, {
              readOnly: true,
              hideOcr: true,
            })}
          </section>
        ) : null}

        {paymentProofs.length > 0 ? (
          <section
            aria-labelledby="supplier-payment-proofs-heading"
            className="space-y-3 rounded-md border p-4"
          >
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="supplier-payment-proofs-heading"
                className="text-sm font-semibold"
              >
                Constancias de pago
              </h3>
              <Badge variant="outline">Solo lectura</Badge>
            </div>
            {renderDocumentRows(paymentProofs, {
              readOnly: true,
              hideOcr: true,
            })}
          </section>
        ) : null}
      </div>
    );
  }

  function renderAllocationGroups(): ReactNode {
    if (!hasAllocationDocumentGroups) return null;

    return (
      <section className="space-y-3" data-testid="allocation-documents-groups">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">
            Documentos asociados por línea POA
          </h3>
          <p className="text-xs text-muted-foreground">
            {isAdvance
              ? "Los documentos por línea son opcionales en esta etapa. Un único PXQ activo asociado a la solicitud, en cualquier línea o a nivel general, satisface el requisito."
              : "Los documentos asociados a cada línea POA son opcionales en esta etapa."}
          </p>
        </div>
        {allocationGroups.map((allocation, index) => {
          const allocationDocuments = getAllocationDocuments(
            allocation,
            documents,
          );
          const allocationChecklist = getAllocationChecklist();
          const allocationId = allocation.id;

          return (
            <div
              key={
                allocationId ?? `${allocation.budget_planning_line_id}-${index}`
              }
              className="space-y-3 rounded-md border p-4"
              data-testid="allocation-documents-group"
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h4 className="text-sm font-semibold">
                    Bloque {index + 1}: {getPlanningLineDisplay(allocation)}
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    {getAllocationSummary(allocation)}
                  </p>
                </div>
                 <Badge variant="outline">
                   {allocationDocuments.length > 0 ? "Con adjuntos" : "Opcional · sin adjuntos"}
                 </Badge>
              </div>
              {!allocationId && canManageActions && (
                <Alert>
                  <Info className="h-4 w-4" />
                  <AlertDescription>
                    Guarda el borrador para adjuntar documentos opcionales a
                    esta línea POA.
                  </AlertDescription>
                </Alert>
              )}
              <div className="space-y-3">
                {allocationChecklist.items.map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex gap-3">
                      {item.satisfied ? (
                        <CheckCircle2 className="mt-0.5 size-5 text-emerald-600" />
                      ) : item.required ? (
                        <XCircle className="mt-0.5 size-5 text-destructive" />
                      ) : (
                        <Info className="mt-0.5 size-5 text-muted-foreground" />
                      )}
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium">{item.label}</p>
                          <Badge
                            variant={
                              item.satisfied
                                ? "secondary"
                                : item.required
                                  ? "destructive"
                                  : "outline"
                            }
                          >
                            {item.satisfied
                              ? "Adjunto"
                              : item.required
                                ? "Pendiente"
                                : "Opcional"}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {item.description}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Formatos esperados: {item.acceptedFormatsLabel}.
                        </p>
                        {item.required && !item.satisfied && (
                          <p className="text-xs text-muted-foreground">
                            {item.missingMessage}
                          </p>
                        )}
                      </div>
                    </div>
                    {!item.satisfied && canManageActions && allocationId && (
                      <ChecklistAttachButton
                        item={item}
                        disabled={uploadActionsDisabled}
                        isUploading={
                          activeUploadAction ===
                          `${item.category}:${allocationId}`
                        }
                        onAttach={(nextCategory, nextFile) =>
                          handleAllocationChecklistAttach(
                            allocationId,
                            nextCategory,
                            nextFile,
                          )
                        }
                        onBeforeSelect={showDocumentInformation}
                      />
                    )}
                  </div>
                ))}
              </div>
              {renderDocumentRows(allocationDocuments)}
            </div>
          );
        })}
      </section>
    );
  }

  // Visibilidad estable: ignora los estados transitorios (lecturas, refrescos, diálogos) que sí
  // deshabilitan los controles, para que la barra no se desmonte en cada actualización.
  const assignableBatchReceiptCount = isAdvanceSettlement
    ? settlementReceiptDocuments.filter((document) => {
        const review = receipts.find((item) => item.receipt?.document_id === document.id);
        if (isFileManualEligible(document, review)) return true;
        return isFiscalReceiptDocument(document) &&
          document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA &&
          document.payment_request_id === request.id && !document.deleted_at &&
          document.scope_type === REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST &&
          !document.request_allocation_id && !legacyReceiptAllocationById.has(document.id) &&
          (!review || !review.receipt.request_allocation_id || !review.receipt.confirmed_at);
      }).length
    : 0;
  // El panel de asignación en lote solo aparece cuando hay algo que seleccionar o que recuperar.
  const batchPoaHasRecoveryState = Object.keys(pendingTagTargets).length > 0 || Boolean(poaErrors.refresh || poaErrors.batch) ||
    Boolean(receiptsError || error || reportResource?.error) || Boolean(manualBatchMessage) || Object.values(poaSuccesses).some(Boolean);

  function renderUploaderNotes(className: string): ReactNode {
    return (
      <div className={cn("space-y-1 text-xs", className)}>
        <p>Las constancias de pago se gestionan desde el pago correspondiente.</p>
        <p>
          Las constancias de devolución se adjuntan en la sección general
          de este paso. Después selecciona sus vínculos en las operaciones
          bancarias del paso 3.
        </p>
        <p>
          El Informe de rendición se genera desde la acción de
          rendición; no se adjunta manualmente en este cargador.
        </p>
      </div>
    );
  }

  function renderSettlementHowItWorks(): ReactNode {
    if (!settlementStepLayout) return null;
    return (
      <details className="rounded-md border p-3 text-sm" data-testid="settlement-how-it-works">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium">Cómo funciona</summary>
        <div className="space-y-2 pb-1 text-xs text-muted-foreground">
          {hasDisplayAllocationGroups ? (
            <p>
              {isUsingGuidanceAllocations
                ? "En esta rendición no debes volver a adjuntar los Excel PxQ del anticipo. Estamos actualizando las líneas de la rendición antes de asociar comprobantes."
                : "En esta rendición no debes volver a adjuntar los Excel PxQ del anticipo. Cada línea POA debe tener al menos un comprobante agregado al Informe de rendición; puedes adjuntar los comprobantes antes de asignar su línea POA."}
            </p>
          ) : null}
          {renderUploaderNotes("")}
        </div>
      </details>
    );
  }

  function renderBatchPoaBar(): ReactNode {
    return (
      canManageActions && allocationGroups.length > 0 && (settlementStepLayout ? assignableBatchReceiptCount > 0 || batchPoaHasRecoveryState : true) && (
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm">{selectedEligibleCount} comprobantes seleccionados</p>
            <RequestPoaSelect value={batchPoaId} onValueChange={setBatchPoaId} label="POA para seleccionados" placeholder="Selecciona una línea POA"
              currency={request.currency} allocations={allocationGroups.filter(item => !item.payment_request_id || item.payment_request_id === request.id)}
              disabled={receiptMutationBusy || reconcilingTags || Boolean(manualDocumentId || receiptToReview || receiptToConfirm) || selectedEligibleCount === 0} />
            <Button type="button" size="sm" variant="outline"
              disabled={receiptMutationBusy || reconcilingTags || Boolean(manualDocumentId || receiptToReview || receiptToConfirm) || !batchPoaId || selectedEligibleCount === 0}
              onClick={() => void handleGlobalPoa()}>
              Asignar POA a seleccionados
            </Button>
            {manualBatchMessage && <p role="status" className="text-xs">{manualBatchMessage}</p>}
            {Object.values(poaSuccesses).some(Boolean) && <p role="status" className="text-xs">POA fiscal guardada y verificada en {Object.values(poaSuccesses).filter(Boolean).length} comprobantes.</p>}
            {Object.keys(pendingTagTargets).length > 0 && (
              <Button type="button" size="sm" variant="outline"
                disabled={receiptMutationBusy || reconcilingTags || Boolean(receiptToReview || receiptToConfirm) || Object.keys(failedTagTargets).length === 0}
                onClick={() => void handleTagReceipts(failedTagTargets)}>
                Reintentar POA fallidos
              </Button>
            )}
            {(poaErrors.refresh || receiptsError || error || reportResource?.error) && (
              <Button type="button" size="sm" variant="outline" disabled={receiptMutationBusy || reconcilingTags}
                onClick={() => void reconcilePoaTags()}>Actualizar asignaciones POA</Button>
            )}
            {poaErrors.refresh && <p role="alert" className="text-xs text-destructive">{poaErrors.refresh}</p>}
            {poaErrors.batch && <p role="alert" className="text-xs text-destructive">{poaErrors.batch}</p>}
          </div>
      )
    );
  }

  function renderPendingSettlementReceipts(): ReactNode {
    return (
      <>
        {settlementReceiptDocuments.some(
          (document) => !isDetailAssignmentUnknown(document) && !getSettlementReceiptAllocationId(document),
        ) && (
          <div
            className="space-y-3 rounded-md border p-4"
            data-testid="settlement-unassigned-receipts"
          >
            <h4 className="text-sm font-semibold">Sin POA asignado</h4>
            <p className="text-xs text-muted-foreground">
              Pendientes de asignación a una línea POA de la rendición.
            </p>
            {renderDocumentRows(
              settlementReceiptDocuments.filter(
                (document) => !isDetailAssignmentUnknown(document) && !getSettlementReceiptAllocationId(document),
              ),
            )}
          </div>
        )}
        {detailAssignmentsPending && <div className="space-y-3 rounded-md border p-4" data-testid="settlement-verifying-receipts">
          <h4 className="text-sm font-semibold">Verificando vinculación de sustentos</h4>
          {!detailDocumentsKnown ? <Skeleton aria-label="Cargando sustentos de la rendición" className="h-12 w-full" />
            : renderDocumentRows(settlementReceiptDocuments.filter(isDetailAssignmentUnknown), { readOnly: true })}
        </div>}
      </>
    );
  }

  function renderUnresolvedSettlementReceipts(): ReactNode {
    return (
      <>
        {settlementReceiptDocuments.some((document) => {
          const id = getSettlementReceiptAllocationId(document);
          return id && !allocationGroups.some((allocation) => allocation.id === id);
        }) && (
          <div
            className="space-y-3 rounded-md border p-4"
            data-testid="settlement-unresolved-receipts"
          >
            <h4 className="text-sm font-semibold">POA asignado no disponible</h4>
            <p className="text-xs text-muted-foreground">
              Actualiza las líneas de la rendición para consultar esta asignación.
            </p>
            {renderDocumentRows(
              settlementReceiptDocuments.filter((document) => {
                const id = getSettlementReceiptAllocationId(document);
                return id && !allocationGroups.some((allocation) => allocation.id === id);
              }),
            )}
          </div>
        )}
      </>
    );
  }

  function renderSettlementReceiptGroups(): ReactNode {
    if (!isAdvanceSettlement) return null;

    return (
      <section className="space-y-3" data-testid="settlement-receipt-groups">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Comprobantes por línea POA</h3>
          <p className="text-xs text-muted-foreground">
            {isUsingGuidanceAllocations
              ? "Estas son las líneas POA del anticipo original como referencia mientras se actualizan las líneas de la rendición."
              : "Cada comprobante de la rendición debe pertenecer a una sola línea POA. Una línea puede tener uno o más comprobantes."}
          </p>
        </div>
        {!settlementStepLayout && renderBatchPoaBar()}
        {displayAllocationGroups.map((allocation, index) => {
          const receiptDocuments =
            !isUsingGuidanceAllocations && allocation.id
              ? [
                  ...settlementReceiptDocuments.filter(
                    (document) =>
                      getSettlementReceiptAllocationId(document) === allocation.id,
                  ),
                  ...getAllocationDocuments(allocation, documents).filter(
                    (document) =>
                      document.document_category === REQUEST_DOCUMENT_CATEGORY.RECEIPT &&
                      document.document_purpose === REQUEST_DOCUMENT_PURPOSE.EXTRA,
                  ),
                ]
              : [];
          const hasReceipts = receiptDocuments.length > 0;

          return (
            <div
              key={
                allocation.id ??
                `${allocation.budget_planning_line_id}-${index}`
              }
              className="space-y-3 rounded-md border p-4"
              data-testid="settlement-receipt-group"
              id={allocation.id ? `settlement-documents-${allocation.id}` : undefined}
              tabIndex={-1}
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h4 className="text-sm font-semibold">
                    Línea {index + 1}: {getPlanningLineDisplay(allocation)}
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    {getAllocationSummary(allocation)}
                  </p>
                </div>
                <Badge variant={hasReceipts ? "secondary" : detailAssignmentsPending ? "outline" : "destructive"}>
                  {isUsingGuidanceAllocations
                    ? "Referencia"
                    : detailAssignmentsPending && !hasReceipts
                      ? "Verificando vinculación"
                    : hasReceipts
                      ? "Con comprobante"
                      : "Pendiente"}
                </Badge>
              </div>
              {isUsingGuidanceAllocations ? (
                <p className="text-sm text-muted-foreground">
                  Puedes adjuntar los comprobantes sin seleccionar una línea POA.
                  La asignación debe usar las líneas de la rendición, no las del
                  anticipo.
                </p>
              ) : (
                detailAssignmentsPending && !hasReceipts ? <Skeleton aria-label="Verificando documentos de la línea POA" className="h-12 w-full" /> : renderDocumentRows(receiptDocuments)
              )}
            </div>
          );
        })}
        {!settlementStepLayout && renderPendingSettlementReceipts()}
        {renderUnresolvedSettlementReceipts()}
      </section>
    );
  }

  function renderReturnProofGroups(): ReactNode {
    if (!isAdvanceSettlement) return null;

    return (
      <section
        className="space-y-3"
        data-testid="settlement-return-proof-groups"
      >
        <div className="space-y-1">
          <section aria-label="Constancias de devolución general" className="space-y-3" id="global-return-proof-documents">
            <h3 className="text-sm font-semibold">Constancias de devolución general</h3>
            <p className="text-xs text-muted-foreground">{noGlobalProofRequired ? "No requiere devolución. La lectura actual de la fuente pagada y los gastos aceptados confirma devolución requerida cero; no necesitas adjuntar una constancia." : "Adjunta PDF, JPG o PNG (máximo 10 MiB por archivo). Después selecciona las constancias en las operaciones bancarias del paso 3. Adjuntar un archivo no registra una devolución ni verifica una transferencia bancaria."}</p>
            {globalProofResource.loading ? <p role="status">Consultando la fuente de devolución general…</p> : null}
            {globalProofResource.error ? <p role="alert">{globalProofResource.error}</p> : null}
            {!noGlobalProofRequired && !globalProofResource.loading && !globalProofResource.error && !canPrepareGlobalProof && !readOnly ? <p className="text-xs text-muted-foreground">La devolución requiere validación actual de la fuente pagada y de las filas aceptadas. Revisa los pendientes del paso 3 para saber si corresponde adjuntar constancias.</p> : null}
            <div id="global-return-proof-upload" tabIndex={-1}>{canPrepareGlobalProof ? <ReturnProofUpload
              key={[getQueryCacheAuthNamespace(), request.id, user?.id, roleCode, request.status, request.giof_work?.assignmentVersion, "REQUEST"].join(":")}
              requestId={request.id} scope={REQUEST_DOCUMENT_SCOPE_TYPE.REQUEST}
              disabled={isLoading || isRefreshingDocuments || Boolean(error)}
              onSaved={document => effectiveDocumentsResource.upsertDocument?.(document)}
              onRefresh={async () => { await effectiveDocumentsResource.refetch({ background: true, throwOnError: true }); }}
            /> : null}</div>
            {renderDocumentRows(globalReturnProofs, { readOnly: !canPrepareGlobalProof })}
          </section>
          {allocationReturnProofs.length > 0 ? <><h3 className="text-sm font-semibold">Constancias anteriores por línea POA (solo lectura)</h3>
            <p className="text-xs text-muted-foreground">Archivos adjuntados anteriormente por línea POA. No registran por sí solos una devolución general.</p></> : null}
        </div>
        {displayAllocationGroups.filter(allocation => allocationReturnProofs.some(document => document.request_allocation_id === allocation.id)).map((allocation, index) => {
          const proofDocuments = allocation.id
            ? allocationReturnProofs.filter(
                (document) => document.request_allocation_id === allocation.id,
              )
            : [];
          return (
            <div
              key={
                allocation.id ??
                `${allocation.budget_planning_line_id}-${index}`
              }
              className="space-y-3 rounded-md border p-4"
              data-testid="settlement-return-proof-group"
              id={allocation.id ? `return-proof-documents-${allocation.id}` : undefined}
              tabIndex={-1}
            >
              <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <h4 className="text-sm font-semibold">
                    Línea {index + 1}: {getPlanningLineDisplay(allocation)}
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    {getAllocationSummary(allocation)}
                  </p>
                </div>
                <Badge
                  variant={proofDocuments.length > 0 ? "secondary" : "outline"}
                >
                  {proofDocuments.length > 0
                    ? "Con constancia"
                    : "Sin constancia"}
                </Badge>
              </div>
              {renderDocumentRows(proofDocuments, { readOnly: true })}
              {proofDocuments.length > 0 && <p className="text-xs text-muted-foreground">
                Si una constancia está vinculada a una devolución, primero quita ese registro en el paso 3 para poder eliminar el archivo.
              </p>}
            </div>
          );
        })}
        {legacyUnscopedReturnProofs.filter(document => !globalReturnProofs.some(proof => proof.id === document.id) && document.payment_request_id === request.id && !document.deleted_at && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA).length > 0 ? (
          <Alert className="border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
            <Info className="h-4 w-4" />
            <AlertDescription className="text-amber-950 dark:text-amber-100">
              Constancias históricas sin ámbito confirmado. Requieren conciliación explícita; se conservan en solo lectura.
              <div className="mt-3">
                {renderDocumentRows(legacyUnscopedReturnProofs.filter(document => !globalReturnProofs.some(proof => proof.id === document.id) && document.payment_request_id === request.id && !document.deleted_at && document.document_purpose !== REQUEST_DOCUMENT_PURPOSE.EXTRA), { readOnly: true })}
              </div>
            </AlertDescription>
          </Alert>
        ) : null}
      </section>
    );
  }

  function renderOptionalUploader(): ReactNode {
    return (
      !isSupplierPayment &&
          !hideOptionalUploader &&
          (canManageActions ? (
            <div className="rounded-md border p-4">
              <div className="mb-3 space-y-1">
                <h3 className="text-sm font-semibold">{settlementStepLayout ? "Sube tus comprobantes" : "Otros documentos"}</h3>
                <p className="text-xs text-muted-foreground">
                  {settlementStepLayout ? "Sube tus comprobantes y asígnales una línea POA. Puedes seleccionar hasta 20 archivos; se adjuntarán de uno en uno para mantener estable la carga." : <>
                   Usa este cargador para documentos adicionales. Puedes seleccionar hasta 20 archivos; se
                  adjuntarán de uno en uno para mantener estable la carga.</>}
                </p>
                {isAdvanceSettlement && !settlementStepLayout ? renderUploaderNotes("text-amber-700 dark:text-amber-300") : null}
              </div>
              {hasOptionalCategoryOptions ? (
                <div className="grid items-start gap-3 md:grid-cols-[250px_minmax(0,1fr)_auto]">
                    {isContextualDocumentFlow && !useSimpleAdvanceUploader && request.request_type !== REQUEST_TYPE.REIMBURSEMENT ? (
                     <fieldset className="min-w-0 space-y-2 md:col-span-3" data-testid="contextual-document-options">
                       <legend className="text-sm font-medium">Categorías disponibles</legend>
                       {Object.values(REQUEST_DOCUMENT_PRESENTATION_GROUP).map((group) => {
                         const choices = contextualOptions.filter((entry) => entry.group === group);
                         if (choices.length === 0) return null;
                         return (
                            <details key={group} open={expandedDocumentGroups[group] ?? true} className="min-w-0 space-y-1">
                              <summary id={`document-group-${group}`} className="min-h-11 cursor-pointer py-3 text-xs font-medium text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={(event) => { event.preventDefault(); setExpandedDocumentGroups((current) => ({ ...current, [group]: !(current[group] ?? true) })); }} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setExpandedDocumentGroups((current) => ({ ...current, [group]: !(current[group] ?? true) })); } }}>{REQUEST_DOCUMENT_PRESENTATION_GROUP_LABELS[group]}</summary>
                              <div role="group" aria-labelledby={`document-group-${group}`} className="flex min-w-0 flex-wrap gap-2">
                               {choices.map((entry) => (
                                 <Button key={entry.category} type="button" size="sm" variant={category === entry.category ? "secondary" : "outline"}
                                   className="h-auto min-h-11 max-w-full whitespace-normal text-left"
                                    aria-pressed={category === entry.category}
                                    aria-describedby={entry.category === REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF || entry.category === REQUEST_DOCUMENT_CATEGORY.SETTLEMENT_REPORT || entry.category === REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF ? "document-operation-limits" : undefined}
                                   disabled={uploadActionsDisabled || entry.category === REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF}
                                   onClick={() => handleCategoryChange(entry.category)}>
                                     {entry.category === REQUEST_DOCUMENT_CATEGORY.EVIDENCE ? "Evidencias" : entry.category === REQUEST_DOCUMENT_CATEGORY.OTHER ? "Otros documentos" : entry.label} · {entry.formats} · {entry.scope === "REQUEST" ? "Solicitud" : "Solicitud o línea POA"}
                                  </Button>
                                ))}
                              </div>
                            </details>
                         );
                       })}
                        <p id="document-operation-limits" className="text-xs text-muted-foreground">Constancia de pago: operación de pago; no se adjunta desde este cargador. Informe de rendición y constancia de devolución: sujetos a estado, rol y controles del servidor; en la rendición se gestionan desde sus acciones específicas.</p>
                     </fieldset>
                   ) : <div className="min-w-0 space-y-2">
                    <label
                      className="block text-sm font-medium"
                      htmlFor="document-category"
                    >
                      Categoría
                    </label>
                    <Select
                      value={category}
                      onValueChange={handleCategoryChange}
                    >
                      <SelectTrigger
                        id="document-category"
                        disabled={uploadActionsDisabled}
                      >
                        <SelectValue placeholder="Selecciona categoría" />
                      </SelectTrigger>
                      <SelectContent>
                        {request.request_type === REQUEST_TYPE.REIMBURSEMENT ? Object.values(REQUEST_DOCUMENT_PRESENTATION_GROUP).map((group) => {
                          const choices = contextualOptions.filter((entry) => entry.group === group && entry.category !== REQUEST_DOCUMENT_CATEGORY.PAYMENT_PROOF);
                          if (choices.length === 0) return null;
                          return (
                            <SelectGroup key={group}>
                              <SelectLabel>{REQUEST_DOCUMENT_PRESENTATION_GROUP_LABELS[group]}</SelectLabel>
                              {choices.map((entry) => (
                                <SelectItem key={entry.category} value={entry.category}>{entry.label}</SelectItem>
                              ))}
                            </SelectGroup>
                          );
                        }) : optionalCategoryOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                   </div>}
                  <div className={cn("min-w-0 space-y-2", isContextualDocumentFlow && !useSimpleAdvanceUploader && request.request_type !== REQUEST_TYPE.REIMBURSEMENT && "md:col-span-2")}>
                    <label
                      className="block text-sm font-medium"
                      htmlFor="request-document-file"
                    >
                      Archivo
                    </label>
                    <Input
                      id="request-document-file"
                      ref={fileInputRef}
                      key={file ? "selected" : "empty"}
                      type="file"
                      multiple
                      accept={
                        category
                          ? getRequestDocumentAccept(category)
                          : undefined
                      }
                      disabled={uploadActionsDisabled}
                      onChange={(event) => {
                        handleQueueFileChange(event.target.files);
                        event.target.value = "";
                      }}
                      onClick={(event) => {
                        if (bypassInformationRef.current || !category || !REQUEST_DOCUMENT_INFORMATION[category]) return;
                        event.preventDefault();
                        const input = event.currentTarget;
                        showDocumentInformation(category, () => {
                          if (!input.isConnected || input.disabled) return;
                          bypassInformationRef.current = true;
                          try { input.click(); } finally { bypassInformationRef.current = false; }
                        });
                      }}
                    />
                    <p className="text-xs text-muted-foreground">
                      Máximo 10 MB por archivo. Formatos permitidos:{" "}
                      {acceptedFormatsLabel}. Máximo 20 archivos por tanda.
                    </p>
                    {returnProofLookalikes.length > 0 ? (
                      <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">
                        {returnProofLookalikes.map((name) => `«${name}»`).join(", ")}{" "}
                        {returnProofLookalikes.length === 1 ? "parece una constancia de devolución. Si lo es, retírala" : "parecen constancias de devolución. Si lo son, retíralas"}{" "}
                        de la cola y adjúntala{returnProofLookalikes.length === 1 ? "" : "s"} en «Constancias de devolución» de este paso: aquí solo van comprobantes de gasto.
                      </p>
                    ) : null}
                  </div>
                  {category === REQUEST_DOCUMENT_CATEGORY.OTHER && otherQueueDrafts.length > 0 ? (
                      <div ref={otherDraftsRef} className="order-last min-w-0 space-y-2 md:col-span-3">
                      <p className="text-sm font-medium">Título obligatorio por archivo</p>
                      {otherQueueDrafts.map((draft) => {
                        const error = validateOtherDocumentDisplayName(draft.title);
                        return (
                          <div key={draft.id} className="min-w-0 space-y-1 rounded-md border p-2">
                            <label className="block text-sm" htmlFor={`other-queue-title-${draft.id}`}>Título de {draft.file.name}</label>
                            <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                              <Input className="min-w-0 min-h-11" id={`other-queue-title-${draft.id}`} value={draft.title} aria-invalid={Boolean(error)} aria-describedby={error ? `other-queue-error-${draft.id}` : undefined} onChange={(event) => setOtherQueueDrafts((drafts) => drafts.map((item) => item.id === draft.id ? { ...item, title: event.target.value } : item))} />
                               <Button className="min-h-11" type="button" variant="outline" aria-label={`Retirar ${draft.file.name}`} onClick={() => setOtherQueueDrafts((drafts) => drafts.filter((item) => item.id !== draft.id))}>Retirar</Button>
                            </div>
                            {error ? <p role="alert" id={`other-queue-error-${draft.id}`} className="text-xs text-destructive">{error}</p> : null}
                          </div>
                        );
                      })}
                      <p className="text-xs text-muted-foreground">Revisa el título de cada archivo antes de agregarlo a la cola. Puedes editarlo.</p>
                       <Button type="button" variant="outline" className="min-h-11" onClick={addOtherDraftsToQueue}>Agregar a la cola</Button>
                    </div>
                  ) : null}
                  <Button
                    type="button"
                    className="md:mt-7"
                    onClick={() => void handleUpload()}
                    disabled={uploadButtonDisabled || otherQueueDrafts.length > 0}
                  >
                    <Upload className="size-4" />
                    {uploadQueue.isRunning ? "Adjuntando..." : "Adjuntar"}
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No hay categorías opcionales disponibles por ahora. Completa
                  los documentos requeridos desde el checklist.
                </p>
              )}
              {file && (
                <div className="mt-3 rounded-md bg-muted p-3 text-sm">
                  <p className="font-medium">Último archivo seleccionado</p>
                  <p className="text-muted-foreground">
                    {file.name} · {formatRequestDocumentSize(file.size)} ·{" "}
                    {getRequestDocumentMimeLabel(file.type)}
                  </p>
                </div>
              )}
              {!hideUploadQueueMonitor && uploadQueue.items.length > 0 && (
                 <div ref={queueMonitorRef} className="mt-3 min-w-0 space-y-3 rounded-md border p-3">
                  <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm font-medium">Cola de carga</p>
                    <p className="text-xs text-muted-foreground">
                      {uploadQueue.summary.saved} guardado
                      {uploadQueue.summary.saved === 1 ? "" : "s"} ·{" "}
                      {uploadQueue.summary.errors +
                        uploadQueue.summary.persistentWarnings}{" "}
                      con incidencia · {uploadQueue.summary.queued} en cola
                    </p>
                  </div>
                  {uploadQueue.state.omittedCount > 0 ? (
                    <p className="text-sm text-destructive">
                      {uploadQueue.state.omittedCount} archivo
                      {uploadQueue.state.omittedCount === 1
                        ? " fue omitido"
                        : "s fueron omitidos"}
                      . Solo se conservan 20 archivos por tanda.
                    </p>
                  ) : null}
                  {queuedPendingItems.length > 0 && !uploadQueue.isRunning ? (
                    <p className="text-xs text-muted-foreground">
                      Los archivos en cola todavía no se envían. Presiona
                      Adjuntar para iniciar la carga o Retirar para quitarlos.
                    </p>
                  ) : null}
                  {hasUploadInProgress && (
                    <Alert className="border-amber-500/50 bg-amber-50 text-amber-950 dark:bg-amber-950/20 dark:text-amber-100">
                      <Info className="h-4 w-4" />
                      <AlertDescription className="text-amber-950 dark:text-amber-100">
                        Estamos adjuntando documentos. Si sales, el archivo
                        activo puede terminar en el servidor aunque esta ventana
                        deje de mostrarlo.
                      </AlertDescription>
                    </Alert>
                  )}
                  <ul className="space-y-2">
                    {uploadQueue.items.map((item) => (
                      <SettlementUploadFileRow
                        key={item.id}
                        item={item}
                        disabled={uploadQueue.isRunning}
                        onRetry={uploadQueue.retry}
                        onRemove={uploadQueue.remove}
                      />
                    ))}
                  </ul>
                </div>
              )}
              {validationError && (
                <p className="mt-2 text-sm text-destructive">
                  {validationError}
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {readOnly
                ? showDraftDocumentHint ? "Vista de solo lectura: los documentos se gestionan desde el flujo de edición del borrador." : "Vista de solo lectura."
                : permissionMessage}
            </p>
        ))
    );
  }

  function renderUploadStatusAlerts(): ReactNode {
    return (
      <>
        {(successMessage || queueSuccessMessage) && (
          <Alert role="status" aria-live="polite" aria-atomic="true">
            <AlertDescription>
              {successMessage ?? queueSuccessMessage}
            </AlertDescription>
          </Alert>
        )}

        {operationError && !receiptToReview && !receiptToConfirm && (
          <div
            ref={operationErrorRef}
            tabIndex={-1}
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <Alert variant="destructive">
              <AlertDescription>{operationError}</AlertDescription>
            </Alert>
          </div>
        )}

        {error && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span>{getApiErrorMessage(error)}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refetch().catch(() => undefined)}
              >
                Reintentar
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {receiptsError && (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span>
                No se pudo cargar la lectura automática de comprobantes. Puedes
                reintentar sin afectar los documentos adjuntos.
              </span>
              {!effectiveStructuredReportLocked ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void refetchReceipts()}
                >
                  Volver a cargar estado
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        )}
      </>
    );
  }

  return (
    <Card id="documents">
      <CardHeader>
        <CardTitle>
          <h2 className="text-base">Documentos adjuntos</h2>
        </CardTitle>
        <CardDescription>
          {readOnly
            ? showDraftDocumentHint ? "Consulta los sustentos adjuntos y el estado del checklist. Para cambiar documentos, ingresa al flujo de edición del borrador." : "Consulta los sustentos adjuntos y el estado del checklist. Esta solicitud está en solo lectura."
            : "Adjunta los sustentos que pida cada categoría; debajo de cada selector se indican los formatos permitidos. Podrás abrir los documentos compartidos cuando el acceso haya sido habilitado."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {manualDocumentId && canManageActions && reportResource && documents.some(item => item.id === manualDocumentId) && <FileManualExpenseDialog
          key={`${manualContext}:${manualDocumentId}`}
          request={request} document={documents.find(item => item.id === manualDocumentId)!}
          review={receipts.find(item => item.receipt.document_id === manualDocumentId)}
          row={reportResource.report?.rows?.find(item => item.request_document_id === manualDocumentId)}
          lockedAllocationId={getManualAllocationId(documents.find(item => item.id === manualDocumentId)!)}
          retirementAllowed={canManageActions}
          reportResource={reportResource} onClose={() => setManualDocumentId(null)} />}
        {request.request_type === REQUEST_TYPE.SUPPLIER_PAYMENT && supplierEvidencePending && (
          <p role="status" aria-busy="true" className="text-sm text-muted-foreground">
            {effectiveSupplierEvidence.evidence === null ? "Cargando estado de los documentos…" : "Actualizando estado de los documentos…"}
          </p>
        )}
        {supplierEvidenceUnavailable && !supplierEvidencePending && (
          <div ref={supplierEvidenceErrorRef}>
            <Alert
              variant="destructive"
              tabIndex={effectiveSupplierEvidence.error ? -1 : undefined}
              aria-live={
                effectiveSupplierEvidence.error ? "assertive" : "polite"
              }
              className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <AlertDescription className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  No pudimos confirmar el estado de tus documentos. Reintenta
                  para continuar.
                  {effectiveSupplierEvidence.evidence !== null && " Se muestra el último estado confirmado; no autoriza continuar hasta actualizar."}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  disabled={
                    effectiveSupplierEvidence.isInitialLoading ||
                    effectiveSupplierEvidence.isRefreshing
                  }
                  onClick={() => void effectiveSupplierEvidence.retry().catch(() => undefined)}
                >
                  Reintentar
                </Button>
              </AlertDescription>
            </Alert>
          </div>
        )}
        {(isRefreshingDocuments || receiptsRefreshing) && (
          <p
            className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground"
            role="status"
          >
            Actualizando documentos y lectura automática…
          </p>
        )}
        {isAdvanceSettlement && hasDisplayAllocationGroups && !settlementStepLayout && (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>
              {isUsingGuidanceAllocations
                ? "En esta rendición no debes volver a adjuntar los Excel PxQ del anticipo. Estamos actualizando las líneas de la rendición antes de asociar comprobantes."
                : "En esta rendición no debes volver a adjuntar los Excel PxQ del anticipo. Cada línea POA debe tener al menos un comprobante agregado al Informe de rendición; puedes adjuntar los comprobantes antes de asignar su línea POA."}
            </AlertDescription>
          </Alert>
        )}
        {request.status === REQUEST_STATUS.OBSERVED &&
        structuredReportLocked ? (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>
              La rendición fue observada; puedes actualizar sustentos y
              regenerar el informe antes de reenviar.
            </AlertDescription>
          </Alert>
        ) : null}
        {effectiveStructuredReportLocked ? (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>
              El informe generado bloquea la carga, eliminación y revisión de
              comprobantes. Si el informe es observado/reabierto o la generación
              falla, estas acciones volverán a estar disponibles.
            </AlertDescription>
          </Alert>
        ) : null}
        {isAdvance && hasAllocationDocumentGroups && (
          <Alert>
            <Info className="h-4 w-4" />
            <AlertDescription>
              Esta solicitud requiere un único PXQ activo. Puede estar asociado
              a cualquier línea POA o a la solicitud general; no se requiere uno
              por línea.
            </AlertDescription>
          </Alert>
        )}
        {settlementStepLayout && renderOptionalUploader()}
        {settlementStepLayout && renderUploadStatusAlerts()}
        {renderAllocationGroups()}
        {settlementStepLayout && renderBatchPoaBar()}
        {settlementStepLayout && renderPendingSettlementReceipts()}
        {renderSettlementReceiptGroups()}
        {renderSettlementHowItWorks()}
        {renderReturnProofGroups()}
        {isSupplierPayment ? (
          renderSupplierDocumentGroups()
        ) : (
          <div className="rounded-md border p-4">
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">
                Checklist de documentos generales
              </h3>
              <p className="text-xs text-muted-foreground">
                {readOnly
                  ? "Estado de los documentos requeridos para esta solicitud. Esta vista no permite adjuntar ni eliminar archivos."
                  : isAdvanceSettlement && hasAllocationGroups
                    ? "No hay un comprobante general obligatorio. Los comprobantes se gestionan por línea POA y luego se agregan al Informe de rendición."
                    : "Completa los documentos requeridos según el tipo y la moneda de la solicitud."}
              </p>
            </div>
            <div className="mt-3 space-y-3">
              {checklist.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No hay documentos obligatorios generales configurados para
                  este tipo de solicitud.
                </p>
              ) : (
                checklist.items.map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex gap-3">
                      {item.satisfied ? (
                        <CheckCircle2 className="mt-0.5 size-5 text-emerald-600" />
                      ) : item.required ? (
                        <XCircle className="mt-0.5 size-5 text-destructive" />
                      ) : (
                        <Info className="mt-0.5 size-5 text-muted-foreground" />
                      )}
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-medium">{item.label}</p>
                          <Badge
                            variant={
                              item.satisfied
                                ? "secondary"
                                : item.required
                                  ? "destructive"
                                  : "outline"
                            }
                          >
                            {item.satisfied
                              ? "Adjunto"
                              : item.required
                                ? "Pendiente"
                                : "Opcional"}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {item.description}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Formatos esperados: {item.acceptedFormatsLabel}.
                        </p>
                      </div>
                    </div>
                    {!item.satisfied && request.request_type === REQUEST_TYPE.REIMBURSEMENT && item.key === "request-primary" && canManageActions ? (
                      <div data-testid="reimbursement-receipt-choices" className="flex flex-wrap gap-2">
                        {getRequiredDocumentUploadCategories(request.request_type, item.category).map((receiptCategory) => (
                          <ChecklistAttachButton
                            key={receiptCategory}
                            item={{ ...item, category: receiptCategory, label: getRequestDocumentCategoryLabel(receiptCategory) }}
                            disabled={uploadActionsDisabled}
                            isUploading={activeUploadAction === receiptCategory}
                            onAttach={handleChecklistAttach}
                            onBeforeSelect={showDocumentInformation}
                          />
                        ))}
                      </div>
                    ) : !item.satisfied &&
                      (canManageActions ||
                        (canManageReturnProofWhileLocked &&
                          item.category ===
                            REQUEST_DOCUMENT_CATEGORY.RETURN_PROOF)) && (
                        <ChecklistAttachButton
                          item={item}
                          disabled={uploadActionsDisabled}
                          isUploading={activeUploadAction === item.category}
                          onAttach={handleChecklistAttach}
                          onBeforeSelect={showDocumentInformation}
                        />
                      )}
                  </div>
                ))
              )}
            </div>
            {checklist.conditionalNotes.length > 0 && (
              <div className="mt-3 space-y-2 rounded-md bg-muted p-3">
                <p className="flex items-center gap-2 text-xs font-medium">
                  <Info className="size-4" /> Consideraciones adicionales
                </p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                  {checklist.conditionalNotes.map((note) => (
                    <li key={note.key}>
                      <span className="font-medium text-foreground">
                        {note.label}:
                      </span>{" "}
                      {note.description}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {backendMissingMessages.length > 0 && (
              <Alert variant="destructive" className="mt-3">
                <AlertDescription>
                  <p className="font-medium">
                    Documentos requeridos pendientes
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {backendMissingMessages.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}

        {isSupplierPayment && backendMissingMessages.length > 0 ? (
          <Alert variant="destructive">
            <AlertDescription>
              <p className="font-medium">Documentos requeridos pendientes</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {backendMissingMessages.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}

        {!settlementStepLayout && renderOptionalUploader()}

        {!settlementStepLayout && renderUploadStatusAlerts()}

        {readOnly && isAdvanceSettlement && <section aria-label="Informes de rendición adjuntos" className="space-y-3">
          <h3 className="text-sm font-semibold">Último informe generado</h3>
          {(!detailReportKnown || !detailDocumentsKnown) && !reportResource?.error && !error ? <Skeleton aria-label="Identificando último informe generado" className="h-16 w-full" />
            : reportResource?.error || error ? <p role="alert">No se pudo identificar el último informe generado.</p>
            : detailReports.current ? renderDocumentRows([detailReports.current], { readOnly: true, hideOcr: true, reportVersion: "latest" })
            : <p className="text-sm text-muted-foreground">{reportResource?.report?.settlement_report_document_id ? "Metadatos del último informe no disponibles." : "No hay un informe generado vinculado."}</p>}
          {detailReportKnown && detailDocumentsKnown && detailReports.historical.length > 0 && <details>
            <summary className="cursor-pointer text-sm font-medium">Informes anteriores ({detailReports.historical.length})</summary>
            <div className="mt-3">{renderDocumentRows(detailReports.historical, { readOnly: true, hideOcr: true, reportVersion: "historical" })}</div>
          </details>}
        </section>}
        {!isSupplierPayment &&
          (isLoading && documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Cargando documentos...
            </p>
          ) : (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold">Documentos generales</h3>
              {renderDocumentRows(requestLevelGeneralDocuments)}
            </section>
          ))}
        <Dialog open={documentInformation !== null} onOpenChange={(open) => { if (!open) closeDocumentInformation(); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{documentInformation ? getRequestDocumentCategoryLabel(documentInformation.category) : "Documento"}</DialogTitle>
              <DialogDescription>
                {documentInformation?.information}
              </DialogDescription>
            </DialogHeader>
            {request.request_type === REQUEST_TYPE.SUPPLIER_PAYMENT && documentInformation &&
              SUPPLIER_DOCUMENT_SUGGESTIONS[documentInformation.category] ? (
              <div className="space-y-2 text-sm">
                <p className="font-medium">{SUPPLIER_DOCUMENT_SUGGESTIONS[documentInformation.category]?.label}</p>
                <p>{SUPPLIER_DOCUMENT_SUGGESTIONS[documentInformation.category]?.condition}</p>
                {documentInformation.category === REQUEST_DOCUMENT_CATEGORY.PROFESSIONAL_FEE_RECEIPT ? (
                  <p className="text-muted-foreground">Puedes adjuntarla luego desde su tarjeta.</p>
                ) : null}
                <p className="text-muted-foreground">Adjunta según el caso. Las recomendaciones no crean requisitos nuevos.</p>
              </div>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDocumentInformation}>Cancelar</Button>
              <Button type="button" onClick={continueDocumentSelection}>Entendido, seleccionar archivo</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog
          open={Boolean(pendingUploadContextChange)}
          onOpenChange={(open) => !open && setPendingUploadContextChange(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>¿Cambiar la selección de carga?</DialogTitle>
              <DialogDescription>
                Cambiar la categoría o línea POA retirará los archivos en cola y
                las incidencias locales de esta tanda. No cancela un archivo que
                el servidor ya haya empezado a procesar.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPendingUploadContextChange(null)}
              >
                Conservar cola
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() =>
                  pendingUploadContextChange &&
                  applyUploadContextChange(pendingUploadContextChange)
                }
              >
                Cambiar y retirar cola
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog
          open={Boolean(receiptToReview) && reviewContextRef.current === receiptReviewContext()}
          onOpenChange={(open) => !open && closeReceiptReview()}
        >
          <DialogContent className="w-full max-w-6xl p-0" closeDisabled={updatingReceipt || savingSource}>
            <DialogHeader className="px-6 pt-6 pr-16">
              <DialogTitle>Revisar datos del comprobante</DialogTitle>
              <DialogDescription>
                Corrige los datos detectados por la lectura automática antes de
                continuar. No se cambia el archivo adjunto.
              </DialogDescription>
              {reviewedDocument && <p className="break-words text-sm text-muted-foreground">{reviewedDocument.original_filename || reviewedDocument.safe_filename}</p>}
              {receiptToReview?.source_confirmation?.classification === "REPAIR_REQUIRED" && <p role="status" className="text-sm text-muted-foreground">Esta fuente requiere revisión excepcional en el informe. Esta corrección no sincroniza la fila histórica ni la vuelve elegible automáticamente.</p>}
            </DialogHeader>
            <div className="min-h-0 overflow-y-auto md:grid md:h-[70dvh] md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:overflow-hidden">
              <section aria-label="Documento original" className="min-w-0 border-b bg-muted/30 md:flex md:min-h-0 md:flex-col md:overflow-y-auto md:border-r md:border-b-0">
                {reviewedDocument && currentDocumentPreviewLoader ? (
                  <div className="min-h-0 flex-1">
                    <AuthorizedDocumentPreview
                      resourceKey={JSON.stringify([receiptReviewContext(), reviewedDocument.id, reviewedDocument.sha256_hash, request.giof_work?.assignmentVersion])}
                      load={(signal) => currentDocumentPreviewLoader(request.id, reviewedDocument.id, signal)}
                    />
                  </div>
                ) : <p role="status" className="p-4 text-sm text-muted-foreground">La vista previa no está disponible. Puedes seguir corrigiendo los datos.</p>}
                {reviewedDocument && (() => {
                  const href = getSafeDocumentUrl(reviewedDocument.drive_web_url);
                  if (!href || new URL(href).hostname !== "drive.google.com") return null;
                  return <a href={href} target="_blank" rel="noopener noreferrer" className="shrink-0 p-4 text-sm underline">Ver documento en otra pestaña</a>;
                })()}
              </section>
              <div className="min-w-0 md:flex md:min-h-0 md:flex-col">
                <section aria-label="Datos del comprobante" className="space-y-4 p-6 md:min-h-0 md:flex-1 md:overflow-y-auto">
            {receiptToReview?.duplicate_classification_reason === REQUEST_RECEIPT_CLASSIFICATION_REASON.INCOMPLETE_EXTRACTION && (
              <p className="text-sm text-muted-foreground">Completa el documento del emisor, la serie, el número, la fecha y el total que figuran en el archivo. Guarda la corrección para volver a verificar coincidencias antes de confirmar.</p>
            )}
            {receiptForm && getDetectedReceiptCurrencyWarning(receiptToReview, request.currency) && (
              <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
                {getDetectedReceiptCurrencyWarning(receiptToReview, request.currency)}
              </p>
            )}
            {receiptForm && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <p id="receipt-type-label" className="text-sm font-medium">Tipo de comprobante</p>
                  <p aria-labelledby="receipt-type-label" className="text-sm">
                    {getRequestDocumentCategoryLabel(documents.find((document) => document.id === receiptToReview?.receipt.document_id)?.document_category ?? REQUEST_DOCUMENT_CATEGORY.RECEIPT)}
                  </p>
                  <p className="text-xs text-muted-foreground">Fijado al subir el archivo; no se modifica durante la revisión.</p>
                  {receiptToReview && fixedReceiptTypeForUpload(documents.find((document) => document.id === receiptToReview.receipt.document_id)) !== undefined &&
                    fixedReceiptTypeForUpload(documents.find((document) => document.id === receiptToReview.receipt.document_id)) !== receiptToReview.receipt.receipt_type && (
                    <p className="text-xs text-muted-foreground">Guarda la corrección para alinear los datos fiscales con el tipo elegido al subir. Después se verificarán las coincidencias antes de confirmar.</p>
                  )}
                  {documents.find((document) => document.id === receiptToReview?.receipt.document_id)?.document_category === REQUEST_DOCUMENT_CATEGORY.CASH_RECEIPT ? (
                    <p className="text-xs text-muted-foreground">El recibo de caja no se confirma como comprobante fiscal; requiere el flujo manual correspondiente.</p>
                  ) : receiptToReview && (!Object.values(REQUEST_RECEIPT_TYPE).some((type) => type === receiptToReview.receipt.receipt_type) || receiptToReview.receipt.receipt_type === REQUEST_RECEIPT_TYPE.OTHER) &&
                    fixedReceiptTypeForUpload(documents.find((document) => document.id === receiptToReview.receipt.document_id)) === undefined && (
                    <p className="text-xs text-muted-foreground">Este comprobante antiguo no tiene un tipo fiscal válido. Retíralo y vuelve a subirlo con la categoría correcta para poder confirmarlo.</p>
                  )}
                </div>
                {!isKnownIssuerDocumentType(receiptToReview?.receipt.issuer_document_type) && <details open className="space-y-2 rounded-md border p-3 sm:col-span-2">
                  <summary className="cursor-pointer text-sm font-medium">Completar identificación</summary>
                  <p className="text-xs text-muted-foreground">Es necesario identificar al emisor para verificar coincidencias. Completa el tipo y el número que figuran en el comprobante.</p>
                  <label className="text-sm font-medium" htmlFor="receipt-issuer-type">Tipo de documento del emisor</label>
                  <Select value={receiptForm.issuer_document_type} onValueChange={(value) => updateReceiptFormField("issuer_document_type", value)}>
                    <SelectTrigger id="receipt-issuer-type"><SelectValue placeholder="Selecciona tipo" /></SelectTrigger>
                    <SelectContent>
                      {BENEFICIARY_DOCUMENT_TYPE_OPTIONS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">Falta un tipo de documento del emisor válido. Selecciona el que figura en el comprobante; no se deduce del número.</p>
                </details>}
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="receipt-ruc">
                    {isKnownIssuerDocumentType(receiptForm.issuer_document_type) ? receiptForm.issuer_document_type : "Documento del emisor"}
                  </label>
                  <Input
                    id="receipt-ruc"
                    inputMode={receiptForm.issuer_document_type === "DNI" || receiptForm.issuer_document_type === "RUC" ? getBeneficiaryDocumentInputMode(receiptForm.issuer_document_type) : "text"}
                    maxLength={isKnownIssuerDocumentType(receiptForm.issuer_document_type) ? getBeneficiaryDocumentMaxLength(receiptForm.issuer_document_type as "DNI" | "RUC" | "CE") : 30}
                    aria-invalid={issuerIdentityTouched && !isValidPartyDocumentNumber(receiptForm.issuer_document_type, receiptForm.issuer_document_number.trim().toUpperCase())}
                    aria-describedby="receipt-issuer-help"
                    onBlur={() => setIssuerIdentityTouched(true)}
                    value={receiptForm.issuer_document_number}
                    onChange={(event) =>
                      updateReceiptFormField(
                        "issuer_document_number",
                        event.target.value,
                      )
                    }
                  />
                  <p id="receipt-issuer-help" className={issuerIdentityTouched && !isValidPartyDocumentNumber(receiptForm.issuer_document_type, receiptForm.issuer_document_number.trim().toUpperCase()) ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                    {isKnownIssuerDocumentType(receiptForm.issuer_document_type)
                      ? `${getBeneficiaryDocumentHelp(receiptForm.issuer_document_type as "DNI" | "RUC" | "CE")} Sin espacios internos ni símbolos.`
                      : "Selecciona el tipo de documento que figura en el comprobante."}
                  </p>
                </div>
                <div className="space-y-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="receipt-provider"
                  >
                    Proveedor
                  </label>
                  <Input
                    id="receipt-provider"
                    value={receiptForm.issuer_name}
                    onChange={(event) =>
                      updateReceiptFormField("issuer_name", event.target.value)
                    }
                  />
                </div>
                <div className="space-y-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="receipt-series"
                  >
                    Serie
                  </label>
                  <Input
                    id="receipt-series"
                    value={receiptForm.series}
                    onChange={(event) =>
                      updateReceiptFormField("series", event.target.value)
                    }
                  />
                </div>
                <div className="space-y-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="receipt-number"
                  >
                    Número
                  </label>
                  <Input
                    id="receipt-number"
                    value={receiptForm.number}
                    onChange={(event) =>
                      updateReceiptFormField("number", event.target.value)
                    }
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="receipt-date">
                    Fecha del comprobante
                  </label>
                  <Input
                    id="receipt-date"
                    type="date"
                    value={receiptForm.issue_date}
                    aria-describedby="receipt-date-help"
                    onChange={(event) =>
                      updateReceiptFormField("issue_date", event.target.value)
                    }
                  />
                  <p
                    id="receipt-date-help"
                    className="text-xs text-muted-foreground"
                  >
                    Selecciona solo día, mes y año. No requiere hora.
                  </p>
                  {receiptToReview && <ReceiptDateWindowNotice review={receiptToReview} />}
                </div>
                <div className="space-y-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="receipt-amount"
                  >
                    Total
                  </label>
                  <Input
                    id="receipt-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={receiptForm.amount}
                    onChange={(event) =>
                      updateReceiptFormField("amount", event.target.value)
                    }
                  />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="receipt-currency"
                  >
                    Moneda
                  </label>
                  <Select
                    value={receiptForm.currency}
                    onValueChange={(value) =>
                      updateReceiptFormField("currency", value)
                    }
                  >
                    <SelectTrigger id="receipt-currency" aria-invalid={Boolean(receiptCurrencyMismatch)}
                      aria-describedby={receiptCurrencyMismatch ? "receipt-currency-error" : undefined}>
                      <SelectValue placeholder="Selecciona moneda" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={REQUEST_CURRENCY.PEN}>
                        Soles (PEN)
                      </SelectItem>
                      <SelectItem value={REQUEST_CURRENCY.USD}>
                        Dólares (USD)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  {receiptCurrencyMismatch && (
                    <p id="receipt-currency-error" className="text-xs text-destructive">
                      {receiptCurrencyMismatch}
                    </p>
                  )}
                </div>
              </div>
            )}
            {receiptToReview && hasFiscalDuplicateReview(receiptToReview) && (roleCode === ROLE_CODE.GIOF_GESTOR || roleCode === ROLE_CODE.GIOF_MANAGER) && (
              <ReceiptDuplicateDecision
                key={[getQueryCacheAuthNamespace(), user?.id, roleCode, receiptToReview.receipt.request_id, receiptToReview.receipt.id].join(":")}
                review={receiptToReview}
                disabled={effectiveStructuredReportLocked || readOnly || updatingReceipt ||
                  JSON.stringify(receiptForm) !== JSON.stringify(getReceiptReviewFormState(receiptToReview))}
                onBusyChange={setResolvingDuplicate}
                onUpdated={(fresh) => {
                  if (JSON.stringify(receiptForm) === JSON.stringify(getReceiptReviewFormState(receiptToReview))) {
                    setReceiptForm(getReceiptReviewFormState(fresh));
                  }
                  setReceiptToReview(fresh);
                  upsertReceipt?.(fresh);
                }}
              />
            )}
            {operationError && receiptToReview ? (
              <div
                ref={operationErrorRef}
                tabIndex={-1}
                className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <Alert variant="destructive">
                  <AlertDescription>
                    {withoutTrailingPeriod(operationError)}. Conservamos este formulario abierto para
                    que corrijas el comprobante sin perder contexto.
                  </AlertDescription>
                </Alert>
              </div>
            ) : null}
            {reviewNotice && receiptToReview ? (
              <p role="status" className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{reviewNotice}</p>
            ) : null}
                </section>
            <DialogFooter className="sticky bottom-0 gap-2 border-t bg-background p-4 md:static">
              <Button
                type="button"
                variant="outline"
                onClick={closeReceiptReview}
                disabled={updatingReceipt || savingSource}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                onClick={() => void handleSaveReceiptReview()}
                disabled={
                  updatingReceipt ||
                  savingSource || sourceReloadRequired ||
                  resolvingDuplicate ||
                  !canManageActions ||
                  !receiptForm ||
                  !isValidPartyDocumentNumber(receiptForm.issuer_document_type, receiptForm.issuer_document_number.trim().toUpperCase()) ||
                  !["PEN", "USD"].includes(receiptForm.currency) ||
                  Boolean(receiptCurrencyMismatch)
                }
              >
                {updatingReceipt || savingSource ? "Guardando..." : sourceIncluded ? "Guardar y confirmar cambios" : "Guardar corrección"}
              </Button>
              {sourceReloadRequired && <Button type="button" variant="outline" disabled={savingSource} onClick={() => {
                if (sourceOperation.current) return;
                const controller = new AbortController();
                sourceOperation.current = controller;
                setSavingSource(true);
                const context = reviewContextRef.current;
                void reloadSourceReceipt(controller, { refillForm: true }).catch(error => {
                  if (!controller.signal.aborted && context === reviewContextRef.current) setOperationError(getApiErrorMessage(error));
                }).finally(() => {
                  if (!controller.signal.aborted && context === reviewContextRef.current) { sourceOperation.current = null; setSavingSource(false); }
                });
              }}>Recargar comprobante</Button>}
            </DialogFooter>
              </div>
            </div>
          </DialogContent>
        </Dialog>
        <Dialog
          open={Boolean(receiptToConfirm)}
          onOpenChange={(open) => !open && closeReceiptConfirm()}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Confirmar datos del comprobante</DialogTitle>
              <DialogDescription>
                {isAdvanceSettlement
                  ? "Esta confirmación es necesaria para que el comprobante pueda agregarse al Informe de rendición. "
                  : "Confirma que los datos coincidan con el documento adjunto. "}
                Revisa el resumen y, si algo no coincide con el documento, usa
                Revisar datos antes de continuar.
              </DialogDescription>
            </DialogHeader>
            {receiptToConfirm && (
              <div className="space-y-3 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">Pendiente de confirmación</Badge>
                  <span className="text-muted-foreground">
                    Datos detectados por lectura automática
                  </span>
                </div>
                <dl className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-muted-foreground">Proveedor</dt>
                    <dd className="font-medium">
                      {receiptToConfirm.receipt.issuer_name ||
                        "Proveedor no detectado"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">RUC</dt>
                    <dd className="font-medium">
                      {receiptToConfirm.receipt.issuer_document_number ||
                        "RUC no detectado"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">
                      Comprobante
                    </dt>
                    <dd className="font-medium">
                      {[
                        receiptToConfirm.receipt.series,
                        receiptToConfirm.receipt.number,
                      ]
                        .filter(Boolean)
                        .join("-") || "Serie y número no detectados"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Fecha</dt>
                    <dd className="font-medium">
                      {receiptToConfirm.receipt.issue_date ||
                        "Fecha no detectada"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Monto</dt>
                    <dd className="font-medium">
                      {receiptToConfirm.receipt.amount === null
                        ? "Monto no detectado"
                        : formatRequestCurrency(
                            receiptToConfirm.receipt.amount,
                            receiptToConfirm.receipt.currency ?? null,
                          )}
                    </dd>
                  </div>
                </dl>
                {isAdvanceSettlement && (
                  <p className="text-xs text-muted-foreground">
                    Después de confirmar, podrás seleccionar la línea POA y
                    agregar este comprobante al Informe de rendición.
                  </p>
                )}
              </div>
            )}
            {operationError && receiptToConfirm ? (
              <div
                ref={operationErrorRef}
                tabIndex={-1}
                className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <Alert variant="destructive">
                  <AlertDescription>
                    {withoutTrailingPeriod(operationError)}. La confirmación sigue abierta para que
                    revises los datos o vuelvas a intentarlo.
                  </AlertDescription>
                </Alert>
              </div>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={closeReceiptConfirm}
                disabled={confirmingReceipt}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={moveReceiptConfirmToReview}
                disabled={confirmingReceipt}
              >
                Revisar datos
              </Button>
              <Button
                type="button"
                onClick={() => void handleConfirmReceiptReview()}
                disabled={confirmingReceipt || !receiptToConfirm}
              >
                {confirmingReceipt
                  ? "Confirmando..."
                  : getReceiptConfirmationLabel(
                      request.request_type,
                      documents.find(
                        (document) =>
                          document.id === receiptToConfirm?.receipt.document_id,
                      ),
                    )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog
          open={Boolean(documentToDelete)}
          onOpenChange={(open) => {
            if (!open && !deleting && !deleteInFlightRef.current) {
              setDeleteError(null);
              setDocumentToDelete(null);
            }
          }}
        >
          <DialogContent closeDisabled={deleting}>
            <DialogHeader>
              <DialogTitle>Eliminar documento</DialogTitle>
              <DialogDescription>
                Esta acción quitará el documento de la solicitud si cuentas con
                los permisos necesarios.
              </DialogDescription>
            </DialogHeader>
            {documentToDeleteName ? (
              <p className="max-w-full break-words text-sm font-medium">
                {documentToDeleteName}
              </p>
            ) : null}
            {deleteError ? (
              <div ref={deleteErrorRef} tabIndex={-1}>
                <Alert variant="destructive">
                  <AlertDescription>
                    {deleteError}. El documento no fue eliminado; puedes volver
                    a intentarlo o cancelar.
                  </AlertDescription>
                </Alert>
              </div>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 min-w-11 max-w-full"
                onClick={() => {
                  setDeleteError(null);
                  setDocumentToDelete(null);
                }}
                disabled={deleting}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="min-h-11 min-w-11 max-w-full"
                onClick={() =>
                  documentToDelete && void handleDelete(documentToDelete)
                }
                disabled={deleting}
              >
                {deleting ? "Eliminando..." : "Eliminar documento"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
