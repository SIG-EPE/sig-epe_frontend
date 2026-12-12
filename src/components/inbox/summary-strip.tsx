import { cn } from "@/lib/utils";

export interface SummaryItem {
  label: string;
  value: string;
  hint?: string;
}

interface SummaryStripProps {
  items: SummaryItem[];
  /** Shown under the figures when they are partial, e.g. a missing exchange rate. */
  warning?: string;
}

/** The figures of an inbox view: one bordered strip divided by lines, at most four figures. */
export function SummaryStrip({ items, warning }: SummaryStripProps) {
  return (
    <section aria-label="Resumen" className="border bg-card">
      <div className="grid grid-cols-2 md:grid-flow-col md:auto-cols-fr md:grid-cols-none">
        {items.map((item, index) => (
          <div
            key={item.label}
            className={cn("px-4 py-3.5", index < items.length - 1 && "md:border-r")}
          >
            <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {item.label}
            </div>
            <div className="mt-1 text-[22px] font-bold whitespace-nowrap tabular-nums">
              {item.value}
            </div>
            {item.hint ? (
              <div className="mt-0.5 text-xs text-muted-foreground">{item.hint}</div>
            ) : null}
          </div>
        ))}
      </div>
      {warning ? (
        <p className="border-t border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
          {warning}
        </p>
      ) : null}
    </section>
  );
}
