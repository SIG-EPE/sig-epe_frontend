"use client";

import { useId, useState } from "react";
import { StatusBadge } from "@/components/requests/status-badge";
import { Button } from "@/components/ui/button";
import { formatRequestDate } from "@/lib/requests";
import type { RequestStatusHistoryItem } from "@/types/requests";
import { Badge } from "@/components/ui/badge";
import { chronologicalRequestHistory, isAdditionalRequestActivity, presentRequestHistory } from "@/lib/request-history-presentation";

interface RequestStatusHistoryProps {
  items: readonly RequestStatusHistoryItem[];
}

function getActorLabel(item: RequestStatusHistoryItem): string {
  const publicName = [item.actor?.first_name, item.actor?.last_name]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" ");
  return publicName || item.actor_role || "No informado";
}

export function RequestStatusHistory({ items }: RequestStatusHistoryProps) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">Sin historial disponible.</p>
    );
  }

  const ordered = chronologicalRequestHistory(items);
  const main = ordered.filter(item => !isAdditionalRequestActivity(item));
  const additional = ordered.filter(isAdditionalRequestActivity);
  return <>
    {main.map(item => <HistoryEntry key={item.id} item={item} />)}
    {additional.length > 0 && <AdditionalActivity key={items[0].payment_request_id} items={additional} />}
  </>;
}

function AdditionalActivity({ items }: RequestStatusHistoryProps) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  return <div className="space-y-3">
    <Button type="button" variant="ghost" aria-expanded={open} aria-controls={contentId} onClick={() => setOpen(!open)}>
      Actividad adicional ({items.length})
    </Button>
    {open && <div id={contentId} className="space-y-3">
      <p className="text-xs text-muted-foreground">Cambios administrativos y de devolución.</p>
      {items.map(item => <HistoryEntry key={item.id} item={item} />)}
    </div>}
  </div>;
}

function HistoryEntry({ item }: { item: RequestStatusHistoryItem }) {
    const { title, category, message, isRejection } = presentRequestHistory(item);
    return (
      <div key={item.id} className="rounded-md border p-3">
        <div className="flex items-center justify-between gap-3">
          {title ? (
            <p className="text-sm font-semibold">{title}</p>
          ) : (
            <StatusBadge status={item.to_status} />
          )}
          <span className="text-xs text-muted-foreground">
            Fecha: {formatRequestDate(item.created_at)}
          </span>
        </div>
        {category && <Badge variant="secondary" className="mt-2">{category}</Badge>}
        <p className="mt-2 text-sm text-muted-foreground">
          {isRejection ? "Motivo: " : ""}
          {message}
        </p>
        {isRejection ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Actor: {getActorLabel(item)}
          </p>
        ) : null}
      </div>
    );
}
