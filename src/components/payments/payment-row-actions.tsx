"use client";

import { Fragment, useRef } from "react";
import { MoreHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** One thing the user can do with a payment row. */
export interface PaymentRowAction {
  key: string;
  label: string;
  testId?: string;
  /** Rejections: shown in red and last in the menu. */
  destructive?: boolean;
  onSelect?: () => void;
  href?: string;
  /** Opens in a new tab (proof documents). */
  external?: boolean;
}

interface PaymentRowActionsProps {
  /** Row code for the menu's accessible name: «Más acciones de SOL-…». */
  label: string;
  primary?: PaymentRowAction;
  secondary: PaymentRowAction[];
}

const DESTRUCTIVE_OUTLINE =
  "border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive";

function ActionButton({ action, isPrimary }: { action: PaymentRowAction; isPrimary: boolean }) {
  const variant = isPrimary ? (action.href ? "outline" : "default") : action.destructive ? "outline" : "ghost";
  const className = action.destructive ? DESTRUCTIVE_OUTLINE : undefined;
  if (action.href) {
    return (
      <Button size="sm" variant={variant} className={className} asChild>
        <a
          href={action.href}
          data-testid={action.testId}
          {...(action.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        >
          {action.label}
        </a>
      </Button>
    );
  }
  return (
    <Button
      size="sm"
      variant={variant}
      className={className}
      onClick={action.onSelect}
      data-testid={action.testId}
    >
      {action.label}
    </Button>
  );
}

/**
 * Row actions of the payment queue: the one main action stays visible. Rare actions
 * go into a «Más acciones» menu only when there are two or more of them; a single
 * one stays as a visible button, because a one-item menu only adds a click.
 */
export function PaymentRowActions({ label, primary, secondary }: PaymentRowActionsProps) {
  const ordered = [
    ...secondary.filter((action) => !action.destructive),
    ...secondary.filter((action) => action.destructive),
  ];
  const firstDestructive = ordered.findIndex((action) => action.destructive);
  // A menu action often opens a dialog. Running it only after the menu has returned
  // focus to its trigger lets the dialog keep focus, and return it to ⋯ when it closes.
  const pendingAction = useRef<(() => void) | null>(null);
  if (!primary && ordered.length === 0) return null;
  // Max width keeps the actions column narrow: the main action and ⋯ share a line.
  return (
    <div className="flex max-w-40 flex-wrap items-center justify-end gap-1">
      {primary ? <ActionButton action={primary} isPrimary /> : null}
      {ordered.length === 1 ? <ActionButton action={ordered[0]} isPrimary={false} /> : null}
      {ordered.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Words when nothing else competes for the narrow column; the
                accessible name starts with the visible words. */}
            <Button
              size="sm"
              variant="ghost"
              className={primary ? "size-10 p-0" : "h-10 gap-1 px-2"}
              aria-label={`Más acciones de ${label}`}
              title="Más acciones"
            >
              <MoreHorizontal className="size-4" aria-hidden="true" />
              {primary ? null : <span>Más acciones</span>}
            </Button>
          </DropdownMenuTrigger>
          {/* The menu renders in a portal outside [data-inbox], so it squares itself. */}
          <DropdownMenuContent
            align="end"
            className="rounded-none [&_*]:rounded-none"
            onCloseAutoFocus={() => {
              const run = pendingAction.current;
              pendingAction.current = null;
              if (run) window.setTimeout(run, 0);
            }}
          >
            {ordered.map((action, index) => (
              <Fragment key={action.key}>
                {index === firstDestructive && index > 0 ? <DropdownMenuSeparator /> : null}
                {action.href ? (
                  <DropdownMenuItem asChild>
                    <a
                      href={action.href}
                      data-testid={action.testId}
                      {...(action.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                    >
                      {action.label}
                    </a>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem
                    className={cn(action.destructive && "text-destructive focus:text-destructive")}
                    onSelect={() => {
                      pendingAction.current = action.onSelect ?? null;
                    }}
                    data-testid={action.testId}
                  >
                    {action.label}
                  </DropdownMenuItem>
                )}
              </Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
