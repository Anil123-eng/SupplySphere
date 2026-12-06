'use client';

import { useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, Plus, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, StatCard, StatusBadge, TableShell, Td, Textarea, Th } from '@/components/ui';
import { Pagination, SearchInput } from '@/components/pagination';
import { dateTime, quantity, titleCase } from '@/lib/format';
import { useBalances, useCompleteInspection, useCreateInspection, useInspections } from '@/lib/queries';
import type { QualityInspection } from '@/lib/types';

interface ResultRow {
  parameter: string;
  expectedValue: string;
  actualValue: string;
  passed: boolean;
}

export default function QualityPage() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [completeId, setCompleteId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const inspections = useInspections({ page, pageSize: 15, search: search || undefined, status: status || undefined });

  useEffect(() => setPage(1), [search, status]);

  const rows = inspections.data?.data ?? [];
  const meta = inspections.data?.meta;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Quality gates"
        title="Quality"
        description="Incoming, in-process and final inspections. Passing an incoming inspection releases quarantined batch stock; failing holds it out of production."
        actions={
          can('quality.inspect') ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" /> New inspection
            </Button>
          ) : null
        }
      />

      {notice ? <Notice tone="success">{notice}</Notice> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Inspections" value={meta?.total ?? '—'} icon={<ShieldCheck className="h-5 w-5" />} />
        <StatCard label="Pending" value={rows.filter((row) => row.status === 'PENDING').length} tone="amber" />
        <StatCard label="Passed" value={rows.filter((row) => row.status === 'PASSED').length} tone="green" />
        <StatCard label="Failed / hold" value={rows.filter((row) => ['FAILED', 'ON_HOLD'].includes(row.status)).length} tone="red" />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-steel-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <SearchInput value={search} onChange={setSearch} placeholder="Search inspection or SKU…" />
          <Select value={status} onChange={(event) => setStatus(event.target.value)} className="sm:w-44">
            <option value="">All statuses</option>
            {['PENDING', 'PASSED', 'FAILED', 'ON_HOLD'].map((value) => (
              <option key={value} value={value}>
                {titleCase(value)}
              </option>
            ))}
          </Select>
        </div>

        {inspections.isLoading ? (
          <LoadingBlock rows={6} />
        ) : inspections.isError ? (
          <ErrorState message={(inspections.error as Error).message} onRetry={() => inspections.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={<ClipboardCheck className="h-6 w-6" />} title="No inspections" description="Incoming receipts with inspection-required items create inspections automatically." />
        ) : (
          <>
            <TableShell>
              <thead>
                <tr>
                  <Th>Inspection</Th>
                  <Th>Type</Th>
                  <Th>Item / batch</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Sampled</Th>
                  <Th>Created</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {rows.map((inspection) => (
                  <tr key={inspection.id} className="hover:bg-steel-50/60">
                    <Td>
                      <p className="font-mono text-xs font-semibold text-ink-900">{inspection.inspectionNumber}</p>
                      {inspection.workOrder ? <p className="text-[11px] text-steel-500">{inspection.workOrder.number}</p> : null}
                    </Td>
                    <Td>
                      <Badge tone="blue">{titleCase(inspection.type)}</Badge>
                    </Td>
                    <Td>
                      <p className="text-sm font-medium text-ink-900">{inspection.item?.sku}</p>
                      <p className="text-[11px] text-steel-500">{inspection.batch?.batchNumber ?? inspection.productionBatch?.batchNumber ?? '—'}</p>
                    </Td>
                    <Td>
                      <StatusBadge value={inspection.status} />
                    </Td>
                    <Td className="text-right">{quantity(inspection.sampledQty, inspection.item?.baseUom)}</Td>
                    <Td className="text-xs text-steel-500">{dateTime(inspection.completedAt ?? undefined)}</Td>
                    <Td className="text-right">
                      {can('quality.inspect') && inspection.status === 'PENDING' ? (
                        <Button size="sm" onClick={() => setCompleteId(inspection.id)}>
                          Inspect
                        </Button>
                      ) : inspection.results?.length ? (
                        <span className="text-[11px] text-steel-500">{inspection.results.length} result(s)</span>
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

      <CreateInspectionModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(number) => {
          setCreateOpen(false);
          setNotice(`Inspection ${number} created.`);
          void inspections.refetch();
        }}
      />

      <CompleteInspectionModal
        id={completeId}
        inspection={rows.find((row) => row.id === completeId) ?? null}
        onClose={() => setCompleteId(null)}
        onCompleted={async (message) => {
          setCompleteId(null);
          setNotice(message);
          await inspections.refetch();
        }}
      />
    </div>
  );
}

function CreateInspectionModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (number: string) => void }) {
  const create = useCreateInspection();
  const balances = useBalances({ page: 1, pageSize: 100, includeZero: 'true' });
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState('INCOMING');
  const [batchId, setBatchId] = useState('');
  const [sampledQty, setSampledQty] = useState(1);
  const [notes, setNotes] = useState('');

  const batches = useMemo(() => {
    const map = new Map<string, { id: string; batchNumber: string; itemId: string; sku: string; status: string; onHand: number; uom: string }>();
    for (const balance of balances.data?.data ?? []) {
      if (!balance.batch) continue;
      if (!map.has(balance.batchId)) {
        map.set(balance.batchId, {
          id: balance.batchId,
          batchNumber: balance.batch.batchNumber,
          itemId: balance.itemId,
          sku: balance.item?.sku ?? '',
          status: balance.batch.status,
          onHand: Number(balance.onHandQuantity),
          uom: balance.item?.baseUom ?? '',
        });
      }
    }
    return [...map.values()];
  }, [balances.data]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setType('INCOMING');
    setBatchId('');
    setSampledQty(1);
    setNotes('');
  }, [open]);

  const selected = batches.find((batch) => batch.id === batchId);

  const submit = async () => {
    setError(null);
    if (!selected) return setError('Select a batch to inspect.');
    try {
      const inspection = await create.mutateAsync({
        type,
        itemId: selected.itemId,
        batchId: type === 'INCOMING' ? selected.id : undefined,
        sampledQty: Number(sampledQty),
        notes: notes || undefined,
      });
      onCreated(inspection.inspectionNumber);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="New quality inspection" description="Incoming inspections must reference a supplier batch.">
      <div className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <Field label="Inspection type">
          <Select value={type} onChange={(event) => setType(event.target.value)}>
            <option value="INCOMING">Incoming (supplier batch)</option>
            <option value="IN_PROCESS">In-process</option>
          </Select>
        </Field>
        <Field label="Batch" hint={balances.isLoading ? 'Loading batches…' : 'Batches with an inventory balance are listed.'}>
          <Select value={batchId} onChange={(event) => setBatchId(event.target.value)}>
            <option value="">Select batch</option>
            {batches.map((batch) => (
              <option key={batch.id} value={batch.id}>
                {batch.batchNumber} · {batch.sku} · {batch.status} · {batch.onHand} {batch.uom}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Sampled quantity">
          <Input type="number" min="0.001" step="0.001" value={sampledQty} onChange={(event) => setSampledQty(Number(event.target.value))} />
        </Field>
        <Field label="Notes">
          <Textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={create.isPending} onClick={() => void submit()}>
            Create inspection
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function CompleteInspectionModal({
  id,
  inspection,
  onClose,
  onCompleted,
}: {
  id: string | null;
  inspection: QualityInspection | null;
  onClose: () => void;
  onCompleted: (message: string) => Promise<void> | void;
}) {
  const complete = useCompleteInspection();
  const [status, setStatus] = useState('PASSED');
  const [rejectedQty, setRejectedQty] = useState(0);
  const [notes, setNotes] = useState('');
  const [results, setResults] = useState<ResultRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    setStatus('PASSED');
    setRejectedQty(0);
    setNotes('');
    setResults([]);
    setError(null);
  }, [id]);

  if (!id) return null;

  const submit = async (targetStatus: string) => {
    setError(null);
    try {
      const outcome = await complete.mutateAsync({
        id,
        status: targetStatus,
        rejectedQty: Number(rejectedQty),
        notes: notes || undefined,
        results,
      });
      const batchStatus = outcome.batchStatus ? ` Batch now ${String(outcome.batchStatus).toLowerCase()}.` : '';
      const workOrderStatus = outcome.workOrderStatus ? ` Work order ${String(outcome.workOrderStatus).toLowerCase()}.` : '';
      await onCompleted(`Inspection ${inspection?.inspectionNumber ?? ''} completed as ${targetStatus.toLowerCase()}.${batchStatus}${workOrderStatus}`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Modal open onClose={onClose} title="Complete inspection" description={inspection ? `${inspection.inspectionNumber} · ${inspection.item?.sku}` : undefined} size="lg">
      <div className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Outcome">
            <Select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="PASSED">Passed</option>
              <option value="FAILED">Failed</option>
              <option value="ON_HOLD">On hold</option>
            </Select>
          </Field>
          <Field label="Rejected quantity">
            <Input type="number" min="0" step="0.001" value={rejectedQty} onChange={(event) => setRejectedQty(Number(event.target.value))} />
          </Field>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-bold uppercase tracking-wide text-steel-600">Checklist results</p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                setResults((current) => [...current, { parameter: '', expectedValue: '', actualValue: '', passed: true }])
              }
            >
              <Plus className="h-3.5 w-3.5" /> Add check
            </Button>
          </div>
          {results.length === 0 ? (
            <p className="rounded-lg border border-dashed border-steel-200 p-4 text-center text-xs text-steel-500">
              Optional: record measurable checks for the audit trail.
            </p>
          ) : (
            <div className="space-y-2">
              {results.map((result, index) => (
                <div key={index} className="grid gap-2 rounded-lg border border-steel-100 p-2 sm:grid-cols-[1.2fr_1fr_1fr_auto_auto]">
                  <Input
                    placeholder="Parameter"
                    value={result.parameter}
                    onChange={(event) =>
                      setResults((current) => current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, parameter: event.target.value } : entry)))
                    }
                  />
                  <Input
                    placeholder="Expected"
                    value={result.expectedValue}
                    onChange={(event) =>
                      setResults((current) => current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, expectedValue: event.target.value } : entry)))
                    }
                  />
                  <Input
                    placeholder="Actual"
                    value={result.actualValue}
                    onChange={(event) =>
                      setResults((current) => current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, actualValue: event.target.value } : entry)))
                    }
                  />
                  <label className="flex items-center gap-1.5 text-xs text-steel-600">
                    <input
                      type="checkbox"
                      checked={result.passed}
                      onChange={(event) =>
                        setResults((current) => current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, passed: event.target.checked } : entry)))
                      }
                    />
                    Pass
                  </label>
                  <Button variant="ghost" size="sm" onClick={() => setResults((current) => current.filter((_, entryIndex) => entryIndex !== index))}>
                    ×
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <Field label="Notes">
          <Textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>

        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" loading={complete.isPending} onClick={() => void submit('FAILED')}>
            Fail & hold
          </Button>
          <Button loading={complete.isPending} onClick={() => void submit(status)}>
            Save outcome
          </Button>
        </div>
      </div>
    </Modal>
  );
}
