"use client";

import { useSyncExternalStore } from "react";
import { getQueryCacheAuthNamespace, invalidateQueryPrefix, invalidateQueryTag } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";

const listeners = new Set<() => void>();
let namespace = "";
let generation = 0;
const years = new Map<string, number>();
const lineYears = new Map<string, string>();
const calendarYears = new Map<string, number>();
const lines = new Map<string, number>();
const fundingLines = new Map<string, number>();
const allocationYears = new Map<string, string>();
const fundingBatches = new Map<string, { changed: boolean; publish: () => void }>();
let unknownYearGeneration = 0;

function currentNamespace() {
  const next = getQueryCacheAuthNamespace();
  if (namespace !== next) {
    namespace = next;
    years.clear();
    lineYears.clear();
    calendarYears.clear();
    lines.clear();
    fundingLines.clear();
    allocationYears.clear();
    fundingBatches.clear();
    unknownYearGeneration = 0;
    generation = 0;
  }
  return next;
}

interface PoaLineScope {
  id: string;
  fiscal_year_id?: string;
  fiscalYear?: { year: number };
}

export function rememberPoaLine(line: PoaLineScope, session: string) {
  if (currentNamespace() === session && line.fiscal_year_id) {
    lineYears.set(line.id, line.fiscal_year_id);
    if (line.fiscalYear?.year) calendarYears.set(line.fiscal_year_id, line.fiscalYear.year);
  }
}

export function poaYearTag(year?: string) { return `poa:year:${year ?? "unknown"}`; }

export function rememberPoaAllocation(id: string, year: string, session: string) {
  if (currentNamespace() === session) allocationYears.set(id, year);
}

export function beginPoaAllocationMutation(id?: string, year?: string) {
  currentNamespace();
  return beginPoaMutation(undefined, year ?? (id ? allocationYears.get(id) : undefined));
}

// Una configuración lógica puede contener varias escrituras; publicar una sola vez,
// también cuando una escritura posterior falla después de un commit parcial.
export function beginPoaFundingBatch(lineId: string) {
  const session = currentNamespace();
  const publish = beginPoaMutation(lineId, undefined, true);
  const batch = { changed: false, publish };
  fundingBatches.set(lineId, batch);
  return () => {
    if (currentNamespace() !== session || fundingBatches.get(lineId) !== batch) return;
    fundingBatches.delete(lineId);
    if (batch.changed) batch.publish();
  };
}

export function beginPoaFundingMutation(lineId: string) {
  const session = currentNamespace();
  const publish = beginPoaMutation(lineId, undefined, true);
  return () => {
    if (currentNamespace() !== session) return;
    const batch = fundingBatches.get(lineId);
    if (batch) batch.changed = true;
    else publish();
  };
}

// Capturar antes de await: una respuesta de otra sesión nunca publica en la nueva.
export function beginPoaMutation(lineId?: string, fiscalYearId?: string, fundingOnly = false) {
  const session = currentNamespace();
  const oldYear = fiscalYearId ?? (lineId ? lineYears.get(lineId) : undefined);
  return (line?: PoaLineScope) => {
    if (currentNamespace() !== session) return;
    const affected = new Set([oldYear, line?.fiscal_year_id].filter((year): year is string => Boolean(year)));
    if (line) rememberPoaLine(line, session);
    generation += 1;
    const affectedLine = lineId ?? line?.id;
    if (affectedLine) {
      lines.set(affectedLine, generation);
      if (fundingOnly) fundingLines.set(affectedLine, generation);
    }
    if (affected.size) {
      affected.forEach((year) => {
        years.set(year, generation);
        invalidateQueryTag(poaYearTag(year));
        invalidateQueryPrefix(["budget", "balance", year]);
        invalidateQueryPrefix(["budget", "funding-source-allocations", year]);
        const calendarYear = calendarYears.get(year);
        if (calendarYear) {
          years.set(`calendar:${calendarYear}`, generation);
          invalidateQueryTag(poaYearTag(`calendar:${calendarYear}`));
        }
      });
    } else {
      // Sin año fiable: sólo el dominio POA, nunca otros usuarios ni catálogos.
      unknownYearGeneration = generation;
      invalidateQueryTag("poa");
      invalidateQueryPrefix(["budget", "balance"]);
      invalidateQueryPrefix(["budget", "funding-source-allocations"]);
    }
    if (!affected.size) invalidateQueryPrefix(["dashboard", "budget-execution"]);
    if (!affected.size || [...affected].some((year) => !calendarYears.has(year))) {
      // Sin correspondencia calendario fiable: invalidación pasiva del dominio exacto.
      invalidateQueryPrefix(["dashboard", "org-unit-execution"]);
      invalidateQueryPrefix(["dashboard", "org-unit-execution-options"]);
    }
    listeners.forEach((listener) => listener());
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePoaMutationVersion(fiscalYearId?: string) {
  useAuthStore((state) => state.user);
  return useSyncExternalStore(subscribe, () => {
    const session = currentNamespace();
    const version = fiscalYearId ? Math.max(years.get(fiscalYearId) ?? 0, unknownYearGeneration) : generation;
    return `${session}:${version}`;
  }, () => "server:0");
}

export function usePoaLineMutationVersion(lineId: string, fundingOnly = false) {
  useAuthStore((state) => state.user);
  return useSyncExternalStore(subscribe, () => {
    const session = currentNamespace();
    return `${session}:${(fundingOnly ? fundingLines : lines).get(lineId) ?? 0}`;
  }, () => "server:0");
}
