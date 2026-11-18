import { describe, expect, it } from "vitest";

import { getPresentedRequestStatusStepperItems } from "@/lib/request-history-presentation";
import { getRequestStatusStepperItems, REQUEST_STEPPER_STATE } from "@/lib/requests";
import { REQUEST_STATUS, type RequestStatus, type RequestStatusHistoryItem } from "@/types/requests";

const { COMPLETED, CURRENT, PENDING } = REQUEST_STEPPER_STATE;

function event(
  id: string,
  from: RequestStatus | null,
  to: RequestStatus,
  created_at: string,
): RequestStatusHistoryItem {
  return {
    id,
    payment_request_id: "request",
    from_status: from,
    to_status: to,
    created_at,
    reason: null,
    comment: null,
    actor_id: null,
    actor_role: null,
  };
}

const t0604 = "2026-11-10T06:04:00Z";
const t0608 = "2026-11-10T06:08:00Z";
const t0612 = "2026-11-10T06:12:00Z";
const t0614 = "2026-11-10T06:14:00Z";
const t0620 = "2026-11-10T06:20:00Z";
const t0625 = "2026-11-10T06:25:00Z";
const t0630 = "2026-11-10T06:30:00Z";
const t0640 = "2026-11-10T06:40:00Z";

const smoke = [
  event("e1", null, REQUEST_STATUS.DRAFT, t0604),
  event("e2", REQUEST_STATUS.DRAFT, REQUEST_STATUS.SUBMITTED, t0608),
  event("e3", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.OBSERVED, t0612),
  event("e4", REQUEST_STATUS.OBSERVED, REQUEST_STATUS.SUBMITTED, t0614),
];

function summary(steps: ReturnType<typeof getPresentedRequestStatusStepperItems>) {
  return steps.map((step) => [step.label, step.state, step.date]);
}

describe("stepper path after an observation and a resubmission", () => {
  it("shows the correction step as current for the smoke-test history", () => {
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.SUBMITTED, smoke, {});
    expect(summary(steps)).toEqual([
      ["Borrador", COMPLETED, t0604],
      ["Enviada a revisión", COMPLETED, t0608],
      ["Observada", COMPLETED, t0612],
      ["Corrección enviada", CURRENT, t0614],
      ["Aprobada · pendiente de pago", PENDING, null],
      ["Pagada", PENDING, null],
    ]);
  });

  it("gives the same path from the raw function whatever the history order", () => {
    const steps = getRequestStatusStepperItems(REQUEST_STATUS.SUBMITTED, [...smoke].reverse(), {});
    expect(steps.map((step) => [step.label, step.state, step.date])).toEqual([
      ["Borrador", COMPLETED, t0604],
      ["Enviada a revisión", COMPLETED, t0608],
      ["Observada", COMPLETED, t0612],
      ["Corrección enviada", CURRENT, t0614],
      ["Aprobada · pendiente de pago", PENDING, null],
      ["Pagada", PENDING, null],
    ]);
  });

  it("keeps the correction step completed after approval", () => {
    const history = [...smoke, event("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED, t0620)];
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.APPROVED, history, {});
    expect(summary(steps)).toEqual([
      ["Borrador", COMPLETED, t0604],
      ["Enviada a revisión", COMPLETED, t0608],
      ["Observada", COMPLETED, t0612],
      ["Corrección enviada", COMPLETED, t0614],
      ["Aprobada · pendiente de pago", CURRENT, t0620],
      ["Pagada", PENDING, null],
    ]);
  });

  it("keeps the correction step completed after payment", () => {
    const history = [
      ...smoke,
      event("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED, t0620),
      event("e6", REQUEST_STATUS.APPROVED, REQUEST_STATUS.PAID, t0625),
    ];
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.PAID, history, {});
    expect(summary(steps)).toEqual([
      ["Borrador", COMPLETED, t0604],
      ["Enviada a revisión", COMPLETED, t0608],
      ["Observada", COMPLETED, t0612],
      ["Corrección enviada", COMPLETED, t0614],
      ["Aprobada · pendiente de pago", COMPLETED, t0620],
      ["Pagada", CURRENT, t0625],
    ]);
  });

  it("shows one observation and one correction for the last of several cycles", () => {
    const history = [
      ...smoke,
      event("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.OBSERVED, t0620),
      event("e6", REQUEST_STATUS.OBSERVED, REQUEST_STATUS.SUBMITTED, t0625),
    ];
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.SUBMITTED, history, {});
    expect(summary(steps)).toEqual([
      ["Borrador", COMPLETED, t0604],
      ["Enviada a revisión", COMPLETED, t0608],
      ["Observada", COMPLETED, t0620],
      ["Corrección enviada", CURRENT, t0625],
      ["Aprobada · pendiente de pago", PENDING, null],
      ["Pagada", PENDING, null],
    ]);
  });

  it("never lets the dates go backwards along the path", () => {
    const history = [
      ...smoke,
      event("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.OBSERVED, t0620),
      event("e6", REQUEST_STATUS.OBSERVED, REQUEST_STATUS.SUBMITTED, t0625),
      event("e7", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.APPROVED, t0630),
    ];
    const times = getPresentedRequestStatusStepperItems(REQUEST_STATUS.APPROVED, history, {})
      .map((step) => step.date)
      .filter((date): date is string => Boolean(date))
      .map((date) => Date.parse(date));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it("keeps Observada current and right after the submission when not yet resubmitted", () => {
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.OBSERVED, smoke.slice(0, 3), {});
    expect(summary(steps)).toEqual([
      ["Borrador", COMPLETED, t0604],
      ["Enviada a revisión", COMPLETED, t0608],
      ["Observada", CURRENT, t0612],
      ["Aprobada · pendiente de pago", PENDING, null],
      ["Pagada", PENDING, null],
    ]);
  });

  it("keeps Observada current when observed again after a first correction", () => {
    const history = [...smoke, event("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.OBSERVED, t0620)];
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.OBSERVED, history, {});
    expect(steps.map((step) => step.label)).toEqual([
      "Borrador",
      "Enviada a revisión",
      "Observada",
      "Aprobada · pendiente de pago",
      "Pagada",
    ]);
    expect(steps[2]).toMatchObject({ state: CURRENT, date: t0620 });
  });

  it("keeps a request that was never observed unchanged", () => {
    const history = [
      event("e1", null, REQUEST_STATUS.DRAFT, t0604),
      event("e2", REQUEST_STATUS.DRAFT, REQUEST_STATUS.SUBMITTED, t0608),
    ];
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.SUBMITTED, history, {});
    expect(summary(steps)).toEqual([
      ["Borrador", COMPLETED, t0604],
      ["Enviada a revisión", CURRENT, t0608],
      ["Aprobada · pendiente de pago", PENDING, null],
      ["Pagada", PENDING, null],
    ]);
  });

  it("keeps a rejected request unchanged", () => {
    const history = [...smoke, event("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.REJECTED, t0620)];
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.REJECTED, history, {});
    expect(steps.map((step) => step.label)).toEqual(["Borrador", "Enviada a revisión", "Rechazada"]);
    expect(steps[2].state).toBe(CURRENT);
  });

  it("keeps the validation step after the correction", () => {
    const history = [...smoke, event("e5", REQUEST_STATUS.SUBMITTED, REQUEST_STATUS.IN_VALIDATION, t0620)];
    const steps = getPresentedRequestStatusStepperItems(REQUEST_STATUS.IN_VALIDATION, history, {});
    expect(steps.map((step) => step.label).slice(0, 5)).toEqual([
      "Borrador",
      "Enviada a revisión",
      "Observada",
      "Corrección enviada",
      "En validación",
    ]);
    expect(steps[3].state).toBe(COMPLETED);
    expect(steps[4].state).toBe(CURRENT);
  });

  it("does not add a correction step for an isolated resubmission without a prior observation", () => {
    const history = [event("e1", REQUEST_STATUS.OBSERVED, REQUEST_STATUS.SUBMITTED, t0640)];
    const labels = getPresentedRequestStatusStepperItems(REQUEST_STATUS.SUBMITTED, history, {}).map((step) => step.label);
    expect(labels).not.toContain("Corrección enviada");
  });
});
