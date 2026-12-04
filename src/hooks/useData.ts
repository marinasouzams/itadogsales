/**
 * Hooks de dados — wrappam services/db.ts com loading/error/refetch
 */
import { useState, useEffect, useCallback } from 'react'
import * as db from '@/services/db'
import type {
  Client, Order, Visit, Prospect, ProspectFollowup, Commission,
  AuditLog, Interaction, Product, User, CompanySettings,
  ProductCategory, ProductSubcategory,
  ProductAttribute, ProductAttributeValue, ProductAttributeAssignment,
  RouteSession, CreditScore, FinancialReceivable, AppNotification,
  Task, TaskComment, TaskStatus, Region,
  WholesaleOrder, WholesaleOrderItem, OnlineOrder, OnlineOrderItem,
} from '@/types'

// ── genérico ─────────────────────────────────────────────────
function useAsync<T>(
  fn: () => Promise<T>,
  deps: unknown[] = []
): { data: T | undefined; loading: boolean; error: string | null; refetch: () => void } {
  const [data, setData] = useState<T | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  const refetch = useCallback(() => setTick(t => t + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fn()
      .then(res => { if (!cancelled) { setData(res); setLoading(false) } })
      .catch(err => { if (!cancelled) { setError(err?.message ?? 'Erro'); setLoading(false) } })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])

  return { data, loading, error, refetch }
}

// ── USERS ────────────────────────────────────────────────────
export function useUsers() {
  return useAsync<User[]>(() => db.getUsers())
}
export function useUser(id: string | undefined) {
  return useAsync<User | null>(() => id ? db.getUserById(id) : Promise.resolve(null), [id])
}

// ── CLIENTS ──────────────────────────────────────────────────
export function useClients(repId?: string) {
  return useAsync<Client[]>(() => db.getClients(repId), [repId])
}
export function useClient(id: string | undefined) {
  return useAsync<Client | null>(() => id ? db.getClientById(id) : Promise.resolve(null), [id])
}

// ── PRODUCTS ─────────────────────────────────────────────────
export function useProducts() {
  return useAsync<Product[]>(() => db.getProducts())
}

// ── ORDERS ───────────────────────────────────────────────────
export function useOrders(repId?: string) {
  return useAsync<Order[]>(() => db.getOrders(repId), [repId])
}
export function useOrder(id: string | undefined) {
  return useAsync<Order | null>(() => id ? db.getOrderById(id) : Promise.resolve(null), [id])
}
export function useDeletedOrders() {
  return useAsync<Order[]>(() => db.getDeletedOrders())
}

// ── VISITS ───────────────────────────────────────────────────
export function useVisits(repId?: string) {
  return useAsync<Visit[]>(() => db.getVisits(repId), [repId])
}

export function useVisitsForProspect(prospectId: string | undefined) {
  return useAsync<Visit[]>(() => prospectId ? db.getVisitsForProspect(prospectId) : Promise.resolve([]), [prospectId])
}

// ── PROSPECTS ────────────────────────────────────────────────
export function useProspects() {
  return useAsync<Prospect[]>(() => db.getProspects())
}
export function useProspect(id: string | undefined) {
  return useAsync<Prospect | null>(() => id ? db.getProspectById(id) : Promise.resolve(null), [id])
}

export function useProspectFollowups(prospectId: string | undefined) {
  return useAsync<ProspectFollowup[]>(() => prospectId ? db.getProspectFollowups(prospectId) : Promise.resolve([]), [prospectId])
}

export function useRegions() {
  return useAsync<Region[]>(() => db.getRegions())
}

export function useAuditLogsForEntity(entity: string, entityId: string | undefined) {
  return useAsync<AuditLog[]>(() => entityId ? db.getAuditLogsForEntity(entity, entityId) : Promise.resolve([]), [entity, entityId])
}

// ── COMMISSIONS ──────────────────────────────────────────────
export function useCommissions(repId?: string) {
  return useAsync<Commission[]>(() => db.getCommissions(repId), [repId])
}

// ── INTERACTIONS ─────────────────────────────────────────────
export function useInteractions(clientId?: string, repId?: string) {
  return useAsync<Interaction[]>(
    () => db.getInteractions(clientId, repId),
    [clientId, repId]
  )
}

// ── AUDIT LOGS ───────────────────────────────────────────────
export function useAuditLogs() {
  return useAsync<AuditLog[]>(() => db.getAuditLogs())
}

// ── DASHBOARD ────────────────────────────────────────────────
export function useDashboardKPIs(from?: string, to?: string) {
  return useAsync(() => db.getDashboardKPIs(from, to), [from, to])
}
export function useMonthlyRevenue() {
  return useAsync(() => db.getMonthlyRevenue())
}
export function useRepRanking(from?: string, to?: string) {
  return useAsync(() => db.getRepRanking(from, to), [from, to])
}
export function useVisitsByDay() {
  return useAsync(() => db.getVisitsByDay())
}
export function useCompanySettings() {
  return useAsync<CompanySettings>(() => db.getCompanySettings())
}
export function useAllProducts() {
  return useAsync<Product[]>(() => db.getAllProducts())
}
export function useProductCategories() {
  return useAsync<ProductCategory[]>(() => db.getProductCategories())
}
export function useProductSubcategories(categoryId?: string) {
  return useAsync<ProductSubcategory[]>(() => db.getProductSubcategories(categoryId), [categoryId])
}
export function useProductAttributes() {
  return useAsync<ProductAttribute[]>(() => db.getProductAttributes())
}
export function useProductAttributeValues(attributeId?: string) {
  return useAsync<ProductAttributeValue[]>(() => db.getProductAttributeValues(attributeId), [attributeId])
}
export function useProductAttributeAssignments(productId: string | undefined) {
  return useAsync<ProductAttributeAssignment[]>(
    () => productId ? db.getProductAttributeAssignments(productId) : Promise.resolve([]),
    [productId]
  )
}

// ── ROUTE SESSIONS ───────────────────────────────────────────
export function useActiveRouteSession(repId: string | undefined) {
  return useAsync<RouteSession | null>(
    () => repId ? db.getActiveRouteSession(repId) : Promise.resolve(null),
    [repId]
  )
}

export function useRouteSessions(repId: string | undefined) {
  return useAsync<RouteSession[]>(
    () => repId ? db.getRouteSessions(repId) : Promise.resolve([]),
    [repId]
  )
}

// ── BIRTHDAYS ────────────────────────────────────────────────
export function useUpcomingBirthdays(days: number) {
  return useAsync(() => db.getUpcomingBirthdays(days), [days])
}

// ── CREDIT SCORE ─────────────────────────────────────────────
export function useClientCreditScore(clientId: string | undefined) {
  return useAsync<CreditScore | null>(
    () => clientId ? db.getClientCreditScore(clientId) : Promise.resolve(null),
    [clientId]
  )
}

// ── RECEIVABLES ──────────────────────────────────────────────
export function useReceivables(filters?: Parameters<typeof db.getReceivables>[0]) {
  return useAsync<FinancialReceivable[]>(
    () => db.getReceivables(filters),
    [filters?.clientId, filters?.repId, filters?.status, filters?.from, filters?.to]
  )
}

export function useClientReceivables(clientId: string | undefined) {
  return useAsync<FinancialReceivable[]>(
    () => clientId ? db.getClientReceivables(clientId) : Promise.resolve([]),
    [clientId]
  )
}

// ── NOTIFICATIONS ────────────────────────────────────────────
export function useNotifications() {
  return useAsync<AppNotification[]>(() => db.getNotifications())
}

// ── TASKS ─────────────────────────────────────────────────────
export function useTasks(filters?: { assignedTo?: string; clientId?: string; orderId?: string; status?: TaskStatus }) {
  return useAsync<Task[]>(
    () => db.getTasks(filters),
    [filters?.assignedTo, filters?.clientId, filters?.orderId, filters?.status]
  )
}

export function useTask(id: string | undefined) {
  return useAsync<Task | null>(() => id ? db.getTaskById(id) : Promise.resolve(null), [id])
}

export function useTaskComments(taskId: string | undefined) {
  return useAsync<TaskComment[]>(() => taskId ? db.getTaskComments(taskId) : Promise.resolve([]), [taskId])
}

// ── ATACADO ──────────────────────────────────────────────────
export function useWholesaleOrders() {
  return useAsync<WholesaleOrder[]>(() => db.getWholesaleOrders())
}
export function useWholesaleItems(orderBlingId?: number) {
  return useAsync<WholesaleOrderItem[]>(() => db.getWholesaleOrderItems(orderBlingId), [orderBlingId])
}

export function useOnlineOrders() {
  return useAsync<OnlineOrder[]>(() => db.getOnlineOrders())
}
export function useOnlineItems(orderBlingId?: number) {
  return useAsync<OnlineOrderItem[]>(() => db.getOnlineOrderItems(orderBlingId), [orderBlingId])
}
