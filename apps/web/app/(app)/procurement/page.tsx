'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { ClipboardList, PackagePlus, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, StatCard, StatusBadge, TableShell, Td, Textarea, Th } from '@/components/ui';
import { Pagination, SearchInput } from '@/components/pagination';
import { date, money, quantity, titleCase } from '@/lib/format';
import {
  useCreatePurchaseOrder,
  useItems,
  usePostReceipt,
  usePurchaseOrder,
  usePurchaseOrders,
  usePurchaseOrderAction,
  useRejectPurchaseOrder,
  useSuppliers,
  useWarehouses,
} from '@/lib/queries';

interface LineForm {
  itemId: string;
  quantity: number;
  uom: string;
  unitCost: number;
}

interface CreateForm {
  supplierId: string;
  plantId: string;
  warehouseId: string;
  expectedDate: string;
  currency: string;
  notes: string;
  lines: LineForm[];
}

export default function ProcurementPage() {
  const { user, can } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const orders = usePurchaseOrders({ page, pageSize: 15, search: search || undefined, status: status || undefined });
  const suppliers = useSuppliers({ pageSize: 100, status: 'ACTIVE' });
  const items = useItems({ pageSize: 100, active: 'true' });
  const warehouses = useWarehouses();

  const supplierList = suppliers.data?.data ?? [];
  const itemList = items.data?.data ?? [];
  const warehouseList = warehouses.data?.data ?? [];
  const ordersList = orders.data?.data ?? [];
  const meta = orders.data?.meta;

  useEffect(() => {
    setPage(1);
  }, [search, status]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Source to receive"
        title="Procurement"
        description="Raise purchase orders, enforce approval limits, and post idempotent goods receipts that create supplier batches and quality holds."
        actions={
          can('po.write') ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New purchase order
            </Button>
          ) : null
        }
      />

      {notice ? <Notice tone="success">{notice}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total orders" value={meta?.total ?? '—'} icon={<ClipboardList className="h-5 w-5" />} />
        <StatCard
          label="Awaiting approval"
          value={ordersList.filter((order) => order.status === 'PENDING_APPROVAL').length}
          tone="amber"
          hint="On this page"
        />
        <StatCard
          label="Approved / open"
          value={ordersList.filter((order) => ['APPROVED', 'PARTIALLY_RECEIVED'].includes(order.status)).length}
          tone="blue"
        />
        <StatCard
          label="Value on page"
          value={money(ordersList.reduce((sum, order) => sum + Number(order.subtotal), 0))}
          tone="green"
        />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-steel-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput value={search} onChange={setSearch} placeholder="Search PO number or supplier…" />
          <div className="flex items-center gap-2">
            <Select value={status} onChange={(event) => setStatus(event.target.value)} className="sm:w-48">
              <option value="">All statuses</option>
              {['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'REJECTED', 'CANCELLED'].map((value) => (
                <option key={value} value={value}>
                  {titleCase(value)}
                </option>
              ))}
            </Select>
            <Button variant="secondary" size="sm" onClick={() => orders.refetch()} loading={orders.isFetching}>
              Refresh
            </Button>
          </div>
        </div>

        {orders.isLoading ? (
          <LoadingBlock rows={6} />
        ) : orders.isError ? (
          <ErrorState message={(orders.error as Error).message} onRetry={() => orders.refetch()} />
        ) : ordersList.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="h-6 w-6" />}
            title="No purchase orders"
            description="Create the first purchase order to start the procure-to-receive flow."
            action={can('po.write') ? <Button size="sm" onClick={() => setCreateOpen(true)}>New purchase order</Button> : undefined}
          />
        ) : (
          <>
            <TableShell>
              <thead>
                <tr>
                  <Th>Order</Th>
                  <Th>Supplier</Th>
                  <Th>Status</Th>
                  <Th>Expected</Th>
                  <Th className="text-right">Value</Th>
                  <Th>Lines</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {ordersList.map((order) => (
                  <tr key={order.id} className="hover:bg-steel-50/60">
                    <Td>
                      <p className="font-mono text-xs font-semibold text-ink-900">{order.number}</p>
                      <p className="text-xs text-steel-500">{order.warehouse?.code}</p>
                    </Td>
                    <Td>
                      <p className="text-sm font-medium text-ink-900">{order.supplier?.name}</p>
                      <p className="text-xs text-steel-500">{order.supplier?.code}</p>
                    </Td>
                    <Td>
                      <StatusBadge value={order.status} />
                    </Td>
                    <Td>{date(order.expectedDate)}</Td>
                    <Td className="text-right font-semibold text-ink-900">{money(order.subtotal, order.currency)}</Td>
                    <Td>{order._count?.lines ?? order.lines?.length ?? 0}</Td>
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
        )}
      </Card>

      <CreatePurchaseOrderModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        suppliers={supplierList}
        items={itemList}
        warehouses={warehouseList}
        defaultPlantId={user?.plantId ?? ''}
        onCreated={(number) => {
          setCreateOpen(false);
          setNotice(`Purchase order ${number} created.`);
          void orders.refetch();
        }}
      />

      <PurchaseOrderModal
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

function CreatePurchaseOrderModal({
  open,
  onClose,
  suppliers,
  items,
  warehouses,
  defaultPlantId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  suppliers: Array<{ id: string; name: string; code: string; leadTimeDays: number }>;
  items: Array<{ id: string; sku: string; name: string; baseUom: string; standardCost: string }>;
  warehouses: Array<{ id: string; code: string; name: string; plantId: string }>;
  defaultPlantId: string;
  onCreated: (number: string) => void;
}) {
  const create = useCreatePurchaseOrder();
  const [error, setError] = useState<string | null>(null);
  const plants = useMemo(() => {
    const map = new Map<string, string>();
    for (const warehouse of warehouses) map.set(warehouse.plantId, warehouse.plantId);
    return [...map.keys()];
  }, [warehouses]);

  const { register, control, handleSubmit, watch, setValue, reset, formState } = useForm<CreateForm>({
    defaultValues: {
      supplierId: '',
      plantId: defaultPlantId,
      warehouseId: '',
      expectedDate: '',
      currency: 'USD',
      notes: '',
      lines: [{ itemId: '', quantity: 1, uom: '', unitCost: 0 }],
    },
  });
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const plantId = watch('plantId');
  const warehouseId = watch('warehouseId');
  const filteredWarehouses = warehouses.filter((warehouse) => !plantId || warehouse.plantId === plantId);

  useEffect(() => {
    if (!open) return;
    reset({
      supplierId: '',
      plantId: defaultPlantId,
      warehouseId: '',
      expectedDate: '',
      currency: 'USD',
      notes: '',
      lines: [{ itemId: '', quantity: 1, uom: '', unitCost: 0 }],
    });
    setError(null);
  }, [open, reset, defaultPlantId]);

  useEffect(() => {
    if (warehouseId && !filteredWarehouses.some((warehouse) => warehouse.id === warehouseId)) {
      setValue('warehouseId', '');
    }
  }, [plantId, warehouseId, filteredWarehouses, setValue]);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const payload = {
        supplierId: values.supplierId,
        plantId: values.plantId,
        warehouseId: values.warehouseId,
        expectedDate: values.expectedDate ? new Date(values.expectedDate).toISOString() : undefined,
        currency: values.currency,
        notes: values.notes || undefined,
        lines: values.lines.map((line) => ({
          itemId: line.itemId,
          quantity: Number(line.quantity),
          uom: line.uom,
          unitCost: Number(line.unitCost),
        })),
      };
      const created = await create.mutateAsync(payload);
      onCreated(created.number);
    } catch (err) {
      setError((err as Error).message);
    }
  });

  return (
    <Modal open={open} onClose={onClose} title="New purchase order" description="Lines must use each item's base unit of measure." size="lg">
      <form onSubmit={onSubmit} className="space-y-5">
        {error ? <Notice>{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Supplier" htmlFor="po-supplier">
            <Select id="po-supplier" {...register('supplierId', { required: true })}>
              <option value="">Select supplier</option>
              {suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name} ({supplier.code}) · {supplier.leadTimeDays}d lead
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Plant" htmlFor="po-plant">
            <Select id="po-plant" {...register('plantId', { required: true })}>
              <option value="">Select plant</option>
              {plants.map((plant) => (
                <option key={plant} value={plant}>
                  {plant}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Receiving warehouse" htmlFor="po-warehouse">
            <Select id="po-warehouse" {...register('warehouseId', { required: true })}>
              <option value="">Select warehouse</option>
              {filteredWarehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.code} — {warehouse.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Expected date" htmlFor="po-expected">
            <Input id="po-expected" type="date" {...register('expectedDate')} />
          </Field>
          <Field label="Currency" htmlFor="po-currency">
            <Input id="po-currency" maxLength={3} {...register('currency', { required: true })} />
          </Field>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-wide text-steel-600">Order lines</p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => append({ itemId: '', quantity: 1, uom: '', unitCost: 0 })}
            >
              <Plus className="h-3.5 w-3.5" /> Add line
            </Button>
          </div>
          {fields.map((field, index) => {
            const itemId = lines?.[index]?.itemId;
            const item = items.find((candidate) => candidate.id === itemId);
            return (
              <div key={field.id} className="grid gap-3 rounded-xl border border-steel-200 bg-steel-50/60 p-3 sm:grid-cols-[1.6fr_0.7fr_0.6fr_0.8fr_auto]">
                <Field label="Item">
                  <Select
                    {...register(`lines.${index}.itemId`, {
                      required: true,
                      onChange: (event) => {
                        const selected = items.find((candidate) => candidate.id === event.target.value);
                        if (selected) {
                          setValue(`lines.${index}.uom`, selected.baseUom);
                          setValue(`lines.${index}.unitCost`, Number(selected.standardCost));
                        }
                      },
                    })}
                  >
                    <option value="">Select item</option>
                    {items.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.sku} — {candidate.name}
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
                <Field label="Unit cost">
                  <Input type="number" min="0" step="0.01" {...register(`lines.${index}.unitCost`, { valueAsNumber: true, required: true })} />
                </Field>
                <div className="flex items-end pb-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => remove(index)} disabled={fields.length === 1} aria-label="Remove line">
                    <Trash2 className="h-4 w-4 text-red-600" />
                  </Button>
                </div>
                {item ? (
                  <p className="text-[11px] text-steel-500 sm:col-span-5">
                    Base UoM {item.baseUom} · standard cost {item.standardCost}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        <Field label="Notes" htmlFor="po-notes">
          <Textarea id="po-notes" rows={2} placeholder="Optional delivery or packaging instructions" {...register('notes')} />
        </Field>

        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={formState.isSubmitting || create.isPending}>
            Create order
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PurchaseOrderModal({
  id,
  onClose,
  onChanged,
}: {
  id: string | null;
  onClose: () => void;
  onChanged: (message: string) => void;
}) {
  const { can } = useAuth();
  const detail = usePurchaseOrder(id);
  const submit = usePurchaseOrderAction('submit');
  const approve = usePurchaseOrderAction('approve');
  const cancel = usePurchaseOrderAction('cancel');
  const reject = useRejectPurchaseOrder();
  const receipt = usePostReceipt();
  const warehouses = useWarehouses();
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [showReject, setShowReject] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);

  useEffect(() => {
    setError(null);
    setShowReject(false);
    setReason('');
    setReceiptOpen(false);
  }, [id]);

  const order = detail.data?.data;
  const warehouse = order ? warehouses.data?.data?.find((entry) => entry.id === order.warehouseId) : undefined;

  const run = async (action: 'submit' | 'approve' | 'cancel') => {
    if (!order) return;
    setError(null);
    try {
      await (action === 'submit' ? submit : action === 'approve' ? approve : cancel).mutateAsync({ id: order.id });
      onChanged(`Purchase order ${order.number} ${action === 'submit' ? 'submitted for approval' : action === 'approve' ? 'approved' : 'cancelled'}.`);
      void detail.refetch();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal open={Boolean(id)} onClose={onClose} title={order ? order.number : 'Purchase order'} description={order ? `${order.supplier?.name} · ${order.warehouse?.code}` : undefined} size="lg">
      {detail.isLoading ? (
        <LoadingBlock rows={5} />
      ) : detail.isError ? (
        <ErrorState message={(detail.error as Error).message} onRetry={() => detail.refetch()} />
      ) : order ? (
        <div className="space-y-5">
          {error ? <Notice>{error}</Notice> : null}
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge value={order.status} />
            <Badge tone="slate">{order.currency}</Badge>
            <span className="text-xs text-steel-500">Expected {date(order.expectedDate)}</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-steel-100 bg-steel-50/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">Subtotal</p>
              <p className="mt-1 text-lg font-bold text-ink-950">{money(order.subtotal, order.currency)}</p>
            </div>
            <div className="rounded-xl border border-steel-100 bg-steel-50/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">Plant</p>
              <p className="mt-1 text-sm font-medium text-ink-900">{order.plant?.name ?? '—'}</p>
            </div>
            <div className="rounded-xl border border-steel-100 bg-steel-50/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">Approved</p>
              <p className="mt-1 text-sm font-medium text-ink-900">{order.approvedAt ? date(order.approvedAt) : '—'}</p>
            </div>
          </div>

          <TableShell>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th className="text-right">Ordered</Th>
                <Th className="text-right">Received</Th>
                <Th className="text-right">Unit cost</Th>
                <Th className="text-right">Line total</Th>
              </tr>
            </thead>
            <tbody>
              {(order.lines ?? []).map((line) => (
                <tr key={line.id}>
                  <Td>
                    <p className="font-mono text-xs font-semibold text-ink-900">{line.item?.sku}</p>
                    <p className="text-xs text-steel-500">{line.item?.name}</p>
                  </Td>
                  <Td className="text-right">{quantity(line.quantity, line.uom)}</Td>
                  <Td className="text-right">{quantity(line.receivedQty, line.uom)}</Td>
                  <Td className="text-right">{money(line.unitCost, order.currency)}</Td>
                  <Td className="text-right font-semibold">{money(line.lineTotal, order.currency)}</Td>
                </tr>
              ))}
            </tbody>
          </TableShell>

          {order.receipts && order.receipts.length > 0 ? (
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-steel-600">Goods receipts</p>
              <div className="space-y-2">
                {order.receipts.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-steel-100 bg-white px-3 py-2 text-xs">
                    <span className="font-mono font-semibold text-ink-900">{item.receiptNumber}</span>
                    <span className="text-steel-500">{date(item.receivedAt)}</span>
                    <span className="text-steel-500">{item.lines.length} line(s)</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {showReject ? (
            <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
              <Field label="Rejection reason">
                <Textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" size="sm" onClick={() => setShowReject(false)}>
                  Back
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  loading={reject.isPending}
                  disabled={reason.trim().length < 3}
                  onClick={async () => {
                    try {
                      await reject.mutateAsync({ id: order.id, reason });
                      onChanged(`Purchase order ${order.number} rejected.`);
                      setShowReject(false);
                      void detail.refetch();
                    } catch (err) {
                      setError((err as Error).message);
                    }
                  }}
                >
                  Confirm rejection
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 border-t border-steel-100 pt-4">
            {can('po.submit') && order.status === 'DRAFT' ? (
              <Button size="sm" loading={submit.isPending} onClick={() => void run('submit')}>
                Submit for approval
              </Button>
            ) : null}
            {can('po.approve') && order.status === 'PENDING_APPROVAL' ? (
              <>
                <Button variant="danger" size="sm" onClick={() => setShowReject(true)}>
                  Reject
                </Button>
                <Button size="sm" loading={approve.isPending} onClick={() => void run('approve')}>
                  Approve order
                </Button>
              </>
            ) : null}
            {can('receipt.write') && ['APPROVED', 'PARTIALLY_RECEIVED'].includes(order.status) ? (
              <Button variant="dark" size="sm" onClick={() => setReceiptOpen(true)}>
                <PackagePlus className="h-4 w-4" /> Receive
              </Button>
            ) : null}
            {can('po.cancel') && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(order.status) ? (
              <Button variant="secondary" size="sm" loading={cancel.isPending} onClick={() => void run('cancel')}>
                Cancel order
              </Button>
            ) : null}
          </div>

          {receiptOpen && order ? (
            <ReceiveModal
              order={order}
              bins={warehouse?.bins ?? []}
              onClose={() => setReceiptOpen(false)}
              onReceived={async (message) => {
                onChanged(message);
                setReceiptOpen(false);
                await detail.refetch();
              }}
              receiptMutation={receipt}
            />
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

function ReceiveModal({
  order,
  bins,
  onClose,
  onReceived,
  receiptMutation,
}: {
  order: NonNullable<ReturnType<typeof usePurchaseOrder>['data']>['data'];
  bins: Array<{ id: string; code: string }>;
  onClose: () => void;
  onReceived: (message: string) => Promise<void> | void;
  receiptMutation: ReturnType<typeof usePostReceipt>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [binId, setBinId] = useState(bins[0]?.id ?? '');
  const [idempotencyKey] = useState(() => `gr-ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const [rows, setRows] = useState(
    (order.lines ?? []).map((line) => ({
      lineId: line.id,
      sku: line.item?.sku ?? '',
      itemName: line.item?.name ?? '',
      uom: line.uom,
      outstanding: Math.max(0, Number(line.quantity) - Number(line.receivedQty)),
      quantity: Math.max(0, Number(line.quantity) - Number(line.receivedQty)),
      acceptedQty: Math.max(0, Number(line.quantity) - Number(line.receivedQty)),
      rejectedQty: 0,
      lotNumber: '',
    })),
  );

  const update = (index: number, key: string, value: number | string) => {
    setRows((current) =>
      current.map((row, rowIndex) => {
        if (rowIndex !== index) return row;
        const next = { ...row, [key]: value };
        if (key === 'quantity') {
          next.acceptedQty = Math.max(0, Number(value) - Number(row.rejectedQty));
        }
        if (key === 'rejectedQty') {
          next.acceptedQty = Math.max(0, Number(row.quantity) - Number(value));
        }
        return next;
      }),
    );
  };

  const submit = async () => {
    setError(null);
    const lines = rows
      .filter((row) => Number(row.quantity) > 0)
      .map((row) => ({
        purchaseOrderLineId: row.lineId,
        quantity: Number(row.quantity),
        acceptedQty: Number(row.acceptedQty),
        rejectedQty: Number(row.rejectedQty),
        lotNumber: row.lotNumber || undefined,
      }));
    if (!binId) return setError('Select a receiving bin.');
    if (lines.length === 0) return setError('Enter a received quantity for at least one line.');
    try {
      const receipt = await receiptMutation.mutateAsync({
        purchaseOrderId: order.id,
        binId,
        idempotencyKey,
        lines,
      });
      await onReceived(`Goods receipt ${receipt.receiptNumber} posted. Batches were created and routed to quality hold where required.`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="rounded-xl border border-ember-200 bg-ember-50/50 p-4">
      <h3 className="text-sm font-bold text-ink-950">Post goods receipt</h3>
      <p className="mt-1 text-xs text-steel-600">A unique supplier batch is created per line. Idempotency key: {idempotencyKey}</p>
      {error ? <div className="mt-3"><Notice>{error}</Notice></div> : null}
      <div className="mt-3">
        <Field label="Receiving bin">
          <Select value={binId} onChange={(event) => setBinId(event.target.value)}>
            <option value="">Select bin</option>
            {bins.map((bin) => (
              <option key={bin.id} value={bin.id}>
                {bin.code}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="mt-3 space-y-3">
        {rows.map((row, index) => (
          <div key={row.lineId} className="rounded-lg border border-steel-200 bg-white p-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-ink-900">
                {row.sku} · {row.itemName}
              </p>
              <span className="text-[11px] text-steel-500">Outstanding {row.outstanding} {row.uom}</span>
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-5">
              <Field label="Received">
                <Input type="number" min="0" step="0.001" value={row.quantity} onChange={(event) => update(index, 'quantity', Number(event.target.value))} />
              </Field>
              <Field label="Accepted">
                <Input type="number" min="0" step="0.001" value={row.acceptedQty} onChange={(event) => update(index, 'acceptedQty', Number(event.target.value))} />
              </Field>
              <Field label="Rejected">
                <Input type="number" min="0" step="0.001" value={row.rejectedQty} onChange={(event) => update(index, 'rejectedQty', Number(event.target.value))} />
              </Field>
              <Field label="Lot / batch">
                <Input value={row.lotNumber} placeholder="Supplier lot" onChange={(event) => update(index, 'lotNumber', event.target.value)} />
              </Field>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" loading={receiptMutation.isPending} onClick={() => void submit()}>
          Post receipt
        </Button>
      </div>
    </div>
  );
}
