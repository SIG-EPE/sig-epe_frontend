"use client";

import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

export interface RenditionRowFormState {
  request_document_id: string;
  request_allocation_id: string;
  purchase_date: string;
  provider_name: string;
  receipt_number: string;
  detail: string;
  amount: string;
}

interface RenditionRowFieldsProps {
  form: RenditionRowFormState;
  onChange: (form: RenditionRowFormState) => void;
  disabled: boolean;
  prefix: string;
  allocationField: ReactNode;
  documentField: ReactNode;
  currency?: string;
  fileManual?: boolean;
}

export function RenditionRowFields({ form, onChange, disabled, prefix, allocationField, documentField, currency, fileManual = false }: RenditionRowFieldsProps) {
  return <div className="grid gap-3 md:grid-cols-2">
    <div className="space-y-2">
      <label className="text-sm font-medium" htmlFor={`${prefix}-date`}>Fecha *</label>
      <Input id={`${prefix}-date`} type="date" value={form.purchase_date} disabled={disabled} onChange={event => onChange({ ...form, purchase_date: event.target.value })} />
      <p className="text-xs text-muted-foreground">Fecha del comprobante (día/mes/año). No requiere hora.</p>
    </div>
    <div className="space-y-2">
      <label className="text-sm font-medium" htmlFor={`${prefix}-provider`}>{fileManual ? "Proveedor o beneficiario *" : "Proveedor *"}</label>
      <Input id={`${prefix}-provider`} value={form.provider_name} disabled={disabled} onChange={event => onChange({ ...form, provider_name: event.target.value })} />
    </div>
    {!fileManual && <div className="space-y-2">
      <label className="text-sm font-medium" htmlFor={`${prefix}-receipt`}>Nro. comprobante</label>
      <Input id={`${prefix}-receipt`} value={form.receipt_number} disabled={disabled} onChange={event => onChange({ ...form, receipt_number: event.target.value })} />
    </div>}
    <div className="space-y-2">
      <label className="text-sm font-medium" htmlFor={`${prefix}-amount`}>Monto *</label>
      <Input id={`${prefix}-amount`} type="text" inputMode="decimal" value={form.amount} disabled={disabled} onChange={event => onChange({ ...form, amount: event.target.value })} />
    </div>
    {currency && <div className="space-y-2"><label className="text-sm font-medium" htmlFor={`${prefix}-currency`}>Moneda *</label><Input id={`${prefix}-currency`} value={currency} readOnly /></div>}
    <div className="space-y-2"><label className="text-sm font-medium">Línea POA *</label>{allocationField}</div>
    <div className="space-y-2"><label className="text-sm font-medium">Sustento *</label>{documentField}</div>
    <div className="space-y-2 md:col-span-2">
      <label className="text-sm font-medium" htmlFor={`${prefix}-detail`}>{fileManual ? "Concepto del gasto *" : "Detalle *"}</label>
      <Textarea id={`${prefix}-detail`} rows={2} value={form.detail} disabled={disabled} onChange={event => onChange({ ...form, detail: event.target.value })} />
    </div>
  </div>;
}
