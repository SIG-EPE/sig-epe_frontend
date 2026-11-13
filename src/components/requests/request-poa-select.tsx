"use client";

import { useId } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatRequestCurrency } from "@/lib/requests";
import type { RequestFormAllocation } from "@/types/requests";

interface RequestPoaSelectProps {
  allocations: RequestFormAllocation[];
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  currency?: string | null;
  describedBy?: string;
  placeholder?: string;
}

export function RequestPoaSelect({ allocations, value, onValueChange, label, disabled, currency, describedBy, placeholder = "Sin POA asignado" }: RequestPoaSelectProps) {
  const descriptionId = useId();
  const options = allocations.filter(allocation => allocation.id).map((allocation, index) => {
    const line = allocation.planning_line ?? allocation.budgetPlanningLine;
    const primary = `Línea ${index + 1}: ${[line?.line_code?.trim(), line?.resource_description?.trim()].filter(Boolean).join(" · ") || "Línea POA sin detalle"}`;
    const secondary = [
      (allocation.org_unit ?? line?.org_unit)?.name,
      `Año fiscal: ${allocation.fiscal_year ?? line?.fiscal_year?.year ?? "—"}`,
      `Monto: ${formatRequestCurrency(Number(allocation.amount ?? 0), allocation.currency ?? null)}`,
      `Mes: ${allocation.budget_month ?? "—"}`,
    ].filter(Boolean).join(" · ");
    return { allocation, primary, secondary, full: `${primary} · ${secondary}` };
  });
  const selected = options.find(option => option.allocation.id === value);
  return <Select value={value} onValueChange={onValueChange} disabled={disabled}>
    <SelectTrigger aria-label={label} aria-describedby={[describedBy, selected ? descriptionId : null].filter(Boolean).join(" ") || undefined}
      title={selected?.full} className="min-w-0 max-w-full cursor-pointer disabled:cursor-not-allowed [&>span]:min-w-0 [&>span]:truncate [&>svg]:shrink-0">
      <SelectValue placeholder={placeholder}>{selected?.primary ?? placeholder}</SelectValue>
    </SelectTrigger>
    {selected && <span id={descriptionId} className="sr-only">{selected.full}</span>}
    <SelectContent position="popper" collisionPadding={12} className="min-w-0 [&_[data-radix-select-viewport]]:min-w-0"
      style={{ width: "var(--radix-select-trigger-width)", maxWidth: "min(calc(100vw - 24px), var(--radix-select-content-available-width))", maxHeight: "min(20rem, var(--radix-select-content-available-height))" }}>
      {options.map(({ allocation, primary, secondary, full }) => <SelectItem key={allocation.id} value={allocation.id!}
        disabled={Boolean(currency && allocation.currency !== currency)} textValue={full} title={full}
        className="min-w-0 cursor-pointer whitespace-normal break-words [overflow-wrap:anywhere] data-[disabled]:cursor-not-allowed">
        <span className="block font-medium">{primary}</span>
        <span className="block text-xs text-muted-foreground">{secondary}</span>
      </SelectItem>)}
    </SelectContent>
  </Select>;
}
