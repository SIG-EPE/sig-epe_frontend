import { ArrowRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { SettlementPendingItem, SettlementProgressTask } from "@/lib/settlement-preparation-vm";

interface SettlementNextActionProps {
  task: SettlementProgressTask;
  disabled?: boolean;
  onGo: (item: SettlementPendingItem) => void;
}

// Primera tarea no completada de «Tu avance» > «Preparación», con el mismo destino que ya tiene.
export function SettlementNextAction({ task, disabled = false, onGo }: SettlementNextActionProps) {
  const action = task.action;
  const actionable = Boolean(action) && task.state !== "checking";
  const content = (
    <>
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Siguiente acción</span>
      <span className="min-w-0 flex-1 break-words text-sm font-medium">{task.label}</span>
    </>
  );
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" data-testid="settlement-next-action">
      {actionable ? (
        <Button type="button" variant="ghost" disabled={disabled} onClick={() => onGo(action!)}
          className="h-auto min-h-11 w-full min-w-0 justify-start gap-3 whitespace-normal px-3 py-2 text-left hover:bg-amber-100 dark:hover:bg-amber-900">
          {content}
          <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
        </Button>
      ) : (
        <p className="flex min-h-11 min-w-0 items-center gap-3 px-3 py-2">{content}</p>
      )}
    </div>
  );
}
