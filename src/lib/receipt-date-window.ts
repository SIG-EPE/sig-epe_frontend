import { formatBusinessDate } from "@/lib/business-timezone";
import {
  REQUEST_RECEIPT_DATE_WINDOW_WARNING_KIND,
  type RequestReceiptDateWindowWarning,
} from "@/types/requests";

export const RECEIPT_DATE_WINDOW_BADGE_LABEL = "Fecha fuera de ventana";

const CALENDAR_DATE_FORMAT: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" };

/** Advisory copy for a receipt dated outside its rendition window; it never blocks an action. */
export function getReceiptDateWindowMessage(warning: RequestReceiptDateWindowWarning | null | undefined): string | null {
  if (!warning) return null;
  const issueDate = formatBusinessDate(warning.issue_date, CALENDAR_DATE_FORMAT);
  const boundDate = formatBusinessDate(warning.bound_date, CALENDAR_DATE_FORMAT);
  if (warning.kind === REQUEST_RECEIPT_DATE_WINDOW_WARNING_KIND.AFTER_DEADLINE) {
    return `La fecha de emisión (${issueDate}) es posterior al plazo de rendición (${boundDate}). GIOF revisará si corresponde.`;
  }
  if (warning.kind === REQUEST_RECEIPT_DATE_WINDOW_WARNING_KIND.BEFORE_PAYMENT_WINDOW) {
    return `La fecha de emisión (${issueDate}) es anterior en más de ${warning.window_days} días al pago del anticipo (${boundDate}). GIOF revisará si corresponde.`;
  }
  return null;
}
