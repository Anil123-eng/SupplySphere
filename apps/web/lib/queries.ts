'use client';

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationOptions,
} from '@tanstack/react-query';
import { apiData, apiEnvelope, downloadCsv, uploadCsv } from './api';
import type {
  ApiEnvelope,
  Bom,
  Dispatch,
  ExecutiveDashboard,
  GoodsReceipt,
  IntegrationJob,
  InventoryBalance,
  Item,
  LowStockItem,
  PurchaseOrder,
  QualityInspection,
  Supplier,
  Warehouse,
  WorkOrder,
} from './types';

export type ListQuery = Record<string, string | number | boolean | undefined | null>;

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface Paginated<T> {
  data: T[];
  meta?: PageMeta;
}

function useList<T>(key: unknown[], path: string, query?: ListQuery) {
  return useQuery<ApiEnvelope<T[]>>({
    queryKey: [...key, query ?? {}],
    queryFn: () => apiEnvelope<T[]>(path, { query }),
    placeholderData: (previous) => previous,
  });
}

function useOne<T>(key: unknown[], path: string, enabled = true) {
  return useQuery<ApiEnvelope<T>>({
    queryKey: key,
    queryFn: () => apiEnvelope<T>(path),
    enabled,
  });
}

function useInvalidate(patterns: string[][]) {
  const queryClient = useQueryClient();
  return async () => {
    await Promise.all(
      patterns.map((pattern) => queryClient.invalidateQueries({ queryKey: pattern })),
    );
  };
}

export function useExecutive() {
  return useOne<ExecutiveDashboard>(['reports', 'executive'], '/reports/executive');
}

export function useLowStock() {
  return useOne<LowStockItem[]>(['reports', 'low-stock'], '/reports/low-stock');
}

export function usePurchaseOrders(query: ListQuery) {
  return useList<PurchaseOrder>(['purchase-orders'], '/purchase-orders', query);
}

export function usePurchaseOrder(id: string | null) {
  return useOne<PurchaseOrder>(['purchase-order', id], `/purchase-orders/${id}`, Boolean(id));
}

export function useReceipts(query: ListQuery) {
  return useList<GoodsReceipt>(['receipts'], '/goods-receipts', query);
}

export function useSuppliers(query: ListQuery) {
  return useList<Supplier>(['suppliers'], '/suppliers', query);
}

export function useSupplier(id: string | null) {
  return useOne<Supplier>(['supplier', id], `/suppliers/${id}`, Boolean(id));
}

export function useItems(query: ListQuery) {
  return useList<Item>(['items'], '/items', query);
}

export function useWarehouses() {
  return useOne<Warehouse[]>(['warehouses'], '/warehouses');
}

export function useBalances(query: ListQuery) {
  return useList<InventoryBalance>(['balances'], '/inventory/balances', query);
}

export function useLedger(query: ListQuery) {
  return useList<Record<string, unknown>>(['ledger'], '/inventory/ledger', query);
}

export function useWorkOrders(query: ListQuery) {
  return useList<WorkOrder>(['work-orders'], '/work-orders', query);
}

export function useWorkOrder(id: string | null) {
  return useOne<WorkOrder>(['work-order', id], `/work-orders/${id}`, Boolean(id));
}

export function useBoms(query: ListQuery) {
  return useList<Bom>(['boms'], '/boms', query);
}

export function useInspections(query: ListQuery) {
  return useList<QualityInspection>(['inspections'], '/quality', query);
}

export function useDispatches(query: ListQuery) {
  return useList<Dispatch>(['dispatches'], '/dispatch', query);
}

export function useAuditLogs(query: ListQuery) {
  return useList<Record<string, unknown>>(['audit'], '/admin/audit', query);
}

export function useUsers(query: ListQuery) {
  return useList<Record<string, unknown>>(['users'], '/admin/users', query);
}

export function useApprovalLimits() {
  return useOne<Record<string, unknown>[]>(['approval-limits'], '/admin/approval-limits');
}

export function useWebhookEvents(query: ListQuery) {
  return useList<Record<string, unknown>>(['webhooks'], '/admin/webhooks', query);
}

export function useIntegrationJobs(query: ListQuery) {
  return useList<IntegrationJob>(['jobs'], '/integrations/jobs', query);
}

export function useBatchTrace(batchId: string | null) {
  return useOne<Record<string, unknown>>(['trace', batchId], `/inventory/batches/${batchId}/trace`, Boolean(batchId));
}

export function useScanBarcode() {
  return useMutation<ApiEnvelope<Record<string, unknown>>, Error, string>({
    mutationFn: (code) =>
      apiEnvelope<Record<string, unknown>>('/integrations/scan', {
        method: 'POST',
        body: { code },
      }),
  });
}

function useActionMutation<TInput, TResult>(
  mutationFn: (input: TInput) => Promise<TResult>,
  patterns: string[][],
  options?: Omit<UseMutationOptions<TResult, Error, TInput>, 'mutationFn'>,
) {
  const invalidate = useInvalidate(patterns);
  return useMutation<TResult, Error, TInput>({
    mutationFn: async (input) => {
      const result = await mutationFn(input);
      await invalidate();
      return result;
    },
    ...options,
  });
}

function post<T>(path: string, body?: unknown) {
  return apiData<T>(path, { method: 'POST', body });
}

export function useCreatePurchaseOrder() {
  return useActionMutation<Record<string, unknown>, PurchaseOrder>(
    (input) => post<PurchaseOrder>('/purchase-orders', input),
    [['purchase-orders'], ['reports', 'executive']],
  );
}

export function usePurchaseOrderAction(action: 'submit' | 'approve' | 'cancel') {
  return useActionMutation<{ id: string }, PurchaseOrder>(
    ({ id }) => post<PurchaseOrder>(`/purchase-orders/${id}/${action}`),
    [['purchase-orders'], ['purchase-order'], ['reports', 'executive']],
  );
}

export function useRejectPurchaseOrder() {
  return useActionMutation<{ id: string; reason: string }, PurchaseOrder>(
    ({ id, reason }) => post<PurchaseOrder>(`/purchase-orders/${id}/reject`, { reason }),
    [['purchase-orders'], ['purchase-order'], ['reports', 'executive']],
  );
}

export function usePostReceipt() {
  return useActionMutation<Record<string, unknown>, GoodsReceipt>(
    (input) => post<GoodsReceipt>('/goods-receipts', input),
    [['receipts'], ['purchase-orders'], ['purchase-order'], ['balances'], ['ledger'], ['reports'], ['inspections']],
  );
}

export function useCreateSupplier() {
  return useActionMutation<Record<string, unknown>, Supplier>(
    (input) => post<Supplier>('/suppliers', input),
    [['suppliers'], ['reports', 'executive']],
  );
}

export function useCreateItem() {
  return useActionMutation<Record<string, unknown>, Item>(
    (input) => post<Item>('/items', input),
    [['items'], ['reports', 'low-stock']],
  );
}

export function useReconcileInventory() {
  return useMutation<Record<string, unknown>, Error, void>({
    mutationFn: () => apiData<Record<string, unknown>>('/inventory/reconcile'),
  });
}

export function useAdjustStock() {
  return useActionMutation<Record<string, unknown>, Record<string, unknown>>(
    (input) => post('/inventory/adjustments', input),
    [['balances'], ['ledger'], ['reports']],
  );
}

export function useCreateWorkOrder() {
  return useActionMutation<Record<string, unknown>, WorkOrder>(
    (input) => post<WorkOrder>('/work-orders', input),
    [['work-orders'], ['reports', 'executive']],
  );
}

export function useWorkOrderAction(action: 'release' | 'consume' | 'cancel') {
  return useActionMutation<{ id: string }, Record<string, unknown>>(
    ({ id }) => post(`/work-orders/${id}/${action}`),
    [['work-orders'], ['work-order'], ['balances'], ['ledger'], ['reports']],
  );
}

export function useCompleteWorkOrder() {
  return useActionMutation<
    { id: string; quantityProduced: number; quantityRejected: number; notes?: string },
    Record<string, unknown>
  >(
    ({ id, ...body }) => post(`/work-orders/${id}/complete`, body),
    [['work-orders'], ['work-order'], ['balances'], ['ledger'], ['reports'], ['inspections']],
  );
}

export function useRecordDowntime() {
  return useActionMutation<Record<string, unknown>, Record<string, unknown>>(
    (input) => post('/work-orders/downtime', input),
    [['work-orders']],
  );
}

export function useCreateBom() {
  return useActionMutation<Record<string, unknown>, Bom>(
    (input) => post<Bom>('/boms', input),
    [['boms']],
  );
}

export function useApproveBom() {
  return useActionMutation<{ id: string }, Bom>(
    ({ id }) => post<Bom>(`/boms/${id}/approve`),
    [['boms']],
  );
}

export function useCreateInspection() {
  return useActionMutation<Record<string, unknown>, QualityInspection>(
    (input) => post<QualityInspection>('/quality', input),
    [['inspections'], ['reports']],
  );
}

export function useCompleteInspection() {
  return useActionMutation<{ id: string } & Record<string, unknown>, Record<string, unknown>>(
    ({ id, ...body }) => post(`/quality/${id}/complete`, body),
    [['inspections'], ['work-orders'], ['work-order'], ['balances'], ['reports']],
  );
}

export function useCreateDispatch() {
  return useActionMutation<Record<string, unknown>, Dispatch>(
    (input) => post<Dispatch>('/dispatch', input),
    [['dispatches'], ['balances'], ['ledger'], ['reports']],
  );
}

export function useDispatchAction(action: 'ready') {
  return useActionMutation<{ id: string }, Dispatch>(
    ({ id }) => post<Dispatch>(`/dispatch/${id}/${action}`),
    [['dispatches'], ['reports']],
  );
}

export function useShipDispatch() {
  return useActionMutation<{ id: string; carrier: string; trackingNumber?: string }, Dispatch>(
    ({ id, ...body }) => post<Dispatch>(`/dispatch/${id}/ship`, body),
    [['dispatches'], ['balances'], ['ledger'], ['reports'], ['work-orders']],
  );
}

export function useAnalyticsReport(
  report: 'supplier-performance' | 'inventory-aging' | 'production-yield' | 'order-fulfillment' | 'downtime',
  days: number,
) {
  return useOne<Record<string, unknown>>(['analytics', report, days], `/reports/${report}?days=${days}`);
}

export function usePlanningSnapshot(horizonDays: number, enabled = true) {
  return useQuery<ApiEnvelope<Record<string, unknown>>>({
    queryKey: ['planning-snapshot', horizonDays],
    queryFn: () => apiEnvelope<Record<string, unknown>>('/planning/snapshot', { query: { horizonDays } }),
    enabled,
  });
}

export function useRunPlanningSnapshot() {
  return useMutation<ApiEnvelope<Record<string, unknown>>, Error, { horizonDays: number }>({
    mutationFn: ({ horizonDays }) =>
      apiEnvelope<Record<string, unknown>>('/planning/snapshot', {
        method: 'GET',
        query: { horizonDays },
      }),
  });
}

export function useSyncSupplier() {
  return useActionMutation<{ supplierId: string; idempotencyKey: string }, IntegrationJob>(
    ({ supplierId, idempotencyKey }) =>
      post<IntegrationJob>(`/integrations/suppliers/${supplierId}/sync`, { idempotencyKey }),
    [['suppliers'], ['jobs']],
  );
}

export function useRetryJob() {
  return useActionMutation<{ id: string }, IntegrationJob>(
    ({ id }) => post<IntegrationJob>(`/integrations/jobs/${id}/retry`),
    [['jobs']],
  );
}

export function useImportItems() {
  return useActionMutation<{ csv: string }, Record<string, unknown>>(
    ({ csv }) => uploadCsv('/integrations/import/items', csv) as Promise<Record<string, unknown>>,
    [['items']],
  );
}

export function useCreateUser() {
  return useActionMutation<Record<string, unknown>, Record<string, unknown>>(
    (input) => post('/admin/users', input),
    [['users']],
  );
}

export function useUpdateUser() {
  return useActionMutation<{ id: string; isActive?: boolean; name?: string }, Record<string, unknown>>(
    ({ id, ...body }) => apiData(`/admin/users/${id}`, { method: 'PATCH', body }),
    [['users']],
  );
}

export function useUpsertApprovalLimit() {
  return useActionMutation<Record<string, unknown>, Record<string, unknown>>(
    (input) => apiData('/admin/approval-limits', { method: 'PUT', body: input }),
    [['approval-limits']],
  );
}

export function useExportCsv() {
  return useMutation<void, Error, { type: 'items' | 'suppliers' | 'inventory' | 'purchase-orders' }>({
    mutationFn: ({ type }) => downloadCsv(`/integrations/export/${type}`, `supplysphere-${type}.csv`),
  });
}

export function useAssignInspection() {
  return useActionMutation<Record<string, unknown>, QualityInspection>(
    (input) => post<QualityInspection>('/quality', input),
    [['inspections']],
  );
}

export { useQueryClient };
