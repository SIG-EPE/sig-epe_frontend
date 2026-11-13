import {
  DRIVE_PAYMENT_PROJECTION_STATUS,
  PAYMENT_REXAN_STATUS,
  type DrivePaymentProjectionStatus,
} from "@/types/requests";

const DRIVE_PROJECTION_STATUS_LABELS: Readonly<Record<DrivePaymentProjectionStatus, string>> = {
  [DRIVE_PAYMENT_PROJECTION_STATUS.SOURCE_REQUIRED]: "Drive: pendiente",
  [DRIVE_PAYMENT_PROJECTION_STATUS.PENDING]: "Drive: pendiente",
  [DRIVE_PAYMENT_PROJECTION_STATUS.PROCESSING]: "Drive: procesando",
  [DRIVE_PAYMENT_PROJECTION_STATUS.SUCCEEDED]: "Drive: completado",
  [DRIVE_PAYMENT_PROJECTION_STATUS.FAILED]: "Drive: requiere atención",
};

const REXAN_ACTIVATION_STATUS_LABELS = {
  [PAYMENT_REXAN_STATUS.PENDING]: "Rendición: pendiente",
  [PAYMENT_REXAN_STATUS.PROCESSING]: "Rendición: procesando",
  [PAYMENT_REXAN_STATUS.RETRYING]: "Rendición: procesando",
  [PAYMENT_REXAN_STATUS.CREATED]: "Rendición: activada",
  [PAYMENT_REXAN_STATUS.REUSED]: "Rendición: reutilizada",
  [PAYMENT_REXAN_STATUS.SKIPPED]: "Rendición: no aplica",
  [PAYMENT_REXAN_STATUS.FAILED]: "Rendición: requiere atención",
} as const;

const LEGACY_REXAN_ACTIVATION_STATUS_LABELS = {
  [PAYMENT_REXAN_STATUS.PENDING]: "Rendición en proceso",
  [PAYMENT_REXAN_STATUS.PROCESSING]: "Rendición procesando",
  [PAYMENT_REXAN_STATUS.RETRYING]: "Rendición reintentando",
  [PAYMENT_REXAN_STATUS.CREATED]: "Rendición activada",
  [PAYMENT_REXAN_STATUS.REUSED]: "Rendición reutilizada",
  [PAYMENT_REXAN_STATUS.SKIPPED]: "Rendición no aplica",
  [PAYMENT_REXAN_STATUS.FAILED]: "Rendición requiere atención",
} as const;

export interface PaymentCompletenessState {
  proofPending: boolean;
  referencePending: boolean;
  sourceAccountPending: boolean;
}

export function formatDriveProjectionStatus(status: string): string {
  return DRIVE_PROJECTION_STATUS_LABELS[status as DrivePaymentProjectionStatus]
    ?? `Drive: estado no reconocido (${status})`;
}

export function formatRexanActivationStatus(
  status: string,
  preserveLegacyCopy = false,
): string {
  if (preserveLegacyCopy) {
    return LEGACY_REXAN_ACTIVATION_STATUS_LABELS[
      status as keyof typeof LEGACY_REXAN_ACTIVATION_STATUS_LABELS
    ] ?? status;
  }
  return REXAN_ACTIVATION_STATUS_LABELS[
    status as keyof typeof REXAN_ACTIVATION_STATUS_LABELS
  ] ?? `Rendición: estado no reconocido (${status})`;
}

export function getPaymentCompletenessLabels(
  state: PaymentCompletenessState,
): string[] {
  const labels: string[] = [];
  if (state.proofPending) labels.push("Falta constancia");
  if (state.referencePending) labels.push("Falta referencia");
  if (state.sourceAccountPending) labels.push("Falta cuenta de origen");
  return labels.length > 0 ? labels : ["Datos de pago completos"];
}
