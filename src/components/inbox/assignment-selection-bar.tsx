"use client";

import { GiofBulkAssignmentBar } from "@/components/giof-work/giof-work-controls";
import {
  getGiofCurrentPageSelection,
  type GiofBulkSelectableWorkItem,
} from "@/lib/giof-bulk-selection";
import {
  GIOF_BULK_ASSIGNMENT_MODE,
  GIOF_WORK_ASSIGNMENT_STATE,
  type GiofWorkPool,
} from "@/types/giof-work";

import { SelectionBar } from "./selection-bar";
import { countRows, describeSelection, REQUEST_NOUN, type InboxRowNoun } from "./selection-copy";

interface AssignmentSelectionBarProps {
  /** Marked rows that the targeted assignment can take. */
  items: GiofBulkSelectableWorkItem[];
  pool: GiofWorkPool;
  /** Whether the user may take rows for themselves (GIOF Gestor). */
  canSelfAssign: boolean;
  onClear: () => void;
  /** Reloads the inbox after an assignment. */
  onAssigned: () => Promise<unknown> | void;
  noun?: InboxRowNoun;
}

/**
 * Selection bar of the assignment inboxes (renditions and review): the sentence,
 * «Asignarme N …» for a Gestor and «Asignar / reasignar» when rows are marked.
 */
export function AssignmentSelectionBar({
  items,
  pool,
  canSelfAssign,
  onClear,
  onAssigned,
  noun = REQUEST_NOUN,
}: AssignmentSelectionBarProps) {
  // Same rows the self-assignment button takes, so its label and the sentence match it.
  const selfAssignable = canSelfAssign
    ? getGiofCurrentPageSelection(
        items,
        items.map((item) => item.requestId),
        GIOF_BULK_ASSIGNMENT_MODE.GESTOR_SELF,
      )
    : [];
  return (
    <SelectionBar
      markedCount={items.length}
      explanation={describeSelection({
        marked: items.length,
        assignable: canSelfAssign ? selfAssignable.length : items.length,
        reassignable: items.length,
        payable: 0,
        takeovers: selfAssignable.filter(
          (item) => item.work.assignmentState === GIOF_WORK_ASSIGNMENT_STATE.OTHER,
        ).length,
        toSelf: canSelfAssign,
        canPay: false,
        noun,
      })}
      onClear={onClear}
      noun={noun}
    >
      {canSelfAssign ? (
        // Hides itself when no marked row can be self-assigned, and stays
        // mounted while its confirmation or result is open.
        <GiofBulkAssignmentBar
          mode={GIOF_BULK_ASSIGNMENT_MODE.GESTOR_SELF}
          pool={pool}
          items={items}
          onClear={onClear}
          refetchPoolQueue={async () => {
            await onAssigned();
          }}
          showClear={false}
          inline
          triggerLabel={`Asignarme ${countRows(selfAssignable.length, noun)}`}
        />
      ) : null}
      {items.length > 0 ? (
        <GiofBulkAssignmentBar
          pool={pool}
          items={items}
          onClear={onClear}
          onSuccess={() => {
            void onAssigned();
          }}
          inline
        />
      ) : null}
    </SelectionBar>
  );
}
