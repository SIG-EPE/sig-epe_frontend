"use client";

import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { MAX_SELECTED_ROWS, REQUEST_NOUN, type InboxRowNoun } from "./selection-copy";

interface SelectionBarProps {
  markedCount: number;
  /** The plain sentence from describeSelection. */
  explanation: string;
  onClear: () => void;
  /** Only the actions that apply to the marked rows. */
  children?: ReactNode;
  /** Controls that always stay at the end of the bar, such as «Ordenar por». */
  trailing?: ReactNode;
  noun?: InboxRowNoun;
  max?: number;
}

/**
 * The one selection bar of the inboxes: how many rows are marked, the actions that
 * apply to them, a single «Quitar selección» and a sentence that says what will happen.
 */
export function SelectionBar({
  markedCount,
  explanation,
  onClear,
  children,
  trailing,
  noun = REQUEST_NOUN,
  max = MAX_SELECTED_ROWS,
}: SelectionBarProps) {
  const active = markedCount > 0;
  return (
    <>
      <div
        role="region"
        aria-label="Selección"
        className={cn("space-y-1.5 border-b px-4 py-2.5", active ? "bg-primary/5" : "bg-muted/40")}
      >
        {/* With nothing marked and no trailing control the head would be an empty band. */}
        <div className={cn("flex min-h-9 flex-wrap items-center gap-3", !active && !trailing && "hidden")}>
          {active ? (
            <strong className="text-sm">
              {markedCount === 1 ? `1 ${noun.one} marcada` : `${markedCount} ${noun.many} marcadas`}
            </strong>
          ) : null}
          <span className="flex-1" />
          {children}
          {active ? (
            <Button size="sm" variant="ghost" onClick={onClear}>
              Quitar selección
            </Button>
          ) : null}
          {active && trailing ? <span className="h-6 w-px bg-border" aria-hidden="true" /> : null}
          {trailing}
        </div>
        {/* Only the sentence is live: it already says the count and what each action takes. */}
        <p aria-live="polite" className="max-w-4xl text-sm text-foreground/80">
          {explanation}
        </p>
      </div>
      {markedCount >= max ? (
        <p role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <strong>
            Llegaste al máximo de {max} {noun.many} marcadas.
          </strong>{" "}
          Para marcar otra, primero desmarca alguna.
        </p>
      ) : null}
    </>
  );
}
