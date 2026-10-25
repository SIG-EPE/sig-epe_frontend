"use client";
import { useEffect, useRef, useState } from "react";
import { ApiRequestError } from "@/lib/api-client";
import { poaDetailApi, matchesBase } from "@/lib/poa-detail";
import { getQueryCacheAuthNamespace } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth-store";
import { usePoaLineMutationVersion } from "./use-poa-mutation-version";
import type { BasePlanningLine, PlanningLineFinancialSummary, PlanningLineMonthMovements } from "@/types/poa-detail";

export interface PoaReadResource<T> { data: T | null; loading: boolean; error: string | null }
function empty<T>(): PoaReadResource<T> { return { data: null, loading: false, error: null }; }
const STALE_MESSAGE = "Los datos cambiaron. Actualiza para comprobar la ejecución vigente.";
export function usePoaDetailResources(id: string, source = false) {
  const authenticated = useAuthStore((s) => Boolean(s.accessToken));
  const authLoading = useAuthStore((s) => s.isLoading);
  const actor = useAuthStore((s) => s.user?.id);
  const role = useAuthStore((s) => s.user?.role?.code);
  useAuthStore((s) => s.sessionExpiresAt);
  const session = getQueryCacheAuthNamespace();
  const version = usePoaLineMutationVersion(id, true);
  const identity = `${session}:${actor}:${role}:${id}:${source}:${authenticated}`;
  const currentIdentity = useRef(identity); currentIdentity.current = identity;
  const generation = useRef(0);
  const mounted = useRef(true);
  const controllers = useRef(new Set<AbortController>());
  const pending = useRef(new Map<string, Promise<unknown>>());
  const baseRef = useRef<BasePlanningLine | null>(null);
  const summaryRef = useRef<PlanningLineFinancialSummary | null>(null);
  const monthsRef = useRef(new Map<number, PoaReadResource<PlanningLineMonthMovements>>());
  const opened = useRef(new Set<number>());
  const stale = useRef<string | null>(null);
  const [base, setBase] = useState<PoaReadResource<BasePlanningLine>>(empty);
  const [summary, setSummary] = useState<PoaReadResource<PlanningLineFinancialSummary>>(empty);
  const [months, setMonths] = useState(new Map<number, PoaReadResource<PlanningLineMonthMovements>>());
  const [denied, setDenied] = useState(false);
  const [loadedIdentity, setLoadedIdentity] = useState(identity);
  const initializedIdentity = useRef<string | null>(null);
  function clearMonths() { monthsRef.current.clear(); setMonths(new Map()); }
  function cancel() { generation.current++; controllers.current.forEach((c) => c.abort()); controllers.current.clear(); pending.current.clear(); }
  async function read<T>(key: string, loader: (signal: AbortSignal) => Promise<T>, publish: (data: T) => void, fail: (message: string) => void): Promise<T | null> {
    if (!mounted.current || !authenticated || authLoading || currentIdentity.current !== identity || session !== getQueryCacheAuthNamespace()) return null;
    const existing = pending.current.get(key); if (existing) return existing as Promise<T | null>;
    const gen = generation.current;
    const controller = new AbortController(); controllers.current.add(controller);
    const valid = () => mounted.current && gen === generation.current && !controller.signal.aborted && currentIdentity.current === identity && session === getQueryCacheAuthNamespace();
    const task = Promise.resolve().then(async () => {
      try { const data = await loader(controller.signal); if (!valid()) return null; publish(data); return data; }
      catch (error) {
        if (!valid()) return null;
        if (error instanceof ApiRequestError && [401, 403].includes(error.status)) { cancel(); baseRef.current = null; summaryRef.current = null; clearMonths(); setBase(empty()); setSummary(empty()); setDenied(true); }
        else if (error instanceof ApiRequestError && error.status === 412) {
          stale.current = error.body.code ?? "POA_BASE_READ_STALE"; summaryRef.current = null; clearMonths();
          setSummary({ data: null, loading: false, error: STALE_MESSAGE }); fail(STALE_MESSAGE);
        } else fail(error instanceof ApiRequestError && error.status === 503 ? "No se pudo comprobar la ejecución. Los datos de planificación siguen disponibles." : "No se pudo cargar este recurso. Reintenta la lectura.");
        return null;
      } finally { controllers.current.delete(controller); }
    }).finally(() => { if (pending.current.get(key) === task) pending.current.delete(key); });
    pending.current.set(key, task); return task;
  }
  async function loadMonth(month: number) {
    const b = baseRef.current, s = summaryRef.current;
    if (!b || !s || stale.current || month < 1 || month > 12) return;
    const finance = s.months.find((entry) => entry.month === month);
    // La ausencia confirmada pertenece al resumen vigente; no fabricamos un GET.
    if (finance?.movements_known_empty === true && finance.totals_complete && finance.unresolved_count === 0) return;
    const cached = monthsRef.current.get(month); if (cached?.data || cached?.loading) return;
    const update = (state: PoaReadResource<PlanningLineMonthMovements>) => { monthsRef.current.set(month, state); setMonths(new Map(monthsRef.current)); };
    update({ data: null, loading: true, error: null });
    await read(`month:${month}:${s.financial_ref}`, (signal) => poaDetailApi.month(b, s, month, source, signal), (data) => {
      if (!matchesBase(b, data) || data.financial_ref !== s.financial_ref || data.month !== month || !Array.isArray(data.movements)) throw new Error("Identidad de movimientos inválida");
      update({ data, loading: false, error: null });
    }, (error) => update({ data: null, loading: false, error }));
  }
  async function loadSummary(b: BasePlanningLine) {
    summaryRef.current = null; clearMonths(); setSummary({ data: null, loading: true, error: null });
    return read(`summary:${b.base_ref}`, (signal) => poaDetailApi.summary(b, source, signal), (data) => {
      if (!matchesBase(b, data) || data.id !== b.id || !/^[a-f0-9]{64}$/.test(data.financial_ref) || data.months.length !== 12 || new Set(data.months.map((m) => m.month)).size !== 12 || data.months.some((m) => m.month < 1 || m.month > 12)) throw new Error("Resumen incompatible");
      stale.current = null; summaryRef.current = data; setSummary({ data, loading: false, error: null });
      opened.current.forEach((month) => { void loadMonth(month); });
    }, (error) => setSummary({ data: null, loading: false, error }));
  }
  async function reload() {
    if (!mounted.current || currentIdentity.current !== identity || session !== getQueryCacheAuthNamespace()) return null;
    cancel(); stale.current = null; summaryRef.current = null; clearMonths(); setSummary(empty());
    setBase({ data: baseRef.current, loading: true, error: null });
    return read("base", (signal) => poaDetailApi.base(id, source, signal), (data) => {
      if (data.id !== id || data.view !== "detail" || !/^[a-f0-9]{64}$/.test(data.base_ref)) throw new Error("Base incompatible");
      baseRef.current = data; setBase({ data, loading: false, error: null }); void loadSummary(data);
    }, (error) => setBase({ data: null, loading: false, error }));
  }
  const operations = useRef({ reload, loadMonth, loadSummary }); operations.current = { reload, loadMonth, loadSummary };
  useEffect(() => {
    mounted.current = true;
    if (initializedIdentity.current === identity) {
      if (authenticated && !authLoading) void operations.current.reload();
      return;
    }
    initializedIdentity.current = identity;
    cancel(); baseRef.current = null; summaryRef.current = null; opened.current.clear(); clearMonths(); setBase(empty()); setSummary(empty()); setDenied(false); setLoadedIdentity(identity);
    if (authenticated && !authLoading) void operations.current.reload();
    // La rotación del JWT no cambia la identidad ni reinicia borradores.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, authLoading, version]);
  useEffect(() => () => { mounted.current = false; cancel(); initializedIdentity.current = null; }, []);
  const visible = loadedIdentity === identity && authenticated;
  return {
    identity, base: visible ? base : empty<BasePlanningLine>(), summary: visible ? summary : empty<PlanningLineFinancialSummary>(), months: visible ? months : new Map<number, PoaReadResource<PlanningLineMonthMovements>>(), denied: visible && denied,
    financialReady: visible && !!summary.data?.totals_complete && summary.data.months.every((m) => m.totals_complete) && !summary.loading && !summary.error && !stale.current,
    refetch: () => operations.current.reload(),
    retrySummary: () => stale.current ? operations.current.reload() : baseRef.current && operations.current.loadSummary(baseRef.current),
    toggleMonth: (month: number, open: boolean) => { if (open) { opened.current.add(month); void operations.current.loadMonth(month); } else opened.current.delete(month); },
    retryMonth: (month: number) => { if (stale.current) void operations.current.reload(); else { monthsRef.current.delete(month); void operations.current.loadMonth(month); } },
  };
}
