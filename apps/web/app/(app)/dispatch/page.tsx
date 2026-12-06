'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { Plus, Truck, Trash2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, StatCard, StatusBadge, TableShell, Td, Th } from '@/components/ui';
import { Pagination, SearchInput } from '@/components/pagination';
import { dateTime, quantity, titleCase } from '@/lib/format';
import {
  useBalances,
  useCreateDispatch,
  useDispatches,
  useDispatchAction,
  useShipDispatch,
  useWarehouses,
  useWorkOrders,
} from '@/lib/queries';

interface LineForm {
  itemId: string;
  batchId: string;
  quantity: number;
  uom: string;
}

interface DispatchForm {
  plantId: string;
  warehouseId: string;
  workOrderId: string;
  carrier: string;
  lines: LineForm[];
}

export default function DispatchPage() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [shipId, setShipId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const dispatches = useDispatches({ page, pageSize: 15, search: search || undefined, status: status || undefined });
  const ready = useWorkOrders({ page: 1, pageSize: 50, status: 'DISPATCH_READY' });
  const warehouses = useWarehouses();

  useEffect(() => setPage(1), [search, status]);

  const rows = dispatches.data?.data ?? [];
  const meta = dispatches.data?.meta;
  const readyOrders = ready.data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Outbound"
        title="Dispatch"
        description="Pick finished-goods batches, mark dispatches ready, and ship with an idempotent stock movement. Shipping consumes stock from the ledger and completes the work order."
        actions={
          can('dispatch.write') ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New dispatch
            </Button>
          ) : null
        }
      />

      {notice ? <Notice tone="success">{notice}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Dispatches" value={meta?.total ?? '—'} icon={<Truck className="h-5 w-5" />} />
        <StatCard label="Draft" value={rows.filter((row) => row.status === 'DRAFT').length} tone="amber" />
        <StatCard label="Ready" value={rows.filter((row) => row.status === 'READY').length} tone="blue" />
        <StatCard label="Shipped" value={rows.filter((row) => row.status === 'DISPATCHED').length} tone="green" />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-steel-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput value={search} onChange={setSearch} placeholder="Search dispatch or tracking…" />
          <Select value={status} onChange={(event) => setStatus(event.target.value)} className="sm:w-44">
            <option value="">All statuses</option>
            {['DRAFT', 'PICKED', 'READY', 'DISPATCHED', 'CANCELLED'].map((value) => (
              <option key={value} value={value}>
                {titleCase(value)}
              </option>
            ))}
          </Select>
        </div>

        {dispatches.isLoading ? (
          <LoadingBlock rows={6} />
        ) : dispatches.isError ? (
          <ErrorState message={(dispatches.error as Error).message} onRetry={() => dispatches.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<Truck className="h-6 w-6" />} title="No dispatches" description="Create a dispatch once a work order reaches dispatch-ready and passes final quality." />
        ) : (
          <>
            <TableShell>
              <thead>
                <tr>
                  <Th>Dispatch</Th>
                  <Th>Work order</Th>
                  <Th>Status</Th>
                  <Th>Lines</Th>
                  <Th>Carrier</Th>
                  <Th>Shipped</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {rows.map((dispatch) => (
                  <tr key={dispatch.id} className="hover:bg-steel-50/60">
                    <Td>
                      <p className="font-mono text-xs font-semibold text-ink-900">{dispatch.dispatchNumber}</p>
                      <p className="text-[11px] text-steel-500">{dispatch.warehouse?.code}</p>
                    </Td>
                    <Td className="font-mono text-xs">{dispatch.workOrder?.number ?? '—'}</Td>
                    <Td>
                      <StatusBadge value={dispatch.status} />
                    </Td>
                    <Td>
                      <span className="text-xs text-steel-600">
                        {(dispatch.lines ?? []).map((line) => `${line.batch?.batchNumber} × ${line.quantity}`).join(', ')}
                      </span>
                    </Td>
                    <Td className="text-xs">{dispatch.carrier ?? '—'}</Td>
                    <Td className="text-xs text-steel-500">{dateTime(dispatch.dispatchedAt)}</Td>
                    <Td className="text-right">
                      {can('dispatch.write') && dispatch.status === 'DRAFT' ? (
                        <ReadyButton id={dispatch.id} number={dispatch.dispatchNumber} onReady={(message) => { setNotice(message); void dispatches.refetch(); }} />
                      ) : null}
                      {can('dispatch.ship') && dispatch.status === 'READY' ? (
                        <Button size="sm" onClick={() => setShipId(dispatch.id)}>
                          Ship
                        </Button>
                      ) : null}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /> : null}
          </>
        )}
      </Card>

      <CreateDispatchModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        warehouses={warehouses.data?.data ?? []}
        workOrders={readyOrders}
        defaultPlantId={warehouses.data?.data?.[0]?.plantId ?? ''}
        onCreated={(number) => {
          setCreateOpen(false);
          setNotice(`Dispatch ${number} created as draft.`);
          void dispatches.refetch();
        }}
      />

      <ShipModal
        id={shipId}
        dispatch={rows.find((row) => row.id === shipId) ?? null}
        onClose={() => setShipId(null)}
        onShipped={(message) => {
          setShipId(null);
          setNotice(message);
          void dispatches.refetch();
        }}
      />
    </div>
  );
}

function ReadyButton({ id, number, onReady }: { id: string; number: string; onReady: (message: string) => void }) {
  const ready = useDispatchAction('ready');
  return (
    <Button
      variant="secondary"
      size="sm"
      loading={ready.isPending}
      onClick={async () => {
        await ready.mutateAsync({ id });
        onReady(`Dispatch ${number} is ready to ship.`);
      }}
    >
      Mark ready
    </Button>
  );
}

function CreateDispatchModal({
  open,
  onClose,
  warehouses,
  workOrders,
  defaultPlantId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  warehouses: Array<{ id: string; code: string; name: string; plantId: string }>;
  workOrders: Array<{ id: string; number: string; warehouseId: string }>;
  defaultPlantId: string;
  onCreated: (number: string) => void;
}) {
  const create = useCreateDispatch();
  const balances = useBalances({ page: 1, pageSize: 100 });
  const [error, setError] = useState<string | null>(null);
  const { register, control, handleSubmit, watch, setValue, reset, formState } = useForm<DispatchForm>({
    defaultValues: {
      plantId: defaultPlantId,
      warehouseId: '',
      workOrderId: '',
      carrier: '',
      lines: [{ itemId: '', batchId: '', quantity: 1, uom: '' }],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const warehouseId = watch('warehouseId');
  const workOrderId = watch('workOrderId');

  const batchOptions = useMemo(() => {
    const map = new Map<string, { id: string; label: string; itemId: string; uom: string; available: number }>();
    for (const balance of balances.data?.data ?? []) {
      if (!balance.batch || !balance.item) continue;
      if (warehouseId && balance.warehouseId !== warehouseId) continue;
      const available = Number(balance.onHandQuantity) - Number(balance.reservedQuantity);
      const key = balance.batchId;
      const existing = map.get(key);
      if (existing) {
        existing.available += available;
      } else {
        map.set(key, {
          id: balance.batchId,
          label: `${balance.batch.batchNumber} · ${balance.item.sku} · ${balance.batch.status}`,
          itemId: balance.itemId,
          uom: balance.item.baseUom,
          available,
        });
      }
    }
    return [...map.values()].filter((batch) => batch.available > 0);
  }, [balances.data, warehouseId]);

  useEffect(() => {
    if (!open) return;
    reset({
      plantId: defaultPlantId,
      warehouseId: '',
      workOrderId: '',
      carrier: '',
      lines: [{ itemId: '', batchId: '', quantity: 1, uom: '' }],
    });
    setError(null);
  }, [open, reset, defaultPlantId]);

  const submit = handleSubmit(async (values) => {
    setError(null);
    try {
      const dispatch = await create.mutateAsync({
        plantId: values.plantId,
        warehouseId: values.warehouseId,
        workOrderId: values.workOrderId || undefined,
        carrier: values.carrier || undefined,
        idempotencyKey: `dsp-ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        lines: values.lines.map((line) => ({
          itemId: line.itemId,
          batchId: line.batchId,
          quantity: Number(line.quantity),
          uom: line.uom,
        })),
      });
      onCreated(dispatch.dispatchNumber);
    } catch (err) {
      setError((err as Error).message);
    }
  });

  return (
    <Modal open={open} onClose={onClose} title="New dispatch" description="Only batches with available stock in the selected warehouse can be picked." size="lg">
      <form onSubmit={submit} className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Plant">
            <Select {...register('plantId', { required: true })}>
              <option value="">Select plant</option>
              {[...new Set(warehouses.map((warehouse) => warehouse.plantId))].map((plant) => (
                <option key={plant} value={plant}>
                  {plant}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Warehouse">
            <Select {...register('warehouseId', { required: true })}>
              <option value="">Select warehouse</option>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.code} — {warehouse.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Work order (optional)">
            <Select {...register('workOrderId')}>
              <option value="">Standalone dispatch</option>
              {workOrders.map((order) => (
                <option key={order.id} value={order.id}>
                  {order.number}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Carrier">
            <Input placeholder="Carrier / freight partner" {...register('carrier')} />
          </Field>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-wide text-steel-600">Pick lines</p>
            <Button type="button" variant="secondary" size="sm" onClick={() => append({ itemId: '', batchId: '', quantity: 1, uom: '' })}>
              <Plus className="h-3.5 w-3.5" /> Add line
            </Button>
          </div>
          {fields.map((field, index) => {
            const chosen = batchOptions.find((batch) => batch.id === lines?.[index]?.batchId);
            return (
              <div key={field.id} className="grid gap-3 rounded-xl border border-steel-200 bg-steel-50/60 p-3 sm:grid-cols-[1.8fr_0.7fr_0.7fr_auto]">
                <Field label="Batch">
                  <Select
                    {...register(`lines.${index}.batchId`, {
                      required: true,
                      onChange: (event) => {
                        const batch = batchOptions.find((candidate) => candidate.id === event.target.value);
                        if (batch) {
                          setValue(`lines.${index}.itemId`, batch.itemId);
                          setValue(`lines.${index}.uom`, batch.uom);
                          setValue(`lines.${index}.quantity`, Math.min(1, batch.available));
                        }
                      },
                    })}
                  >
                    <option value="">Select batch</option>
                    {batchOptions.map((batch) => (
                      <option key={batch.id} value={batch.id}>
                        {batch.label} · available {batch.available} {batch.uom}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Quantity">
                  <Input type="number" min="0.001" step="0.001" {...register(`lines.${index}.quantity`, { valueAsNumber: true, required: true })} />
                </Field>
                <Field label="UoM">
                  <Input {...register(`lines.${index}.uom`)} readOnly className="bg-steel-100" />
                </Field>
                <div className="flex items-end pb-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => remove(index)} disabled={fields.length === 1}>
                    <Trash2 className="h-4 w-4 text-red-600" />
                  </Button>
                </div>
                {chosen ? <p className="text-[11px] text-steel-500 sm:col-span-4">Available {chosen.available} {chosen.uom}</p> : null}
              </div>
            );
          })}
        </div>

        {workOrderId ? <p className="text-xs text-steel-500">Only dispatch-ready work orders are listed; the warehouse must match the work order.</p> : null}

        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={formState.isSubmitting || create.isPending}>
            Create dispatch
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ShipModal({
  id,
  dispatch,
  onClose,
  onShipped,
}: {
  id: string | null;
  dispatch: { dispatchNumber: string; carrier?: string | null } | null;
  onClose: () => void;
  onShipped: (message: string) => void;
}) {
  const ship = useShipDispatch();
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    setCarrier(dispatch?.carrier ?? '');
    setTrackingNumber('');
    setError(null);
  }, [id, dispatch]);

  if (!id) return null;

  return (
    <Modal open onClose={onClose} title={`Ship ${dispatch?.dispatchNumber ?? 'dispatch'}`} description="Shipping posts a negative stock movement for each line and completes the source work order.">
      <div className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <Field label="Carrier">
          <Input value={carrier} onChange={(event) => setCarrier(event.target.value)} placeholder="Carrier / freight partner" />
        </Field>
        <Field label="Tracking number">
          <Input value={trackingNumber} onChange={(event) => setTrackingNumber(event.target.value)} placeholder="Optional tracking reference" />
        </Field>
        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={ship.isPending}
            disabled={!carrier.trim()}
            onClick={async () => {
              setError(null);
              try {
                const result = await ship.mutateAsync({ id, carrier, trackingNumber: trackingNumber || undefined });
                onShipped(`Dispatch ${result.dispatchNumber} shipped. Stock ledger updated and work order completed.`);
              } catch (err) {
                setError((err as Error).message);
              }
            }}
          >
            Ship dispatch
          </Button>
        </div>
      </div>
    </Modal>
  );
}
