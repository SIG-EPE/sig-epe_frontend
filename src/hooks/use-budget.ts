"use client";

// -------------------------------------------------------
// Budget hooks — SIG-EPE
// Hooks para consumo del API de presupuesto
// -------------------------------------------------------

import { useState, useCallback, useEffect, useRef } from "react";
import { beginPoaMutation, beginPoaFundingMutation, beginPoaAllocationMutation, rememberPoaAllocation, usePoaLineMutationVersion, poaYearTag, rememberPoaLine, usePoaMutationVersion } from "@/hooks/use-poa-mutation-version";
import { usePoaCachedResource } from "@/hooks/use-poa-cached-resource";
import { toast } from "sonner";
import { api, ApiRequestError } from "@/lib/api-client";
import { useCachedResource } from "@/hooks/use-cached-resource";
import type { PlanningType } from "@/lib/planning-types";
import {
  cachedQuery,
  getQueryCacheAuthNamespace,
  invalidateQueryTag,
  logQueryCacheDiagnostic,
  QUERY_CACHE_TTL_MS,
} from "@/lib/query-cache";
import { QUERY_TAGS } from "@/lib/query-tags";
import { useAuthStore } from "@/stores/auth-store";
import type {
  BalanceData,
  BalanceFilters,
  FiscalYear,
  PlanningLine,
  MonthlyEntry,
  FundingSourceAllocation as LineFundingSourceAllocationFromTypes,
  ManualExecution,
  PlanningLineStats,
  PlanningLineStatsResponse,
  PlanningLineTerritorySelectionInput,
} from "@/types/budget";

const PLANNING_LINE_STAT_KEYS = [
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "REJECTED",
] as const;

export const PLANNING_LINE_STATE_CONFLICT_CODE = "PLANNING_LINE_STATE_CONFLICT";
export const PLANNING_LINE_STATE_CONFLICT_MESSAGE =
  "La línea POA cambió de estado y la operación ya no puede completarse. Actualiza para ver su estado actual.";

interface PlanningLineStatDisplayBucket {
  count: number | undefined;
  total: number | undefined;
}
type PlanningLineStatsDisplay = Record<keyof PlanningLineStats, PlanningLineStatDisplayBucket>;
const EMPTY_PLANNING_LINE_STATS: PlanningLineStatsDisplay = {
  DRAFT: { count: undefined, total: undefined },
  SUBMITTED: { count: undefined, total: undefined },
  APPROVED: { count: undefined, total: undefined },
  REJECTED: { count: undefined, total: undefined },
};

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPlanningLineStatsResponse(
  value: unknown,
): value is PlanningLineStatsResponse {
  return isObjectRecord(value) && isObjectRecord(value.stats);
}

function normalizePlanningLineStats(
  response: PlanningLineStats | PlanningLineStatsResponse,
): PlanningLineStatsDisplay {
  const source = isPlanningLineStatsResponse(response)
    ? response.stats
    : response;
  const sourceRecord: Record<string, unknown> = isObjectRecord(source)
    ? source
    : {};

  return PLANNING_LINE_STAT_KEYS.reduce<PlanningLineStatsDisplay>((acc, key) => {
    const bucket = sourceRecord[key];
    const bucketRecord = isObjectRecord(bucket) ? bucket : {};
    const count =
      typeof bucketRecord.count === "number" ? bucketRecord.count : undefined;
    const total =
      typeof bucketRecord.total === "number" ? bucketRecord.total : undefined;

    return {
      ...acc,
      [key]: { count, total },
    };
  }, EMPTY_PLANNING_LINE_STATS);
}

// -------------------------------------------------------
// Hook para obtener el balance presupuestal
// GET /budget/balance/:fiscalYearId
// -------------------------------------------------------

interface UseBalanceReturn {
  data: BalanceData | null;
  isLoading: boolean;
  isInitialLoading: boolean;
  isRefreshing: boolean;
  error: Error | null;
  refetch: (options?: { force?: boolean }) => Promise<void>;
}

export function useBalance(
  fiscalYearId: string,
  filters?: BalanceFilters,
): UseBalanceReturn {
  const version = usePoaMutationVersion(fiscalYearId);
  const session = getQueryCacheAuthNamespace();
  const [loadedSession, setLoadedSession] = useState<string | null>(null);
  const [data, setData] = useState<BalanceData | null>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const requestSequenceRef = useRef(0);
  const dataRef = useRef<BalanceData | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);

  const refetch = useCallback(
    async (options?: { force?: boolean }) => {
      if (!fiscalYearId || authIsLoading || !accessToken) return;
      const requestSequence = requestSequenceRef.current + 1;
      requestSequenceRef.current = requestSequence;
      const hasPreviousData = dataRef.current !== null;
      setIsInitialLoading(!hasPreviousData);
      setIsRefreshing(hasPreviousData);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (filters?.org_unit_id)
          params.set("org_unit_id", filters.org_unit_id);
        if (filters?.territory_id)
          params.set("territory_id", filters.territory_id);

        const queryString = params.toString();
        const path = `/budget/balance/${fiscalYearId}${queryString ? `?${queryString}` : ""}`;

        const result = await cachedQuery({
          key: ["budget", "balance", fiscalYearId, filters ?? {}, version],
          ttlMs: QUERY_CACHE_TTL_MS.DASHBOARD,
          tags: ["budget", "dashboard"],
          force: options?.force === true,
          queryFn: async (signal) => {
            const result = await api.get<BalanceData>(path, { signal });
            if (signal.aborted || session !== getQueryCacheAuthNamespace()) throw new DOMException("Lectura obsoleta", "AbortError");
            return result;
          },
        });
        if (requestSequenceRef.current === requestSequence && session === getQueryCacheAuthNamespace()) {
          dataRef.current = result;
          setData(result);
          setLoadedSession(session);
        } else {
          logQueryCacheDiagnostic("stale-response-ignore", [
            "budget",
            "balance",
            fiscalYearId,
            filters ?? {},
          ]);
        }
      } catch (e) {
        if (requestSequenceRef.current === requestSequence && session === getQueryCacheAuthNamespace()) {
          setError(
            e instanceof Error
              ? e
              : new Error("Error al obtener balance presupuestal"),
          );
        }
      } finally {
        if (requestSequenceRef.current === requestSequence) {
          setIsInitialLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [
      fiscalYearId,
      authIsLoading,
      accessToken,
      version,
      session,
      filters?.org_unit_id,
      filters?.territory_id,
    ],
  );

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    void refetch();
    return () => { requestSequenceRef.current += 1; };
  }, [refetch, authIsLoading, accessToken]);

  return {
    data: loadedSession === session ? data : null,
    isLoading: isInitialLoading,
    isInitialLoading,
    isRefreshing,
    error,
    refetch,
  };
}

function invalidateBudgetMutationCaches(): void {
  invalidateQueryTag("budget");
  invalidateQueryTag("dashboard");
  invalidateQueryTag("poa");
}

export function isPlanningLineStateConflict(
  error: unknown,
): error is ApiRequestError {
  return (
    error instanceof ApiRequestError &&
    error.status === 409 &&
    error.body.code === PLANNING_LINE_STATE_CONFLICT_CODE
  );
}

export function recoverFromPlanningLineStateConflict(
  error: unknown,
): string | null {
  if (!isPlanningLineStateConflict(error)) {
    return null;
  }

  invalidateQueryTag("poa");
  invalidateQueryTag("budget");
  return (
    toReadableMessage(error.body.message) ??
    PLANNING_LINE_STATE_CONFLICT_MESSAGE
  );
}

function invalidateBudgetCatalogMutationCaches(): void {
  invalidateBudgetMutationCaches();
  invalidateQueryTag("catalog");
  invalidateQueryTag(QUERY_TAGS.ANNUAL_UIT);
}

// -------------------------------------------------------
// Hook para obtener anos fiscales
// GET /budget/fiscal-years
// -------------------------------------------------------

interface UseFiscalYearsReturn {
  fiscalYears: FiscalYear[] | null;
  data: FiscalYear[] | null;
  isLoading: boolean;
  error: Error | null;
  refetch: (options?: { force?: boolean }) => Promise<void>;
}

export function useFiscalYears(): UseFiscalYearsReturn {
  const [data, setData] = useState<FiscalYear[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);

  const refetch = useCallback(
    async (options?: { force?: boolean }) => {
      if (authIsLoading || !accessToken) return;
      setIsLoading(true);
      setError(null);
      try {
        const result = await cachedQuery({
          key: ["budget", "fiscal-years"],
          ttlMs: QUERY_CACHE_TTL_MS.CATALOG,
          tags: ["budget", "catalog"],
          force: options?.force === true,
          queryFn: () => api.get<FiscalYear[]>("/budget/fiscal-years"),
        });
        setData(result);
      } catch (e) {
        setError(
          e instanceof Error ? e : new Error("Error al obtener anos fiscales"),
        );
      } finally {
        setIsLoading(false);
      }
    },
    [authIsLoading, accessToken],
  );

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    void refetch();
  }, [refetch, authIsLoading, accessToken]);

  return { fiscalYears: data, data, isLoading, error, refetch };
}

// -------------------------------------------------------
// Hook para obtener unidades organicas
// GET /catalogs/organizational-units
// -------------------------------------------------------

interface OrganizationalUnit {
  id: string;
  code: string | null;
  name: string;
  short_name?: string | null;
  description?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface UseOrganizationalUnitsReturn {
  data: OrganizationalUnit[] | null;
  isLoading: boolean;
  error: Error | null;
}

export function useOrganizationalUnits(): UseOrganizationalUnitsReturn {
  const [data, setData] = useState<OrganizationalUnit[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    cachedQuery({
      key: ["catalog", "organizational-units"],
      ttlMs: QUERY_CACHE_TTL_MS.CATALOG,
      tags: ["catalog"],
      queryFn: () =>
        api.get<OrganizationalUnit[]>("/catalogs/organizational-units"),
    })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(
            e instanceof Error
              ? e
              : new Error("Error al obtener unidades organicas"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authIsLoading, accessToken]);

  return { data, isLoading, error };
}

// -------------------------------------------------------
// Hook para obtener territorios con filtros
// GET /catalogs/territories?level=X&parent_id=Y
// -------------------------------------------------------

interface Territory {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
  parent_id: string | null;
  level: "REGION" | "PROVINCIA" | "DISTRITO" | "COMUNIDAD";
  ubigeo_code: string | null;
  created_at: string;
  updated_at: string;
}

interface UseTerritoriesReturn {
  data: Territory[] | null;
  isLoading: boolean;
  error: Error | null;
}

export function useTerritories(
  level?: string,
  parentId?: string,
): UseTerritoriesReturn {
  const [data, setData] = useState<Territory[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    const params = new URLSearchParams();
    if (level) params.set("level", level);
    if (parentId) params.set("parent_id", parentId);

    const queryString = params.toString();
    const path = `/catalogs/territories${queryString ? `?${queryString}` : ""}`;

    cachedQuery({
      key: ["catalog", "territories", { level, parentId }],
      ttlMs: QUERY_CACHE_TTL_MS.CATALOG,
      tags: ["catalog"],
      queryFn: () => api.get<Territory[]>(path),
    })
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(
            e instanceof Error ? e : new Error("Error al obtener territorios"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authIsLoading, accessToken, level, parentId]);

  return { data, isLoading, error };
}

// -------------------------------------------------------
// Planning Lines — tipos
// Re-exportados desde @/types/budget (fuente de verdad)
// -------------------------------------------------------

export type { PlanningLine, MonthlyEntry } from "@/types/budget";

/** Alias para compatibilidad con imports existentes */
export type LineFundingSourceEntry = {
  id: string;
  funding_source_id: string;
  allocated_amount: number;
  percentage: number;
  /** Relación cargada por TypeORM — camelCase */
  fundingSource?: { id: string; code: string; name: string };
};

/** @deprecated Use LineFundingSourceEntry */
export interface Partner {
  id: string;
  partner_id: string;
  allocated_amount: number;
  percentage: number;
  partner?: { id: string; code: string; name: string };
}

export interface PlanningLinesResponse {
  lines: PlanningLine[];
  total: number;
  page: number;
  limit: number;
}

// -------------------------------------------------------
// usePlanningLines — lista paginada con filtros
// GET /budget/planning-lines
// -------------------------------------------------------

export function usePlanningLines(filters?: {
  fiscal_year_id?: string;
  org_unit_id?: string;
  status?: string;
  created_by?: string;
  code?: string;
  page?: number;
}) {
  const approvalVersion = usePoaMutationVersion(filters?.fiscal_year_id);
  const session = getQueryCacheAuthNamespace();
  const code = filters?.code?.trim() || undefined;
  const normalizedFilters = filters ? { ...filters, code } : {};
  const resource = useCachedResource<{ session: string; response: PlanningLinesResponse }>({
    key: [QUERY_TAGS.BUDGET, "planning-lines", normalizedFilters, approvalVersion],
    ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
    tags: [QUERY_TAGS.BUDGET, QUERY_TAGS.POA, poaYearTag(filters?.fiscal_year_id)],
    errorMessage: "Error al cargar lineas",
    queryFn: async (signal) => {
      const params = new URLSearchParams();
      if (filters?.fiscal_year_id)
        params.set("fiscal_year_id", filters.fiscal_year_id);
      if (filters?.org_unit_id) params.set("org_unit_id", filters.org_unit_id);
      if (filters?.status) params.set("status", filters.status);
      if (filters?.created_by) params.set("created_by", filters.created_by);
      if (code) params.set("code", code);
      if (filters?.page) params.set("page", String(filters.page));

      const query = params.toString() ? `?${params.toString()}` : "";
      const response = await api.get<PlanningLinesResponse>(`/budget/planning-lines${query}`, { signal });
      if (getQueryCacheAuthNamespace() !== session || signal.aborted) throw new DOMException("Lectura obsoleta", "AbortError");
      response.lines.forEach((line) => rememberPoaLine(line, session));
      return { session, response };
    },
  });
  const data = resource.data?.session === session ? resource.data.response : null;

  return {
    lines: data?.lines ?? [],
    total: data?.total ?? 0,
    page: data?.page ?? 1,
    limit: data?.limit ?? 20,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error?.message ?? null,
    refetch: resource.refetch,
  };
}

// -------------------------------------------------------
// usePlanningLine — detalle de una linea
// GET /budget/planning-lines/:id
// -------------------------------------------------------

export function usePlanningLine(
  id: string,
  options: { measureAuthority?: "source" | "operational" } = {},
) {
  const fundingVersion = usePoaLineMutationVersion(id, true);
  const session = getQueryCacheAuthNamespace();
  const callbackSession = session;
  const [loadedSession, setLoadedSession] = useState<string | null>(null);
  const [data, setData] = useState<PlanningLine | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSequenceRef = useRef(0);
  const requestControllerRef = useRef<AbortController | null>(null);

  const authIsLoading = useAuthStore((state) => state.isLoading);
  const accessToken = useAuthStore((state) => state.accessToken);

  const refetch = useCallback(async () => {
    if (!id || authIsLoading || !accessToken) return null;
    if (callbackSession !== getQueryCacheAuthNamespace()) return null;
    const session = getQueryCacheAuthNamespace();
    const sequence = ++requestSequenceRef.current;
    requestControllerRef.current?.abort();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    setIsLoading(true);
    setError(null);
    try {
      const query =
        options.measureAuthority === "source"
          ? "?measure_authority=source"
          : "";
      const result = await api.get<PlanningLine>(
        `/budget/planning-lines/${id}${query}`,
        { signal: controller.signal },
      );
      if (requestSequenceRef.current === sequence && session === getQueryCacheAuthNamespace()) {
        rememberPoaLine(result, session);
        setData(result);
        setLoadedSession(`${session}:${id}`);
        return result;
      }
    } catch (e) {
      if (requestSequenceRef.current === sequence && !controller.signal.aborted && session === getQueryCacheAuthNamespace())
        setError(e instanceof Error ? e.message : "Error al cargar linea");
    } finally {
      if (requestSequenceRef.current === sequence) setIsLoading(false);
    }
    return null;
  }, [id, options.measureAuthority, authIsLoading, accessToken, fundingVersion, callbackSession]);

  useEffect(() => {
    if (!id || authIsLoading || !accessToken) return;
    void refetch();
    return () => { requestSequenceRef.current += 1; requestControllerRef.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, refetch, authIsLoading, accessToken]);

  const applyApprovedLine = (approvedLine: PlanningLine) => {
    if (session !== getQueryCacheAuthNamespace() || approvedLine.id !== id) return;
    requestSequenceRef.current += 1;
    requestControllerRef.current?.abort();
    setData(approvedLine);
    setLoadedSession(`${getQueryCacheAuthNamespace()}:${id}`);
    setError(null);
    setIsLoading(false);
  };

  return { line: loadedSession === `${session}:${id}` ? data : null, isLoading, error, refetch, applyApprovedLine };
}

// -------------------------------------------------------
// useSubmitPlanningLine — envia una linea
// POST /budget/planning-lines/:id/submit
// -------------------------------------------------------

export async function submitPlanningLine(id: string, fiscalYearId?: string): Promise<void> {
  const publish = beginPoaMutation(id, fiscalYearId);
  const result = await api.post<PlanningLine>(`/budget/planning-lines/${id}/submit`);
  publish(result);
}

export function useSubmitPlanningLine(id: string) {
  const [isLoading, setIsLoading] = useState(false);

  const submit = async (): Promise<void> => {
    setIsLoading(true);
    try {
      await submitPlanningLine(id);
    } finally {
      setIsLoading(false);
    }
  };

  return { submit, isLoading };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function toReadableMessage(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }

  if (Array.isArray(value)) {
    const messages = value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    return messages.length > 0 ? messages.join("\n") : null;
  }

  return null;
}

export function getPlanningLineMutationErrorMessage(
  error: unknown,
): string | null {
  if (error instanceof ApiRequestError) {
    return (
      toReadableMessage(error.body.message) ?? toReadableMessage(error.message)
    );
  }

  if (isRecord(error)) {
    const response = error.response;
    if (isRecord(response)) {
      const data = response.data;
      if (isRecord(data)) {
        const responseMessage = toReadableMessage(data.message);
        if (responseMessage) return responseMessage;
      }
    }

    const directMessage = toReadableMessage(error.message);
    if (directMessage) return directMessage;
  }

  if (error instanceof Error) {
    return toReadableMessage(error.message);
  }

  return null;
}

export function getSubmitPlanningLineErrorMessage(
  error: unknown,
): string | null {
  return getPlanningLineMutationErrorMessage(error);
}

// -------------------------------------------------------
// useApprovePlanningLine — aprueba una linea
// POST /budget/planning-lines/:id/approve
// -------------------------------------------------------

export async function approvePlanningLine(id: string): Promise<PlanningLine> {
  const publish = beginPoaMutation(id);
  const result = await api.post<PlanningLine>(`/budget/planning-lines/${id}/approve`);
  publish(result);
  return result;
}

export function useApprovePlanningLine(id: string) {
  const [isLoading, setIsLoading] = useState(false);

  const approve = async (): Promise<PlanningLine> => {
    setIsLoading(true);
    try {
      return await approvePlanningLine(id);
    } finally {
      setIsLoading(false);
    }
  };

  return { approve, isLoading };
}

// -------------------------------------------------------
// useRejectPlanningLine — rechaza una linea
// POST /budget/planning-lines/:id/reject
// -------------------------------------------------------

export function useRejectPlanningLine(id: string) {
  const [isLoading, setIsLoading] = useState(false);

  const reject = async (body: { rejection_reason: string }): Promise<void> => {
    const publish = beginPoaMutation(id);
    setIsLoading(true);
    try {
      const result = await api.post<PlanningLine>(`/budget/planning-lines/${id}/reject`, body);
      publish(result);
    } finally {
      setIsLoading(false);
    }
  };

  return { reject, isLoading };
}

// -------------------------------------------------------
// useFiscalYear — obtener un ano fiscal por id
// GET /budget/fiscal-years/:id
// -------------------------------------------------------

interface UseFiscalYearReturn {
  data: FiscalYear | null;
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
}

export function useFiscalYear(id: string): UseFiscalYearReturn {
  const [data, setData] = useState<FiscalYear | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((s) => s.isLoading);
  const accessToken = useAuthStore((s) => s.accessToken);

  const refetch = useCallback(async () => {
    if (!id) return;
    setIsLoading(true);
    setError(null);
    try {
      const result = await api.get<FiscalYear>(`/budget/fiscal-years/${id}`);
      setData(result);
    } catch (e) {
      setError(
        e instanceof Error ? e : new Error("Error al obtener año fiscal"),
      );
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refetch, authIsLoading, accessToken]);

  return { data, isLoading, error, refetch };
}

// -------------------------------------------------------
// useCreateFiscalYear — crear un ano fiscal
// POST /budget/fiscal-years
// -------------------------------------------------------

export interface CreateFiscalYearDto {
  year: number;
  annual_uit?: number;
  notes?: string;
}

export function useCreateFiscalYear() {
  const [isLoading, setIsLoading] = useState(false);

  const create = async (dto: CreateFiscalYearDto): Promise<FiscalYear> => {
    setIsLoading(true);
    try {
      const result = await api.post<FiscalYear>("/budget/fiscal-years", dto);
      invalidateBudgetCatalogMutationCaches();
      return result;
    } catch (error) {
      invalidateBudgetCatalogMutationCaches();
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  return { create, isLoading };
}

// -------------------------------------------------------
// useUpdateFiscalYear — actualizar notas de un ano fiscal
// PATCH /budget/fiscal-years/:id
// -------------------------------------------------------

export interface UpdateFiscalYearDto {
  notes?: string;
  annual_uit?: number;
  annual_uit_source?: string;
  annual_uit_reason?: string;
}

export function useUpdateFiscalYear(id: string) {
  const [isLoading, setIsLoading] = useState(false);
  const pending = useRef(false);

  const update = async (dto: UpdateFiscalYearDto): Promise<FiscalYear> => {
    if (pending.current) throw new Error("Operación en curso");
    pending.current = true;
    setIsLoading(true);
    try {
      const result = await api.patch<FiscalYear>(
        `/budget/fiscal-years/${id}`,
        dto,
      );
      invalidateBudgetCatalogMutationCaches();
      return result;
    } catch (error) {
      invalidateBudgetCatalogMutationCaches();
      throw error;
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  };

  return { update, isLoading };
}

// -------------------------------------------------------
// useActivateFiscalYear — activar un ano fiscal
// POST /budget/fiscal-years/:id/activate
// -------------------------------------------------------

export function useActivateFiscalYear(id: string) {
  const [isLoading, setIsLoading] = useState(false);

  const activate = async (): Promise<FiscalYear> => {
    setIsLoading(true);
    try {
      const result = await api.post<FiscalYear>(
        `/budget/fiscal-years/${id}/activate`,
      );
      invalidateBudgetCatalogMutationCaches();
      return result;
    } catch (error) {
      invalidateBudgetCatalogMutationCaches();
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  return { activate, isLoading };
}

// -------------------------------------------------------
// useCloseFiscalYear — cerrar un ano fiscal
// POST /budget/fiscal-years/:id/close
// -------------------------------------------------------

export function useCloseFiscalYear(id: string) {
  const [isLoading, setIsLoading] = useState(false);

  const close = async (): Promise<FiscalYear> => {
    setIsLoading(true);
    try {
      const result = await api.post<FiscalYear>(
        `/budget/fiscal-years/${id}/close`,
      );
      invalidateBudgetCatalogMutationCaches();
      return result;
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  return { close, isLoading };
}

// -------------------------------------------------------
// useMonthlyDistribution — obtener distribución mensual
// GET /budget/planning-lines/:id/monthly
// -------------------------------------------------------

export interface MonthlyDistribution {
  id: string;
  planning_line_id: string;
  month: number;
  planned_amount: number;
  executed_amount: number;
  execution_details?: MonthlyEntry["execution_details"];
}

interface UseMonthlyDistributionReturn {
  data: MonthlyDistribution[] | null;
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
}

export function useMonthlyDistribution(
  lineId: string,
): UseMonthlyDistributionReturn {
  const [data, setData] = useState<MonthlyDistribution[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const refetch = useCallback(async () => {
    if (!lineId) return;
    setIsLoading(true);
    setError(null);
    try {
      const result = await api.get<MonthlyDistribution[]>(
        `/budget/planning-lines/${lineId}/monthly`,
      );
      setData(result);
    } catch (e) {
      setError(
        e instanceof Error
          ? e
          : new Error("Error al obtener distribución mensual"),
      );
    } finally {
      setIsLoading(false);
    }
  }, [lineId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  return { data, isLoading, error, refetch };
}

// -------------------------------------------------------
// Partner Allocations — tipos
// -------------------------------------------------------

export interface FundingSourceAllocation {
  id: string;
  fiscal_year_id: string;
  funding_source_id: string;
  total_contribution: number;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // Relaciones opcionales que el backend puede incluir (camelCase — TypeORM)
  fundingSource?: { id: string; code: string; name: string };
  fiscal_year?: { id: string; year: number };
}

/** @deprecated Use FundingSourceAllocation */
export type PartnerAllocation = FundingSourceAllocation & {
  partner_id: string;
  partner?: { id: string; code: string; name: string };
};

export interface CreateFundingSourceAllocationDto {
  fiscal_year_id: string;
  funding_source_id: string;
  total_contribution: number;
  notes?: string;
}

/** @deprecated Use CreateFundingSourceAllocationDto */
export type CreatePartnerAllocationDto = CreateFundingSourceAllocationDto & {
  partner_id?: string;
};

export interface UpdateFundingSourceAllocationDto {
  total_contribution?: number;
  notes?: string;
}

/** @deprecated Use UpdateFundingSourceAllocationDto */
export type UpdatePartnerAllocationDto = UpdateFundingSourceAllocationDto;

// -------------------------------------------------------
// useFundingSourceAllocations — listar aportes por año fiscal
// GET /budget/funding-source-allocations?fiscal_year_id=xxx
// -------------------------------------------------------

export function useFundingSourceAllocations(fiscalYearId?: string) {
  const version = usePoaMutationVersion(fiscalYearId);
  const resource = usePoaCachedResource<FundingSourceAllocation[]>({
    enabled: Boolean(fiscalYearId),
    key: [QUERY_TAGS.BUDGET, "funding-source-allocations", fiscalYearId],
    ttlMs: QUERY_CACHE_TTL_MS.MUTABLE_LIST,
    tags: [QUERY_TAGS.BUDGET],
    errorMessage: "Error al obtener aportes",
    queryFn: async (signal) => {
      const session = getQueryCacheAuthNamespace();
      const result = await api.get<FundingSourceAllocation[]>(
        `/budget/funding-source-allocations?fiscal_year_id=${fiscalYearId}`,
        { signal },
      );
      result.forEach((allocation) => rememberPoaAllocation(allocation.id, allocation.fiscal_year_id, session));
      return result;
    },
  }, version);

  return {
    data: resource.data,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error,
    refetch: resource.refetch,
  };
}

/** @deprecated Use useFundingSourceAllocations */
export const usePartnerAllocations = useFundingSourceAllocations;

// -------------------------------------------------------
// useCreateFundingSourceAllocation
// POST /budget/funding-source-allocations
// -------------------------------------------------------

export function useCreateFundingSourceAllocation() {
  const [isLoading, setIsLoading] = useState(false);

  const create = async (
    dto: CreateFundingSourceAllocationDto,
  ): Promise<FundingSourceAllocation> => {
    const publish = beginPoaAllocationMutation(undefined, dto.fiscal_year_id);
    setIsLoading(true);
    try {
      const result = await api.post<FundingSourceAllocation>(
        "/budget/funding-source-allocations",
        dto,
      );
      publish({ id: result.id, fiscal_year_id: result.fiscal_year_id });
      return result;
    } finally {
      setIsLoading(false);
    }
  };

  return { create, isLoading };
}

/** @deprecated Use useCreateFundingSourceAllocation */
export const useCreatePartnerAllocation = useCreateFundingSourceAllocation;

// -------------------------------------------------------
// useUpdateFundingSourceAllocation
// PATCH /budget/funding-source-allocations/:id
// -------------------------------------------------------

export function useUpdateFundingSourceAllocation(id: string) {
  const [isLoading, setIsLoading] = useState(false);

  const update = async (
    dto: UpdateFundingSourceAllocationDto,
  ): Promise<FundingSourceAllocation> => {
    const publish = beginPoaAllocationMutation(id);
    setIsLoading(true);
    try {
      const result = await api.patch<FundingSourceAllocation>(
        `/budget/funding-source-allocations/${id}`,
        dto,
      );
      publish({ id: result.id, fiscal_year_id: result.fiscal_year_id });
      return result;
    } finally {
      setIsLoading(false);
    }
  };

  return { update, isLoading };
}

/** @deprecated Use useUpdateFundingSourceAllocation */
export const useUpdatePartnerAllocation = useUpdateFundingSourceAllocation;

// -------------------------------------------------------
// useDeleteFundingSourceAllocation
// DELETE /budget/funding-source-allocations/:id
// -------------------------------------------------------

export function useDeleteFundingSourceAllocation() {
  const [isLoading, setIsLoading] = useState(false);

  const remove = async (id: string): Promise<void> => {
    const publish = beginPoaAllocationMutation(id);
    setIsLoading(true);
    try {
      await api.delete(`/budget/funding-source-allocations/${id}`);
      publish();
    } finally {
      setIsLoading(false);
    }
  };

  return { remove, isLoading };
}

/** @deprecated Use useDeleteFundingSourceAllocation */
export const useDeletePartnerAllocation = useDeleteFundingSourceAllocation;

// -------------------------------------------------------
// useFundingSources — fuentes de financiamiento desde catálogos
// GET /catalogs/funding-sources
// -------------------------------------------------------

export interface FundingSourceCatalog {
  id: string;
  code: string;
  name: string;
  description?: string;
  fundingSourceType?: { id: string; name: string } | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** @deprecated Use FundingSourceCatalog */
export type BudgetPartner = FundingSourceCatalog;

export function useFundingSources() {
  const resource = useCachedResource<FundingSourceCatalog[]>({
    key: [QUERY_TAGS.CATALOGS, "funding-sources"],
    ttlMs: QUERY_CACHE_TTL_MS.CATALOG,
    tags: [QUERY_TAGS.CATALOGS, QUERY_TAGS.CATALOG, QUERY_TAGS.BUDGET],
    errorMessage: "Error al obtener fuentes de financiamiento",
    queryFn: () => api.get<FundingSourceCatalog[]>("/catalogs/funding-sources"),
  });

  return {
    data: resource.data,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error,
    refetch: resource.refetch,
  };
}

/** @deprecated Use useFundingSources */
export const useBudgetPartners = useFundingSources;

// -------------------------------------------------------
// useBudgetPrograms — programas desde catálogos, filtrable por planning_type
// GET /catalogs/budget-programs?planning_type=X
// -------------------------------------------------------

export interface BudgetProgram {
  id: string;
  code: string;
  name: string;
  planningType: string | null;
  is_active: boolean;
  territory_id: string | null;
  created_at: string;
  updated_at: string;
}

export function useBudgetPrograms(planningType?: string) {
  const resource = useCachedResource<BudgetProgram[]>({
    key: [QUERY_TAGS.CATALOGS, "budget-programs", { planningType }],
    ttlMs: QUERY_CACHE_TTL_MS.CATALOG,
    tags: [QUERY_TAGS.CATALOGS, QUERY_TAGS.CATALOG, QUERY_TAGS.BUDGET],
    errorMessage: "Error al obtener programas",
    queryFn: () => {
      const params = new URLSearchParams();
      if (planningType) params.set("planning_type", planningType);
      const qs = params.toString() ? `?${params.toString()}` : "";
      return api.get<BudgetProgram[]>(`/catalogs/budget-programs${qs}`);
    },
  });

  return {
    data: resource.data,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error,
    refetch: resource.refetch,
  };
}

// -------------------------------------------------------
// useBudgetCategories — categorías desde catálogos
// GET /catalogs/budget-categories
// -------------------------------------------------------

export interface BudgetCategory {
  id: string;
  code: string;
  name: string;
  description?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export function useBudgetCategories() {
  const resource = useCachedResource<BudgetCategory[]>({
    key: [QUERY_TAGS.CATALOGS, "budget-categories"],
    ttlMs: QUERY_CACHE_TTL_MS.CATALOG,
    tags: [QUERY_TAGS.CATALOGS, QUERY_TAGS.CATALOG, QUERY_TAGS.BUDGET],
    errorMessage: "Error al obtener categorías",
    queryFn: () => api.get<BudgetCategory[]>("/catalogs/budget-categories"),
  });

  return {
    data: resource.data,
    isLoading: resource.isLoading,
    isInitialLoading: resource.isInitialLoading,
    isRefreshing: resource.isRefreshing,
    error: resource.error,
    refetch: resource.refetch,
  };
}

// -------------------------------------------------------
// useActiveFiscalYear — año fiscal activo
// GET /budget/fiscal-years?status=ACTIVE
// -------------------------------------------------------

export function useActiveFiscalYear() {
  const [data, setData] = useState<FiscalYear | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((s) => s.isLoading);
  const accessToken = useAuthStore((s) => s.accessToken);

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    api
      .get<FiscalYear[]>("/budget/fiscal-years?status=ACTIVE")
      .then((result) => {
        if (!cancelled) setData(result[0] ?? null);
      })
      .catch((e) => {
        if (!cancelled)
          setError(
            e instanceof Error
              ? e
              : new Error("Error al obtener año fiscal activo"),
          );
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authIsLoading, accessToken]);

  return { data, isLoading, error };
}

// -------------------------------------------------------
// useCreatePlanningLine — crear línea POA
// POST /budget/planning-lines
// -------------------------------------------------------

export interface CreatePlanningLineResourceDto {
  name: string;
  action_id: string;
}

export interface CreatePlanningLineDto {
  fiscal_year_id: string;
  organizational_unit_id: string;
  budget_category_id: string;
  territory_id?: string;
  territory_selection?: PlanningLineTerritorySelectionInput;
  planning_type: PlanningType;
  resource_description?: string;
  resource_id?: string;
  new_resource?: CreatePlanningLineResourceDto;
  operative_action_id?: string | null;
  importance?: string;
  frequency?: string;
  unit_price: number;
  quantity: number;
  program_id?: string;
  component_id?: string;
}

export function useUpdatePlanningLineTerritory(id: string) {
  const [isLoading, setIsLoading] = useState(false);

  const update = async (
    territorySelection: PlanningLineTerritorySelectionInput,
  ): Promise<PlanningLine> => {
    const publish = beginPoaMutation(id);
    setIsLoading(true);
    try {
      const result = await api.patch<PlanningLine>(
        `/budget/planning-lines/${id}`,
        {
          territory_selection: territorySelection,
        },
      );
      publish(result);
      return result;
    } finally {
      setIsLoading(false);
    }
  };

  return { update, isLoading };
}

// PATCH ordinario para DRAFT: únicamente las dos bases del costo.
export function useUpdateDraftPlanningLineCost(id: string) {
  const [isLoading, setIsLoading] = useState(false);
  const pending = useRef(false);

  const update = async (dto: { unit_price: number; quantity: number }): Promise<PlanningLine> => {
    const publish = beginPoaMutation(id);
    if (pending.current) throw new Error("Operación en curso");
    pending.current = true;
    setIsLoading(true);
    try {
      const result = await api.patch<PlanningLine>(`/budget/planning-lines/${id}`, dto);
      publish(result);
      return result;
    } finally {
      pending.current = false;
      setIsLoading(false);
    }
  };

  return { update, isLoading };
}

export function useCreatePlanningLine() {
  const [isLoading, setIsLoading] = useState(false);

  const create = async (
    dto: CreatePlanningLineDto,
  ): Promise<{ id: string }> => {
    const publish = beginPoaMutation(undefined, dto.fiscal_year_id);
    setIsLoading(true);
    try {
      const result = await api.post<{ id: string }>(
        "/budget/planning-lines",
        dto,
      );
      publish(result);
      return result;
    } finally {
      setIsLoading(false);
    }
  };

  return { create, isLoading };
}

// -------------------------------------------------------
// Line Funding Sources — tipos e interfaces
// -------------------------------------------------------

export interface LineFundingSource {
  id: string;
  funding_source_id: string;
  planning_line_id: string;
  allocated_amount?: number | null;
  percentage?: number | null;
  created_at: string;
  /** Relación cargada por TypeORM — el backend serializa en camelCase */
  fundingSource?: { id: string; code: string; name: string };
}

/** @deprecated Use LineFundingSource */
export interface LinePartner {
  id: string;
  partner_id: string;
  planning_line_id: string;
  allocated_amount: number;
  percentage: number;
  created_at: string;
  partner?: { id: string; code: string; name: string };
}

export interface FundingSourceSuggestion {
  fundingSourceId: string;
  fundingSourceName: string;
  suggestedAmount: number;
  availableBalance: number;
  percentage: number;
}

/** @deprecated Use FundingSourceSuggestion */
export interface PartnerSuggestion {
  partnerId: string;
  partnerName: string;
  suggestedAmount: number;
  availableBalance: number;
  percentage: number;
}

// -------------------------------------------------------
// useLineFundingSources — fuentes asignadas a una línea
// GET /budget/planning-lines/:id/funding-sources
// -------------------------------------------------------

export function useLineFundingSources(lineId: string) {
  const version = usePoaLineMutationVersion(lineId);
  const session = getQueryCacheAuthNamespace();
  const sequenceRef = useRef(0);
  const [loadedSession, setLoadedSession] = useState<string | null>(null);
  const [data, setData] = useState<LineFundingSource[] | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((s) => s.isLoading);
  const accessToken = useAuthStore((s) => s.accessToken);

  const refetch = useCallback(async () => {
    if (!lineId || authIsLoading || !accessToken) return;
    const sequence = ++sequenceRef.current;
    setIsLoading(true);
    setError(null);
    try {
      const result = await api.get<LineFundingSource[]>(
        `/budget/planning-lines/${lineId}/funding-sources`,
      );
      if (sequence === sequenceRef.current && session === getQueryCacheAuthNamespace()) {
        setData(result);
        setLoadedSession(`${session}:${lineId}`);
      }
    } catch (e) {
      if (sequence === sequenceRef.current && session === getQueryCacheAuthNamespace()) setError(
        e instanceof Error
          ? e
          : new Error("Error al obtener fuentes de financiamiento de la línea"),
      );
    } finally {
      if (sequence === sequenceRef.current) setIsLoading(false);
    }
  }, [lineId, authIsLoading, accessToken, version, session]);

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    void refetch();
    return () => { sequenceRef.current += 1; };
  }, [refetch, authIsLoading, accessToken]);

  return { data: loadedSession === `${session}:${lineId}` ? data : null, isLoading, error, refetch };
}

/** @deprecated Use useLineFundingSources */
export const useLinePartners = useLineFundingSources;

// -------------------------------------------------------
// useSuggestFundingSources — sugerir distribución proporcional
// POST /budget/planning-lines/:id/funding-sources/suggest
// -------------------------------------------------------

export function useSuggestFundingSources() {
  const [isLoading, setIsLoading] = useState(false);

  const suggest = async (
    lineId: string,
    fundingSourceIds: string[],
    totalAmount: number,
  ): Promise<FundingSourceSuggestion[]> => {
    setIsLoading(true);
    try {
      const result = await api.post<{ suggestions: FundingSourceSuggestion[] }>(
        `/budget/planning-lines/${lineId}/funding-sources/suggest`,
        { fundingSourceIds, totalAmount },
      );
      return result.suggestions;
    } finally {
      setIsLoading(false);
    }
  };

  return { suggest, isLoading };
}

/** @deprecated Use useSuggestFundingSources */
export const useSuggestPartners = useSuggestFundingSources;

// -------------------------------------------------------
// useAddLineFundingSource — agregar fuente a una línea
// POST /budget/planning-lines/:id/funding-sources
// -------------------------------------------------------

export function useAddLineFundingSource() {
  const [isLoading, setIsLoading] = useState(false);

  const add = async (
    lineId: string,
    fundingSourceId: string,
  ): Promise<LineFundingSource> => {
    const publish = beginPoaFundingMutation(lineId);
    setIsLoading(true);
    try {
      const result = await api.post<LineFundingSource>(
        `/budget/planning-lines/${lineId}/funding-sources`,
        {
          funding_source_id: fundingSourceId,
        },
      );
      publish();
      return result;
    } finally {
      setIsLoading(false);
    }
  };

  return { add, isLoading };
}

/** @deprecated Use useAddLineFundingSource */
export const useAddLinePartner = useAddLineFundingSource;

// -------------------------------------------------------
// useRemoveLineFundingSource — eliminar fuente de financiamiento de una línea
// DELETE /budget/planning-lines/:id/funding-sources/:fundingSourceId
// -------------------------------------------------------

export function useRemoveLineFundingSource() {
  const [isLoading, setIsLoading] = useState(false);

  const remove = async (
    lineId: string,
    fundingSourceId: string,
  ): Promise<void> => {
    const publish = beginPoaFundingMutation(lineId);
    setIsLoading(true);
    try {
      await api.delete(
        `/budget/planning-lines/${lineId}/funding-sources/${fundingSourceId}`,
      );
      publish();
    } finally {
      setIsLoading(false);
    }
  };

  return { remove, isLoading };
}

/** @deprecated Use useRemoveLineFundingSource */
export const useRemoveLinePartner = useRemoveLineFundingSource;

// -------------------------------------------------------
// useUpsertMonthly — guardar programación mensual
// PUT /budget/planning-lines/:id/monthly
// -------------------------------------------------------

export interface UpsertMonthlyDto {
  distribution: Array<{ month: number; planned_amount: number }>;
}

export function useUpsertMonthly() {
  const [isLoading, setIsLoading] = useState(false);

  const upsert = async (
    lineId: string,
    dto: UpsertMonthlyDto,
  ): Promise<MonthlyEntry[]> => {
    const publish = beginPoaMutation(lineId);
    setIsLoading(true);
    try {
      const result = await api.put<MonthlyEntry[]>(`/budget/planning-lines/${lineId}/monthly`, dto);
      publish();
      return result;
    } finally {
      setIsLoading(false);
    }
  };

  return { upsert, isLoading };
}

// -------------------------------------------------------
// usePlanningLineStats — estadísticas agrupadas por estado
// GET /budget/planning-lines/stats?fiscal_year_id=X&org_unit_id=Y
// -------------------------------------------------------

export function usePlanningLineStats(
  fiscalYearId?: string,
  orgUnitId?: string,
) {
  const approvalVersion = usePoaMutationVersion(fiscalYearId);
  const session = getQueryCacheAuthNamespace();
  const identity = `${session}:${fiscalYearId}:${orgUnitId}`;
  const [data, setData] = useState<PlanningLineStatsDisplay | null>(null);
  const [loadedSession, setLoadedSession] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const requestSequenceRef = useRef(0);
  const requestControllerRef = useRef<AbortController | null>(null);

  const authIsLoading = useAuthStore((s) => s.isLoading);
  const accessToken = useAuthStore((s) => s.accessToken);

  const refetch = useCallback(async () => {
    const sequence = ++requestSequenceRef.current;
    requestControllerRef.current?.abort();
    if (!fiscalYearId) {
      setData(null);
      setError(null);
      return;
    }
    if (authIsLoading || !accessToken) return;
    const session = getQueryCacheAuthNamespace();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      params.set("fiscal_year_id", fiscalYearId);
      if (orgUnitId) params.set("org_unit_id", orgUnitId);
      const result = await api.get<
        PlanningLineStats | PlanningLineStatsResponse
      >(`/budget/planning-lines/stats?${params.toString()}`, { signal: controller.signal });
      if (requestSequenceRef.current === sequence && session === getQueryCacheAuthNamespace()) {
        setData(normalizePlanningLineStats(result));
        setLoadedSession(identity);
      }
    } catch (e) {
      if (requestSequenceRef.current !== sequence || controller.signal.aborted) return;
      // Un fallo de refresco no convierte el último dato confirmado en cero.
      setError(
        e instanceof Error ? e : new Error("Error al obtener estadísticas"),
      );
    } finally {
      if (requestSequenceRef.current === sequence) setIsLoading(false);
    }
  }, [fiscalYearId, orgUnitId, authIsLoading, accessToken, identity]);

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    void refetch();
    return () => { requestSequenceRef.current += 1; requestControllerRef.current?.abort(); };
  }, [refetch, authIsLoading, accessToken, approvalVersion]);

  return { data: loadedSession === identity ? data : null, isLoading, error, refetch };
}

// -------------------------------------------------------
// useManualExecutions — ejecuciones manuales de una línea
// GET /budget/planning-lines/:lineId/manual-executions?month=X
// -------------------------------------------------------

export function useManualExecutions(lineId: string, month?: number) {
  const [data, setData] = useState<ManualExecution[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const authIsLoading = useAuthStore((s) => s.isLoading);
  const accessToken = useAuthStore((s) => s.accessToken);

  const refetch = useCallback(async () => {
    if (!lineId || authIsLoading || !accessToken) return;
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (month !== undefined) params.set("month", String(month));
      const qs = params.toString() ? `?${params.toString()}` : "";
      const result = await api.get<ManualExecution[]>(
        `/budget/planning-lines/${lineId}/manual-executions${qs}`,
      );
      setData(result);
    } catch (e) {
      // Endpoint puede no existir aún — retornar array vacío
      setData([]);
      setError(
        e instanceof Error
          ? e
          : new Error("Error al obtener ejecuciones manuales"),
      );
    } finally {
      setIsLoading(false);
    }
  }, [lineId, month, authIsLoading, accessToken]);

  useEffect(() => {
    if (authIsLoading || !accessToken) return;
    void refetch();
  }, [refetch, authIsLoading, accessToken]);

  return { data, isLoading, error, refetch };
}

// -------------------------------------------------------
// useAddManualExecution — registrar ejecución manual
// POST /budget/planning-lines/:lineId/manual-executions
// -------------------------------------------------------

export interface CreateManualExecutionDto {
  month: number;
  amount: number;
  concept: string;
  execution_date: string;
}

export function useAddManualExecution(lineId: string) {
  const [isLoading, setIsLoading] = useState(false);

  const mutate = async (
    dto: CreateManualExecutionDto,
    options?: {
      onSuccess?: () => void;
      onError?: (e: Error) => void;
    },
  ): Promise<void> => {
    const publish = beginPoaMutation(lineId);
    setIsLoading(true);
    try {
      await api.post<ManualExecution>(
        `/budget/planning-lines/${lineId}/manual-executions`,
        dto,
      );
      publish();
      options?.onSuccess?.();
    } catch (e) {
      options?.onError?.(
        e instanceof Error ? e : new Error("Error al registrar ejecución"),
      );
    } finally {
      setIsLoading(false);
    }
  };

  return { mutate, isLoading };
}

// -------------------------------------------------------
// useDeleteManualExecution — eliminar ejecución manual
// DELETE /budget/planning-lines/:lineId/manual-executions/:execId
// -------------------------------------------------------

export function useDeleteManualExecution(lineId: string) {
  const [isLoading, setIsLoading] = useState(false);

  const remove = async (execId: string): Promise<void> => {
    const publish = beginPoaMutation(lineId);
    setIsLoading(true);
    try {
      await api.delete(
        `/budget/planning-lines/${lineId}/manual-executions/${execId}`,
      );
      publish();
    } finally {
      setIsLoading(false);
    }
  };

  return { remove, isLoading };
}
