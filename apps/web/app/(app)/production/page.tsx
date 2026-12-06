'use client';

import { useEffect, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { Factory, FlaskConical, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, StatCard, StatusBadge, TableShell, Td, Textarea, Th } from '@/components/ui';
import { Pagination, SearchInput } from '@/components/pagination';
import { date, dateTime, quantity, titleCase } from '@/lib/format';
import {
  useApproveBom,
  useBoms,
  useCompleteWorkOrder,
  useCreateBom,
  useCreateWorkOrder,
  useItems,
  useWorkOrder,
  useWorkOrders,
  useWorkOrderAction,
  useWarehouses,
} from '@/lib/queries';

interface BomLineForm {
  componentItemId: string;
  quantity: number;
  uom: string;
  scrapPercent: number;
}

interface BomForm {
  itemId: string;
  outputQty: number;
  outputUom: string;
  lines: BomLineForm[];
}

export default function ProductionPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<'orders' | 'boms'>('orders');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [bomOpen, setBomOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const orders = useWorkOrders({ page, pageSize: 15, search: search || undefined, status: status || undefined });
  const boms = useBoms({ page: 1, pageSize: 100 });
  const items = useItems({ pageSize: 100, active: 'true' });
  const warehouses = useWarehouses();

  useEffect(() => setPage(1), [search, status, tab]);

  const orderRows = orders.data?.data ?? [];
  const bomRows = boms.data?.data ?? [];
  const itemList = items.data?.data ?? [];
  const warehouseList = warehouses.data?.data ?? [];
  const meta = orders.data?.meta;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Plan to produce"
        title="Production"
        description="Release work orders with atomic material reservations, consume batches against the ledger, and produce traceable finished-goods batches."
        actions={
          <div className="flex gap-2">
            {tab === 'boms' && can('bom.write') ? (
              <Button variant="secondary" onClick={() => setBomOpen(true)}>
                <Plus className="h-4 w-4" /> New BOM
              </Button>
            ) : null}
            {tab === 'orders' && can('workorder.write') ? (
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" /> New work order
              </Button>
            ) : null}
          </div>
        }
      />

      {notice ? <Notice tone="success">{notice}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Work orders" value={orders.data?.meta?.total ?? '—'} icon={<Factory className="h-5 w-5" />} />
        <StatCard label="Released / executing" value={orderRows.filter((order) => ['RELEASED', 'IN_PROGRESS'].includes(order.status)).length} tone="blue" />
        <StatCard label="Quality hold" value={orderRows.filter((order) => order.status === 'QUALITY_HOLD').length} tone="amber" />
        <StatCard label="Dispatch ready" value={orderRows.filter((order) => order.status === 'DISPATCH_READY').length} tone="green" />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-steel-100 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex rounded-lg border border-steel-200 bg-steel-50 p-1">
            {[
              { key: 'orders', label: 'Work orders' },
              { key: 'boms', label: 'Bills of materials' },
            ].map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => setTab(entry.key as 'orders' | 'boms')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  tab === entry.key ? 'bg-white text-ink-900 shadow-sm' : 'text-steel-500 hover:text-ink-900'
                }`}
              >
                {entry.label}
              </button>
            ))}
          </div>
          {tab === 'orders' ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <SearchInput value={search} onChange={setSearch} placeholder="Search WO number or SKU…" />
              <Select value={status} onChange={(event) => setStatus(event.target.value)} className="sm:w-48">
                <option value="">All statuses</option>
                {['DRAFT', 'RESERVED', 'RELEASED', 'IN_PROGRESS', 'QUALITY_HOLD', 'COMPLETED', 'DISPATCH_READY', 'CANCELLED'].map((value) => (
                  <option key={value} value={value}>
                    {titleCase(value)}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}
        </div>

        {tab === 'orders' ? (
          orders.isLoading ? (
            <LoadingBlock rows={6} />
          ) : orders.isError ? (
            <ErrorState message={(orders.error as Error).message} onRetry={() => orders.refetch()} />
          ) : orderRows.length === 0 ? (
            <EmptyState icon={<Factory className="h-6 w-6" />} title="No work orders" description="Create a work order against an approved BOM to reserve materials." />
          ) : (
            <>
              <TableShell>
                <thead>
                  <tr>
                    <Th>Work order</Th>
                    <Th>Item</Th>
                    <Th>Status</Th>
                    <Th>Priority</Th>
                    <Th>Due</Th>
                    <Th className="text-right">Planned</Th>
                    <Th className="text-right">Produced</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {orderRows.map((order) => (
                    <tr key={order.id} className="hover:bg-steel-50/60">
                      <Td>
                        <p className="font-mono text-xs font-semibold text-ink-900">{order.number}</p>
                        <p className="text-[11px] text-steel-500">BOM v{order.bom?.version ?? '—'} · {order.warehouse?.code}</p>
                      </Td>
                      <Td>
                        <p className="text-sm font-medium text-ink-900">{order.item?.name}</p>
                        <p className="font-mono text-[11px] text-steel-500">{order.item?.sku}</p>
                      </Td>
                      <Td>
                        <StatusBadge value={order.status} />
                      </Td>
                      <Td>
                        <Badge tone={order.priority <= 2 ? 'red' : order.priority === 3 ? 'amber' : 'slate'}>P{order.priority}</Badge>
                      </Td>
                      <Td className="text-xs">{date(order.dueDate)}</Td>
                      <Td className="text-right">{quantity(order.quantityPlanned, order.item?.baseUom)}</Td>
                      <Td className="text-right">{quantity(order.quantityProduced, order.item?.baseUom)}</Td>
                      <Td className="text-right">
                        <Button variant="secondary" size="sm" onClick={() => setSelectedId(order.id)}>
                          Open
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableShell>
              {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /> : null}
            </>
          )
        ) : boms.isLoading ? (
          <LoadingBlock rows={5} />
        ) : bomRows.length === 0 ? (
          <EmptyState icon={<FlaskConical className="h-6 w-6" />} title="No BOMs" description="Define a bill of materials before creating a work order." />
        ) : (
          <TableShell>
            <thead>
              <tr>
                <Th>Finished good</Th>
                <Th>Version</Th>
                <Th>Status</Th>
                <Th>Components</Th>
                <Th>Effective</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {bomRows.map((bom) => (
                <tr key={bom.id}>
                  <Td>
                    <p className="text-sm font-medium text-ink-900">{bom.item?.name}</p>
                    <p className="font-mono text-[11px] text-steel-500">{bom.item?.sku}</p>
                  </Td>
                  <Td>v{bom.version}</Td>
                  <Td>
                    <StatusBadge value={bom.status} />
                  </Td>
                  <Td>
                    <span className="text-xs text-steel-600">
                      {bom.lines.map((line) => `${line.component?.sku} × ${line.quantity}`).join(', ')}
                    </span>
                  </Td>
                  <Td className="text-xs">{date(bom.effectiveFrom)}</Td>
                  <Td className="text-right">
                    {can('bom.approve') && bom.status === 'DRAFT' ? (
                      <ApproveBomButton id={bom.id} onApproved={() => { setNotice(`BOM v${bom.version} approved.`); void boms.refetch(); }} />
                    ) : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </Card>

      <CreateWorkOrderModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        items={itemList.filter((item) => item.type === 'FINISHED_GOOD')}
        boms={bomRows.filter((bom) => bom.status === 'APPROVED')}
        warehouses={warehouseList}
        defaultPlantId={itemList.length ? warehouses.data?.data?.[0]?.plantId ?? '' : ''}
        onCreated={(number) => {
          setCreateOpen(false);
          setNotice(`Work order ${number} created.`);
          void orders.refetch();
        }}
      />

      <CreateBomModal
        open={bomOpen}
        onClose={() => setBomOpen(false)}
        items={itemList}
        onCreated={(version) => {
          setBomOpen(false);
          setNotice(`BOM v${version} created as draft. Approve it to make it available for work orders.`);
          void boms.refetch();
        }}
      />

      <WorkOrderModal
        id={selectedId}
        onClose={() => setSelectedId(null)}
        onChanged={(message) => {
          setNotice(message);
          void orders.refetch();
        }}
      />
    </div>
  );
}

function ApproveBomButton({ id, onApproved }: { id: string; onApproved: () => void }) {
  const approve = useApproveBom();
  return (
    <Button
      size="sm"
      loading={approve.isPending}
      onClick={async () => {
        await approve.mutateAsync({ id });
        onApproved();
      }}
    >
      Approve
    </Button>
  );
}

function CreateWorkOrderModal({
  open,
  onClose,
  items,
  boms,
  warehouses,
  defaultPlantId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  items: Array<{ id: string; sku: string; name: string; baseUom: string }>;
  boms: Array<{ id: string; itemId: string; version: number; outputQty: string; status: string }>;
  warehouses: Array<{ id: string; code: string; name: string; plantId: string; bins?: Array<{ id: string; code: string }> }>;
  defaultPlantId: string;
  onCreated: (number: string) => void;
}) {
  const create = useCreateWorkOrder();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, watch, reset, formState } = useForm({
    defaultValues: {
      itemId: '',
      bomVersionId: '',
      plantId: defaultPlantId,
      warehouseId: '',
      outputBinId: '',
      quantityPlanned: 10,
      priority: 3,
      dueDate: '',
      plannedStart: '',
      notes: '',
    },
  });
  const itemId = watch('itemId');
  const warehouseId = watch('warehouseId');
  const plantId = watch('plantId');
  const availableBoms = boms.filter((bom) => bom.itemId === itemId);
  const filteredWarehouses = warehouses.filter((warehouse) => !plantId || warehouse.plantId === plantId);
  const selectedWarehouse = warehouses.find((warehouse) => warehouse.id === warehouseId);

  useEffect(() => {
    if (!open) return;
    reset({
      itemId: '',
      bomVersionId: '',
      plantId: defaultPlantId,
      warehouseId: '',
      outputBinId: '',
      quantityPlanned: 10,
      priority: 3,
      dueDate: '',
      plannedStart: '',
      notes: '',
    });
    setError(null);
  }, [open, reset, defaultPlantId]);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const order = await create.mutateAsync({
        itemId: values.itemId,
        bomVersionId: values.bomVersionId,
        plantId: values.plantId,
        warehouseId: values.warehouseId,
        outputBinId: values.outputBinId || undefined,
        quantityPlanned: Number(values.quantityPlanned),
        priority: Number(values.priority),
        dueDate: values.dueDate ? new Date(values.dueDate).toISOString() : undefined,
        plannedStart: values.plannedStart ? new Date(values.plannedStart).toISOString() : undefined,
        notes: values.notes || undefined,
      });
      onCreated(order.number);
    } catch (err) {
      setError((err as Error).message);
    }
  });

  return (
    <Modal open={open} onClose={onClose} title="New work order" description="Releasing a work order reserves component batches atomically." size="lg">
      <form onSubmit={onSubmit} className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Finished good">
            <Select {...register('itemId', { required: true })}>
              <option value="">Select item</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.sku} — {item.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Approved BOM">
            <Select {...register('bomVersionId', { required: true })}>
              <option value="">Select BOM</option>
              {availableBoms.map((bom) => (
                <option key={bom.id} value={bom.id}>
                  Version {bom.version} (output {bom.outputQty})
                </option>
              ))}
            </Select>
          </Field>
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
          <Field label="Component warehouse">
            <Select {...register('warehouseId', { required: true })}>
              <option value="">Select warehouse</option>
              {filteredWarehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.code} — {warehouse.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Output bin">
            <Select {...register('outputBinId')}>
              <option value="">Default finished-goods bin</option>
              {(selectedWarehouse?.bins ?? []).map((bin) => (
                <option key={bin.id} value={bin.id}>
                  {bin.code}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Quantity planned">
            <Input type="number" min="0.001" step="0.001" {...register('quantityPlanned', { valueAsNumber: true, required: true })} />
          </Field>
          <Field label="Priority (1 highest)">
            <Select {...register('priority', { valueAsNumber: true })}>
              {[1, 2, 3, 4, 5].map((value) => (
                <option key={value} value={value}>
                  P{value}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Due date">
            <Input type="date" {...register('dueDate')} />
          </Field>
          <Field label="Planned start">
            <Input type="date" {...register('plannedStart')} />
          </Field>
        </div>
        <Field label="Notes">
          <Textarea rows={2} {...register('notes')} />
        </Field>
        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={formState.isSubmitting || create.isPending}>
            Create work order
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CreateBomModal({
  open,
  onClose,
  items,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  items: Array<{ id: string; sku: string; name: string; baseUom: string; type: string }>;
  onCreated: (version: number) => void;
}) {
  const create = useCreateBom();
  const [error, setError] = useState<string | null>(null);
  const { register, control, handleSubmit, setValue, watch, reset, formState } = useForm<BomForm>({
    defaultValues: {
      itemId: '',
      outputQty: 1,
      outputUom: '',
      lines: [{ componentItemId: '', quantity: 1, uom: '', scrapPercent: 0 }],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const itemId = watch('itemId');

  useEffect(() => {
    if (!open) return;
    reset({ itemId: '', outputQty: 1, outputUom: '', lines: [{ componentItemId: '', quantity: 1, uom: '', scrapPercent: 0 }] });
    setError(null);
  }, [open, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const bom = await create.mutateAsync({
        itemId: values.itemId,
        outputQty: Number(values.outputQty),
        outputUom: values.outputUom,
        lines: values.lines.map((line) => ({
          componentItemId: line.componentItemId,
          quantity: Number(line.quantity),
          uom: line.uom,
          scrapPercent: Number(line.scrapPercent),
        })),
      });
      onCreated(bom.version);
    } catch (err) {
      setError((err as Error).message);
    }
  });

  const finishedItems = items.filter((item) => item.type === 'FINISHED_GOOD');
  const componentItems = items.filter((item) => item.type !== 'FINISHED_GOOD' || item.id !== itemId);

  return (
    <Modal open={open} onClose={onClose} title="New bill of materials" description="A new version is created and must be approved before use." size="lg">
      <form onSubmit={onSubmit} className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Finished good">
            <Select
              {...register('itemId', {
                required: true,
                onChange: (event) => {
                  const selected = items.find((item) => item.id === event.target.value);
                  if (selected) setValue('outputUom', selected.baseUom);
                },
              })}
            >
              <option value="">Select item</option>
              {finishedItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.sku} — {item.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Output quantity">
            <Input type="number" min="0.001" step="0.001" {...register('outputQty', { valueAsNumber: true, required: true })} />
          </Field>
          <Field label="Output UoM">
            <Input {...register('outputUom', { required: true })} readOnly className="bg-steel-100" />
          </Field>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-wide text-steel-600">Components</p>
            <Button type="button" variant="secondary" size="sm" onClick={() => append({ componentItemId: '', quantity: 1, uom: '', scrapPercent: 0 })}>
              <Plus className="h-3.5 w-3.5" /> Add component
            </Button>
          </div>
          {fields.map((field, index) => (
            <div key={field.id} className="grid gap-3 rounded-xl border border-steel-200 bg-steel-50/60 p-3 sm:grid-cols-[1.7fr_0.7fr_0.6fr_0.7fr_auto]">
              <Field label="Component">
                <Select
                  {...register(`lines.${index}.componentItemId`, {
                    required: true,
                    onChange: (event) => {
                      const selected = componentItems.find((item) => item.id === event.target.value);
                      if (selected) setValue(`lines.${index}.uom`, selected.baseUom);
                    },
                  })}
                >
                  <option value="">Select component</option>
                  {componentItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.sku} — {item.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Quantity">
                <Input type="number" min="0.001" step="0.001" {...register(`lines.${index}.quantity`, { valueAsNumber: true, required: true })} />
              </Field>
              <Field label="UoM">
                <Input {...register(`lines.${index}.uom`, { required: true })} readOnly className="bg-steel-100" />
              </Field>
              <Field label="Scrap %">
                <Input type="number" min="0" max="99" step="0.1" {...register(`lines.${index}.scrapPercent`, { valueAsNumber: true })} />
              </Field>
              <div className="flex items-end pb-1">
                <Button type="button" variant="ghost" size="sm" onClick={() => remove(index)} disabled={fields.length === 1}>
                  <Trash2 className="h-4 w-4 text-red-600" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={formState.isSubmitting || create.isPending}>
            Create draft BOM
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function WorkOrderModal({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: (message: string) => void }) {
  const { can } = useAuth();
  const detail = useWorkOrder(id);
  const release = useWorkOrderAction('release');
  const consume = useWorkOrderAction('consume');
  const cancel = useWorkOrderAction('cancel');
  const complete = useCompleteWorkOrder();
  const [error, setError] = useState<string | null>(null);
  const [produced, setProduced] = useState(0);
  const [rejected, setRejected] = useState(0);

  const order = detail.data?.data;

  useEffect(() => {
    setError(null);
    if (order) {
      setProduced(Number(order.quantityPlanned));
      setRejected(0);
    }
  }, [id, order]);

  const run = async (action: 'release' | 'consume' | 'cancel') => {
    if (!order) return;
    setError(null);
    try {
      await (action === 'release' ? release : action === 'consume' ? consume : cancel).mutateAsync({ id: order.id });
      onChanged(
        `Work order ${order.number} ${
          action === 'release' ? 'released with material reservations' : action === 'consume' ? 'materials consumed' : 'cancelled'
        }.`,
      );
      void detail.refetch();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal open={Boolean(id)} onClose={onClose} title={order ? order.number : 'Work order'} description={order ? `${order.item?.sku} · ${order.item?.name}` : undefined} size="lg">
      {detail.isLoading ? (
        <LoadingBlock rows={5} />
      ) : detail.isError ? (
        <ErrorState message={(detail.error as Error).message} onRetry={() => detail.refetch()} />
      ) : order ? (
        <div className="space-y-5">
          {error ? <Notice>{error}</Notice> : null}
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge value={order.status} />
            <Badge tone={order.priority <= 2 ? 'red' : 'amber'}>Priority {order.priority}</Badge>
            <span className="text-xs text-steel-500">Due {date(order.dueDate)}</span>
            <span className="text-xs text-steel-500">Created {dateTime(order.createdAt)}</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-steel-100 bg-steel-50 p-3">
              <p className="text-[11px] uppercase tracking-wide text-steel-500">Planned</p>
              <p className="mt-1 text-lg font-bold">{quantity(order.quantityPlanned, order.item?.baseUom)}</p>
            </div>
            <div className="rounded-xl border border-steel-100 bg-steel-50 p-3">
              <p className="text-[11px] uppercase tracking-wide text-steel-500">Produced</p>
              <p className="mt-1 text-lg font-bold text-emerald-700">{quantity(order.quantityProduced, order.item?.baseUom)}</p>
            </div>
            <div className="rounded-xl border border-steel-100 bg-steel-50 p-3">
              <p className="text-[11px] uppercase tracking-wide text-steel-500">Rejected</p>
              <p className="mt-1 text-lg font-bold text-red-600">{quantity(order.quantityRejected, order.item?.baseUom)}</p>
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-steel-600">Material reservations</p>
            {order.reservations && order.reservations.length > 0 ? (
              <div className="space-y-2">
                {order.reservations.map((reservation) => (
                  <div key={reservation.id} className="rounded-lg border border-steel-100 p-3">
                    <div className="flex items-center justify-between">
                      <p className="font-mono text-xs font-semibold text-ink-900">{reservation.item?.sku}</p>
                      <StatusBadge value={reservation.status} />
                    </div>
                    <p className="mt-1 text-xs text-steel-500">
                      Required {quantity(reservation.requiredQty, reservation.item?.baseUom)} · allocated from{' '}
                      {(reservation.allocations ?? []).map((allocation) => allocation.batch?.batchNumber).filter(Boolean).join(', ') || '—'}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-steel-200 p-4 text-center text-xs text-steel-500">
                No reservations yet. Release the work order to reserve batches atomically.
              </p>
            )}
          </div>

          {order.productionBatches && order.productionBatches.length > 0 ? (
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-steel-600">Production batches</p>
              <div className="space-y-2">
                {order.productionBatches.map((batch) => (
                  <div key={batch.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-steel-100 px-3 py-2 text-xs">
                    <span className="font-mono font-semibold text-ink-900">{batch.batchNumber}</span>
                    <span>Produced {batch.quantityProduced}</span>
                    <span className="text-red-600">Rejected {batch.quantityRejected}</span>
                    <StatusBadge value={batch.status} />
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {order.status === 'IN_PROGRESS' && can('workorder.complete') ? (
            <div className="rounded-xl border border-ember-200 bg-ember-50/50 p-4">
              <p className="text-sm font-bold text-ink-950">Complete production</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Good quantity produced">
                  <Input type="number" min="0" step="0.001" value={produced} onChange={(event) => setProduced(Number(event.target.value))} />
                </Field>
                <Field label="Rejected quantity">
                  <Input type="number" min="0" step="0.001" value={rejected} onChange={(event) => setRejected(Number(event.target.value))} />
                </Field>
              </div>
              <div className="mt-3 flex justify-end">
                <Button
                  size="sm"
                  loading={complete.isPending}
                  onClick={async () => {
                    setError(null);
                    try {
                      await complete.mutateAsync({ id: order.id, quantityProduced: produced, quantityRejected: rejected });
                      onChanged(`Work order ${order.number} completed; finished batch created awaiting quality.`);
                      void detail.refetch();
                    } catch (err) {
                      setError((err as Error).message);
                    }
                  }}
                >
                  Complete work order
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 border-t border-steel-100 pt-4">
            {can('workorder.release') && ['DRAFT', 'RESERVED'].includes(order.status) ? (
              <Button size="sm" loading={release.isPending} onClick={() => void run('release')}>
                Release & reserve
              </Button>
            ) : null}
            {can('workorder.consume') && ['RELEASED', 'IN_PROGRESS'].includes(order.status) ? (
              <Button variant="dark" size="sm" loading={consume.isPending} onClick={() => void run('consume')}>
                Consume materials
              </Button>
            ) : null}
            {can('workorder.write') && ['DRAFT', 'RESERVED', 'RELEASED'].includes(order.status) ? (
              <Button variant="secondary" size="sm" loading={cancel.isPending} onClick={() => void run('cancel')}>
                Cancel
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
