'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { BadgeCheck, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, StatusBadge, TableShell, Td, Th } from '@/components/ui';
import { Pagination, SearchInput } from '@/components/pagination';
import { percentage, titleCase } from '@/lib/format';
import { useCreateSupplier, useSuppliers, useSyncSupplier } from '@/lib/queries';

export default function SuppliersPage() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const suppliers = useSuppliers({ page, pageSize: 15, search: search || undefined, status: status || undefined });
  const sync = useSyncSupplier();

  useEffect(() => setPage(1), [search, status]);

  const rows = suppliers.data?.data ?? [];
  const meta = suppliers.data?.meta;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Supply base"
        title="Suppliers"
        description="Supplier master data, delivery lead times and performance signals. External sync jobs are idempotent and auditable."
        actions={
          can('supplier.write') ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New supplier
            </Button>
          ) : null
        }
      />
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      {syncError ? <Notice>{syncError}</Notice> : null}

      <Card>
        <div className="flex flex-col gap-3 border-b border-steel-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput value={search} onChange={setSearch} placeholder="Search name, code or email…" />
          <Select value={status} onChange={(event) => setStatus(event.target.value)} className="sm:w-44">
            <option value="">All statuses</option>
            {['ACTIVE', 'INACTIVE', 'BLOCKED'].map((value) => (
              <option key={value} value={value}>
                {titleCase(value)}
              </option>
            ))}
          </Select>
        </div>

        {suppliers.isLoading ? (
          <LoadingBlock rows={5} />
        ) : suppliers.isError ? (
          <ErrorState message={(suppliers.error as Error).message} onRetry={() => suppliers.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<BadgeCheck className="h-6 w-6" />} title="No suppliers" description="Add supplier master data to raise purchase orders." />
        ) : (
          <>
            <TableShell>
              <thead>
                <tr>
                  <Th>Supplier</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Lead time</Th>
                  <Th className="text-right">On-time</Th>
                  <Th className="text-right">Quality</Th>
                  <Th className="text-right">Orders</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {rows.map((supplier) => (
                  <tr key={supplier.id} className="hover:bg-steel-50/60">
                    <Td>
                      <p className="text-sm font-semibold text-ink-900">{supplier.name}</p>
                      <p className="font-mono text-xs text-steel-500">{supplier.code} · {supplier.contactEmail}</p>
                    </Td>
                    <Td>
                      <StatusBadge value={supplier.status} />
                    </Td>
                    <Td className="text-right">{supplier.leadTimeDays} days</Td>
                    <Td className="text-right">{percentage(supplier.onTimeDeliveryRate)}</Td>
                    <Td className="text-right">{percentage(supplier.qualityAcceptanceRate)}</Td>
                    <Td className="text-right">{supplier._count?.purchaseOrders ?? 0}</Td>
                    <Td className="text-right">
                      {can('integration.run') ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={sync.isPending && sync.variables?.supplierId === supplier.id}
                          onClick={async () => {
                            setSyncError(null);
                            try {
                              const job = await sync.mutateAsync({
                                supplierId: supplier.id,
                                idempotencyKey: `supplier-sync-${supplier.id}-${Date.now()}`,
                              });
                              setNotice(
                                `Supplier sync ${job.status.toLowerCase()} for ${supplier.name}${
                                  job.attempts ? ` (${job.attempts} attempt(s))` : ''
                                }.`,
                              );
                            } catch (err) {
                              setSyncError((err as Error).message);
                            }
                          }}
                        >
                          <RefreshCw className="h-3.5 w-3.5" /> Sync
                        </Button>
                      ) : (
                        <Badge tone="slate">Read only</Badge>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
            {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /> : null}
          </>
        )}
      </Card>

      <CreateSupplierModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(name) => {
          setCreateOpen(false);
          setNotice(`Supplier ${name} created.`);
          void suppliers.refetch();
        }}
      />
    </div>
  );
}

function CreateSupplierModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (name: string) => void }) {
  const create = useCreateSupplier();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState } = useForm({
    defaultValues: {
      code: '',
      name: '',
      contactEmail: '',
      contactPhone: '',
      leadTimeDays: 7,
      status: 'ACTIVE',
    },
  });

  useEffect(() => {
    if (!open) return;
    reset({ code: '', name: '', contactEmail: '', contactPhone: '', leadTimeDays: 7, status: 'ACTIVE' });
    setError(null);
  }, [open, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const supplier = await create.mutateAsync({
        ...values,
        leadTimeDays: Number(values.leadTimeDays),
      });
      onCreated(supplier.name);
    } catch (err) {
      setError((err as Error).message);
    }
  });

  return (
    <Modal open={open} onClose={onClose} title="New supplier" description="Supplier records become available for purchase orders immediately.">
      <form onSubmit={onSubmit} className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Supplier code" htmlFor="supplier-code">
            <Input id="supplier-code" placeholder="ACME-01" {...register('code', { required: true, minLength: 2 })} />
          </Field>
          <Field label="Legal name" htmlFor="supplier-name">
            <Input id="supplier-name" placeholder="Acme Components" {...register('name', { required: true, minLength: 2 })} />
          </Field>
          <Field label="Contact email" htmlFor="supplier-email">
            <Input id="supplier-email" type="email" placeholder="sales@acme.example" {...register('contactEmail', { required: true })} />
          </Field>
          <Field label="Contact phone" htmlFor="supplier-phone">
            <Input id="supplier-phone" placeholder="+91 20 5550 0000" {...register('contactPhone')} />
          </Field>
          <Field label="Lead time (days)" htmlFor="supplier-lead">
            <Input id="supplier-lead" type="number" min="0" max="365" {...register('leadTimeDays', { valueAsNumber: true, required: true })} />
          </Field>
          <Field label="Status" htmlFor="supplier-status">
            <Select id="supplier-status" {...register('status')}>
              {['ACTIVE', 'INACTIVE', 'BLOCKED'].map((value) => (
                <option key={value} value={value}>
                  {titleCase(value)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={formState.isSubmitting || create.isPending}>
            Create supplier
          </Button>
        </div>
      </form>
    </Modal>
  );
}
