import type { ReactNode } from "react";

import type { SettlementPendingItem, SettlementPreparationStep, SettlementPreparationVm } from "@/lib/settlement-preparation-vm";
import { SETTLEMENT_PREPARATION_STEP, resolveSettlementNextAction } from "@/lib/settlement-preparation-vm";
import { SettlementExtras } from "./settlement-extras";
import { SettlementNextAction } from "./settlement-next-action";
import { SettlementPendingPanel } from "./settlement-pending-panel";
import { SettlementPreparationStepper } from "./settlement-preparation-stepper";

interface SettlementPreparationFlowProps {
  vm: SettlementPreparationVm;
  disabled?: boolean;
  reviewAdvance: ReactNode;
  registerReceipts: ReactNode;
  registerReceiptsFooter?: ReactNode;
  generateAndSubmit: ReactNode;
  extrasReference?: string | null;
  extrasOptionalContent?: ReactNode;
  uploadProgress?: ReactNode;
  onStepChange: (step: SettlementPreparationStep) => void;
  onGoToTask?: (item: SettlementPendingItem) => void;
}

interface SettlementPreparationViewProps {
  id: SettlementPreparationStep;
  activeStep: SettlementPreparationStep;
  children: ReactNode;
}

function SettlementPreparationView({ id, activeStep, children }: SettlementPreparationViewProps) {
  const isActive = id === activeStep;
  return (
    <section
      aria-labelledby={`settlement-preparation-step-${id}`}
      data-testid={`settlement-preparation-view-${id}`}
      hidden={!isActive}
    >
      {children}
    </section>
  );
}

export function SettlementPreparationFlow({
  vm,
  disabled = false,
  reviewAdvance,
  registerReceipts,
  registerReceiptsFooter,
  generateAndSubmit,
  extrasReference,
  extrasOptionalContent,
  uploadProgress,
  onStepChange,
  onGoToTask,
}: SettlementPreparationFlowProps) {
  function goToPendingItem(item: SettlementPendingItem): void {
    if (onGoToTask) {
      onGoToTask(item);
      return;
    }
    onStepChange(item.targetStep);
  }

  const next = resolveSettlementNextAction(vm);
  const nextBanner = next ? <SettlementNextAction next={next} disabled={disabled} onGo={goToPendingItem} /> : null;

  return (
    <div className="@container space-y-6" data-testid="settlement-preparation-flow">
      <SettlementPreparationStepper steps={vm.steps} disabled={disabled} onStepChange={onStepChange} />
      {/* El límite del sticky incluye todos los pasos, no solo la altura del resumen. */}
      <div className="grid min-w-0 grid-cols-1 gap-4 @min-[60rem]:grid-cols-[minmax(0,1fr)_18rem] @min-[60rem]:has-[[data-minimized=true]]:grid-cols-[minmax(0,1fr)_12rem]" data-testid="settlement-preparation-layout">
      <div className="min-w-0 space-y-6 @min-[60rem]:col-start-1 @min-[60rem]:row-start-1" data-testid="settlement-preparation-content">
      <SettlementPreparationView id={SETTLEMENT_PREPARATION_STEP.REVIEW_ADVANCE} activeStep={vm.activeStep}>
        {reviewAdvance}
      </SettlementPreparationView>
      <SettlementPreparationView id={SETTLEMENT_PREPARATION_STEP.REGISTER_RECEIPTS} activeStep={vm.activeStep}>
        <div className="space-y-6">
          {nextBanner}
          {registerReceipts}
          {(extrasReference !== undefined || extrasOptionalContent) ? (
            <SettlementExtras reference={extrasReference ?? null} optionalContent={extrasOptionalContent} hasBlocker={vm.extras.hasBlocker} />
          ) : null}
          {registerReceiptsFooter}
        </div>
      </SettlementPreparationView>
      <SettlementPreparationView id={SETTLEMENT_PREPARATION_STEP.GENERATE_AND_SUBMIT} activeStep={vm.activeStep}>
        <div className="space-y-6">
          {nextBanner}
          {generateAndSubmit}
        </div>
      </SettlementPreparationView>
      </div>
      {/* «Tu avance» takes the right column once the content area is laptop-wide (60rem, measured next to the app sidebar); on narrower screens it goes after the content. */}
      <SettlementPendingPanel items={vm.pendingItems} lineTasks={vm.lineTasks} onGoToTask={goToPendingItem} totals={vm.totals} progress={vm.progress} disabled={disabled} />
      </div>
      {uploadProgress}
    </div>
  );
}
