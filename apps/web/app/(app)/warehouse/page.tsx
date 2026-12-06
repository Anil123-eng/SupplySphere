'use client';

import { useEffect, useState } from 'react';
import { Boxes, ClipboardCheck, History, PlusCircle, Search, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, StatCard, StatusBadge, TableShell, Td, Textarea, Th } from '@/components/ui';
import { Pagination, SearchInput } from '@/components/pagination';
import { dateTime, quantity, titleCase } from '@/lib/format';
import {
  useAdjustStock,
  useBalances,
  useBatchTrace,
  useItems,
  useLedger,
  useReconcileInventory,
  useWarehouses,
} from '@/lib/queries';
import type { InventoryBalance } from '@/lib/types';

interface LedgerRow {
  id: string;
  quantityDelta: string;
  uom: string;
  balanceAfter: string;
  referenceType: string;
  referenceId: string;
  reason?: string | null;
  createdAt: string;
  item?: { sku: string; name: string };
  warehouse?: { code: string };
  batch?: { batchNumber: string };
}

export default function WarehousePage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'balances' | 'ledger'>('balances');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [adjustTarget, setAdjustTarget] = useState<InventoryBalance | null>(null);
  const [traceBatchId, setTraceBatchId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reconcileResult, setReconcileResult] = useState<Record<string, unknown> | null>(null);

  const warehouses = useWarehouses();
  const items = useItems({ pageSize: 100, active: 'true' });
  const balances = useBalances({ page, pageSize: 15, search: search || undefined, warehouseId: warehouseId || undefined });
  const ledger = useLedger({ page, pageSize: 20, warehouseId: warehouseId || undefined });
  const reconcile = useReconcileInventory();

  useEffect(() => setPage(1), [search, warehouseId, tab]);

  const warehouseList = warehouses.data?.data ?? [];
  const balanceRows = balances.data?.data ?? [];
  const ledgerRows = (ledger.data?.data ?? []) as unknown as LedgerRow[];
  const activeMeta = tab === 'balances' ? balances.data?.meta : ledger.data?.meta;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Inventory control"
        title="Warehouse"
        description="Batch-level stock balances and an append-only ledger. Every quantity movement is posted as a transaction with an audit trail."
        actions={
          can('admin.reconcile') ? (
            <Button
              variant="secondary"
              loading={reconcile.isPending}
              onClick={async () => {
                try {
                  const result = await reconcile.mutateAsync();
                  setReconcileResult(result);
                } catch (err) {
                  setNotice((err as Error).message);
                }
              }}
            >
              <ShieldCheck className="h-4 w-4" /> Reconcile ledger
            </Button>
          ) : null
        }
      />

      {notice ? <Notice>{notice}</Notice> : null}
      {reconcileResult ? (
        <Notice tone={reconcileResult.status === 'HEALTHY' ? 'success' : 'error'}>
          Ledger reconciliation: <strong>{String(reconcileResult.status)}</strong> ·{' '}
          {Array.isArray(reconcileResult.mismatches) ? reconcileResult.mismatches.length : 0} mismatch(es) ·{' '}
          {Array.isArray(reconcileResult.invalidBalances) ? reconcileResult.invalidBalances.length : 0} invalid balance(s)
        </Notice>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Balance rows" value={balances.data?.meta?.total ?? '—'} icon={<Boxes className="h-5 w-5" />} />
        <StatCard
          label="On hand (page)"
          value={quantity(balanceRows.reduce((sum, row) => sum + Number(row.onHandQuantity), 0))}
          tone="blue"
          hint="All units; mixed UoM"
        />
        <StatCard
          label="Reserved (page)"
          value={quantity(balanceRows.reduce((sum, row) => sum + Number(row.reservedQuantity), 0))}
          tone="amber"
          hint="Allocated to production"
        />
        <StatCard
          label="Warehouses"
          value={warehouseList.length}
          tone="green"
          hint="Scoped to your plant access"
        />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-steel-100 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex rounded-lg border border-steel-200 bg-steel-50 p-1">
            {[
              { key: 'balances', label: 'Stock balances', icon: Boxes },
              { key: 'ledger', label: 'Stock ledger', icon: History },
            ].map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => setTab(entry.key as 'balances' | 'ledger')}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  tab === entry.key ? 'bg-white text-ink-900 shadow-sm' : 'text-steel-500 hover:text-ink-900'
                }`}
              >
                <entry.icon className="h-3.5 w-3.5" /> {entry.label}
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {tab === 'balances' ? <SearchInput value={search} onChange={setSearch} placeholder="Search SKU or item…" /> : null}
            <Select value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)} className="sm:w-52">
              <option value="">All warehouses</option>
              {warehouseList.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.code} — {warehouse.name}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {tab === 'balances' ? (
          balances.isLoading ? (
            <LoadingBlock rows={6} />
          ) : balances.isError ? (
            <ErrorState message={(balances.error as Error).message} onRetry={() => balances.refetch()} />
          ) : balanceRows.length === 0 ? (
            <EmptyState icon={<Boxes className="h-6 w-6" />} title="No stock balances" description="Post a goods receipt or adjust stock to create batch balances." />
          ) : (
            <>
              <TableShell>
                <thead>
                  <tr>
                    <Th>Item / batch</Th>
                    <Th>Location</Th>
                    <Th className="text-right">On hand</Th>
                    <Th className="text-right">Reserved</Th>
                    <Th className="text-right">Available</Th>
                    <Th>Batch status</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {balanceRows.map((row) => (
                    <tr key={row.id} className="hover:bg-steel-50/60">
                      <Td>
                        <p className="font-mono text-xs font-semibold text-ink-900">{row.item?.sku}</p>
                        <p className="text-xs text-steel-500">{row.item?.name}</p>
                        <p className="mt-1 font-mono text-[11px] text-steel-400">Batch {row.batch?.batchNumber}</p>
                      </Td>
                      <Td>
                        <p className="text-sm">{row.warehouse?.code}</p>
                        <p className="text-xs text-steel-500">Bin {row.bin?.code}</p>
                      </Td>
                      <Td className="text-right font-semibold">{quantity(row.onHandQuantity, row.item?.baseUom)}</Td>
                      <Td className="text-right text-amber-700">{quantity(row.reservedQuantity, row.item?.baseUom)}</Td>
                      <Td className="text-right font-semibold text-emerald-700">
                        {quantity(Number(row.onHandQuantity) - Number(row.reservedQuantity), row.item?.baseUom)}
                      </Td>
                      <Td>
                        <StatusBadge value={row.batch?.status} />
                      </Td>
                      <Td>
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" onClick={() => setTraceBatchId(row.batchId)} aria-label="Trace batch">
                            <Search className="h-3.5 w-3.5" />
                          </Button>
                          {can('inventory.adjust') ? (
                            <Button variant="secondary" size="sm" onClick={() => setAdjustTarget(row)}>
                              <PlusCircle className="h-3.5 w-3.5" /> Adjust
                            </Button>
                          ) : null}
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
              {activeMeta ? <Pagination page={activeMeta.page} totalPages={activeMeta.totalPages} total={activeMeta.total} onPage={setPage} /> : null}
            </>
          )
        ) : ledger.isLoading ? (
          <LoadingBlock rows={6} />
        ) : ledger.isError ? (
          <ErrorState message={(ledger.error as Error).message} onRetry={() => ledger.refetch()} />
        ) : ledgerRows.length === 0 ? (
          <EmptyState icon={<History className="h-6 w-6" />} title="No ledger entries" description="Stock movements will appear here in chronological order." />
        ) : (
          <>
            <TableShell>
              <thead>
                <tr>
                  <Th>Timestamp</Th>
                  <Th>Item / batch</Th>
                  <Th>Movement</Th>
                  <Th className="text-right">Delta</Th>
                  <Th className="text-right">Balance after</Th>
                  <Th>Reference</Th>
                </tr>
              </thead>
              <tbody>
                {ledgerRows.map((row) => (
                  <tr key={row.id}>
                    <Td className="whitespace-nowrap text-xs text-steel-500">{dateTime(row.createdAt)}</Td>
                    <Td>
                      <p className="font-mono text-xs font-semibold text-ink-900">{row.item?.sku}</p>
                      <p className="text-[11px] text-steel-400">{row.batch?.batchNumber}</p>
                    </Td>
                    <Td>
                      <Badge tone={Number(row.quantityDelta) >= 0 ? 'green' : 'red'}>{titleCase(row.referenceType)}</Badge>
                      {row.reason ? <p className="mt-1 max-w-xs text-[11px] text-steel-500">{row.reason}</p> : null}
                    </Td>
                    <Td className={`text-right font-semibold ${Number(row.quantityDelta) >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                      {Number(row.quantityDelta) > 0 ? '+' : ''}
                      {quantity(row.quantityDelta, row.uom)}
                    </Td>
                    <Td className="text-right">{quantity(row.balanceAfter, row.uom)}</Td>
                    <Td>
                      <p className="text-xs text-steel-500">{row.warehouse?.code}</p>
                      <p className="font-mono text-[10px] text-steel-400">{row.referenceId.slice(0, 8)}…</p>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            {activeMeta ? <Pagination page={activeMeta.page} totalPages={activeMeta.totalPages} total={activeMeta.total} onPage={setPage} /> : null}
          </>
        )}
      </Card>

      <AdjustStockModal
        balance={adjustTarget}
        onClose={() => setAdjustTarget(null)}
        onSaved={(message) => {
          setAdjustTarget(null);
          setNotice(message);
          void balances.refetch();
          void ledger.refetch();
        }}
      />

      <TraceModal batchId={traceBatchId} onClose={() => setTraceBatchId(null)} />
    </div>
  );
}

function AdjustStockModal({
  balance,
  onClose,
  onSaved,
}: {
  balance: InventoryBalance | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const adjust = useAdjustStock();
  const [delta, setDelta] = useState(0);
  const [reason, setReason] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!balance) return;
    setDelta(0);
    setReason('');
    setIdempotencyKey(`adj-ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    setError(null);
  }, [balance]);

  if (!balance) return null;

  const submit = async () => {
    setError(null);
    if (delta === 0) return setError('Quantity delta cannot be zero.');
    if (reason.trim().length < 5) return setError('Provide a reason of at least 5 characters.');
    try {
      await adjust.mutateAsync({
        idempotencyKey,
        itemId: balance.itemId,
        warehouseId: balance.warehouseId,
        binId: balance.binId,
        batchId: balance.batchId,
        quantityDelta: Number(delta),
        reason,
      });
      onSaved(`Stock adjustment posted for ${balance.item?.sku} (${delta > 0 ? '+' : ''}${delta} ${balance.item?.baseUom}).`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal open onClose={onClose} title="Stock adjustment" description={`${balance.item?.sku} · ${balance.warehouse?.code} / ${balance.bin?.code} · batch ${balance.batch?.batchNumber}`}>
      <div className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-steel-100 bg-steel-50 p-3">
            <p className="text-[11px] uppercase tracking-wide text-steel-500">On hand</p>
            <p className="mt-1 text-lg font-bold">{quantity(balance.onHandQuantity, balance.item?.baseUom)}</p>
          </div>
          <div className="rounded-xl border border-steel-100 bg-steel-50 p-3">
            <p className="text-[11px] uppercase tracking-wide text-steel-500">Reserved</p>
            <p className="mt-1 text-lg font-bold text-amber-700">{quantity(balance.reservedQuantity, balance.item?.baseUom)}</p>
          </div>
        </div>
        <Field label="Quantity delta" hint="Use a negative value to reduce stock. Stock can never go negative or below reserved.">
          <Input type="number" step="0.001" value={delta} onChange={(event) => setDelta(Number(event.target.value))} />
        </Field>
        <Field label="Reason">
          <Textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Cycle count correction, damage write-off…" />
        </Field>
        <p className="font-mono text-[10px] text-steel-400">Idempotency key {idempotencyKey}</p>
        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={adjust.isPending} onClick={() => void submit()}>
            Post adjustment
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function TraceModal({ batchId, onClose }: { batchId: string | null; onClose: () => void }) {
  const trace = useBatchTrace(batchId);
  const data = trace.data?.data as
    | {
        batch?: { batchNumber: string; status: string; item?: { sku: string; name: string }; receivedAt: string };
        trace?: {
          source?: { type: string; receiptNumber?: string; purchaseOrder?: string; supplier?: string; workOrder?: string };
          componentBatches?: Array<{ item: { sku: string; name: string }; batch: { batchNumber: string }; quantity: string; uom: string }>;
          inspections?: Array<{ id: string; inspectionNumber: string; status: string; type: string }>;
          movements?: Array<{ id: string; quantityDelta: string; uom: string; referenceType: string; createdAt: string }>;
          dispatched?: Array<{ id: string; quantity: string; dispatch?: { dispatchNumber: string; status: string } }>;
        };
      }
    | undefined;

  return (
    <Modal open={Boolean(batchId)} onClose={onClose} title="Batch trace" description="Supplier lot to production consumption and dispatch." size="lg">
      {trace.isLoading ? (
        <LoadingBlock rows={5} />
      ) : trace.isError ? (
        <ErrorState message={(trace.error as Error).message} onRetry={() => trace.refetch()} />
      ) : data?.batch ? (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-ink-950">{data.batch.batchNumber}</span>
            <StatusBadge value={data.batch.status} />
            <span className="text-xs text-steel-500">{data.batch.item?.sku} · {data.batch.item?.name}</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-steel-100 bg-steel-50 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">Source</p>
              <p className="mt-1 text-sm font-semibold text-ink-900">{titleCase(data.trace?.source?.type ?? 'UNKNOWN')}</p>
              <p className="mt-0.5 text-xs text-steel-500">
                {data.trace?.source?.purchaseOrder || data.trace?.source?.workOrder || data.trace?.source?.receiptNumber || '—'}
                {data.trace?.source?.supplier ? ` · ${data.trace.source.supplier}` : ''}
              </p>
            </div>
            <div className="rounded-xl border border-steel-100 bg-steel-50 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">Inspections</p>
              <p className="mt-1 text-sm font-semibold text-ink-900">{data.trace?.inspections?.length ?? 0}</p>
              <p className="mt-0.5 text-xs text-steel-500">
                {(data.trace?.inspections ?? []).map((inspection) => inspection.status).join(', ') || 'None'}
              </p>
            </div>
          </div>

          {data.trace?.componentBatches && data.trace.componentBatches.length > 0 ? (
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-steel-600">Consumed components</p>
              <div className="space-y-1">
                {data.trace.componentBatches.map((entry, index) => (
                  <div key={index} className="flex items-center justify-between rounded-lg border border-steel-100 px-3 py-2 text-xs">
                    <span className="font-mono font-semibold text-ink-900">{entry.batch.batchNumber}</span>
                    <span className="text-steel-500">{entry.item.sku}</span>
                    <span>{quantity(entry.quantity, entry.uom)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-steel-600">Ledger movements</p>
            {data.trace?.movements?.length ? (
              <TableShell>
                <thead>
                  <tr>
                    <Th>When</Th>
                    <Th>Type</Th>
                    <Th className="text-right">Quantity</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.trace.movements.map((movement) => (
                    <tr key={movement.id}>
                      <Td className="text-xs text-steel-500">{dateTime(movement.createdAt)}</Td>
                      <Td>{titleCase(movement.referenceType)}</Td>
                      <Td className="text-right">{quantity(movement.quantityDelta, movement.uom)}</Td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
            ) : (
              <p className="rounded-lg border border-dashed border-steel-200 p-4 text-center text-xs text-steel-500">No movements yet.</p>
            )}
          </div>

          {data.trace?.dispatched && data.trace.dispatched.length > 0 ? (
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-steel-600">Dispatch history</p>
              <div className="space-y-1">
                {data.trace.dispatched.map((line) => (
                  <div key={line.id} className="flex items-center justify-between rounded-lg border border-steel-100 px-3 py-2 text-xs">
                    <span className="font-mono font-semibold text-ink-900">{line.dispatch?.dispatchNumber}</span>
                    <StatusBadge value={line.dispatch?.status} />
                    <span>{line.quantity}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <EmptyState icon={<ClipboardCheck className="h-6 w-6" />} title="Batch not found" description="The batch may be outside your supplier scope or no longer exists." />
      )}
    </Modal>
  );
}
