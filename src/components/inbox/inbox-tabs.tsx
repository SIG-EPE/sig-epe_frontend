"use client";

import { useRef, type KeyboardEvent } from "react";

import { cn } from "@/lib/utils";

export type InboxTabTone = "neutral" | "warn" | "bad";

export interface InboxTab<T extends string> {
  value: T;
  label: string;
  count?: number;
  tone?: InboxTabTone;
}

interface InboxTabsProps<T extends string> {
  label: string;
  tabs: InboxTab<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Id of the InboxTabPanel these tabs filter; every tab points to it. */
  panelId?: string;
}

/** Id of a tab, so the panel can name the active one. */
function tabId(panelId: string, value: string) {
  return `${panelId}-tab-${value}`;
}

const COUNT_TONE: Record<InboxTabTone, string> = {
  neutral: "bg-muted text-foreground/80",
  warn: "bg-amber-100 text-amber-900",
  bad: "bg-red-100 text-red-800",
};

/** Views of an inbox: an underlined tab bar whose counts say how much work each view holds. */
export function InboxTabs<T extends string>({ label, tabs, value, onChange, panelId }: InboxTabsProps<T>) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  function select(next: T) {
    if (next !== value) onChange(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    const nextIndex = (index + step + tabs.length) % tabs.length;
    // Roving tabindex: focus follows the selection, or the next arrow starts from a stale tab.
    buttons.current[nextIndex]?.focus();
    select(tabs[nextIndex].value);
  }

  // A value outside the tabs (a status only another filter offers) must not leave the
  // tablist without a keyboard stop, so the first tab takes it.
  const focusIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.value === value),
  );

  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap border-b">
      {tabs.map((tab, index) => {
        const active = tab.value === value;
        return (
          <button
            key={tab.value}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="tab"
            id={panelId ? tabId(panelId, tab.value) : undefined}
            aria-controls={panelId}
            aria-selected={active}
            tabIndex={index === focusIndex ? 0 : -1}
            onClick={() => select(tab.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "-mb-px inline-flex h-12 cursor-pointer items-center gap-2 border-b-[3px] px-3.5 text-sm whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring",
              active
                ? "border-primary font-semibold text-foreground"
                : "border-transparent font-medium text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
            {/* The space keeps the count apart in the accessible name: "Pendientes 5". */}
            {tab.count !== undefined ? " " : null}
            {tab.count !== undefined ? (
              <span
                className={cn(
                  "px-1.5 py-px text-xs font-semibold tabular-nums",
                  active ? "bg-primary text-primary-foreground" : COUNT_TONE[tab.tone ?? "neutral"],
                )}
              >
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Props for the one region every tab filters, spread on the existing results
 * element. The tabs change the URL, not the panel, so a single panel labelled by
 * the active tab is the whole tab pattern.
 */
export function inboxTabPanelProps<T extends string>(id: string, tabs: InboxTab<T>[], value: T) {
  const active = tabs.find((tab) => tab.value === value);
  // A filter no tab stands for (a status picked elsewhere) selects no tab, so the
  // panel is not named after one.
  return {
    role: "tabpanel" as const,
    id,
    ...(active ? { "aria-labelledby": tabId(id, active.value) } : {}),
  };
}
