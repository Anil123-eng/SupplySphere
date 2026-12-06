'use client';

import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  Activity,
  Download,
  FileUp,
  Plus,
  RefreshCw,
  ScrollText,
  Settings2,
  Users,
  Webhook,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, LoadingBlock, Modal, Notice, PageHeader, Select, StatusBadge, TableShell, Td, Th } from '@/components/ui';
import { Pagination, SearchInput } from '@/components/pagination';
import { dateTime, money, titleCase } from '@/lib/format';
import {
  useApprovalLimits,
  useAuditLogs,
  useCreateUser,
  useExportCsv,
  useImportItems,
  useIntegrationJobs,
  useRetryJob,
  useSuppliers,
  useUpdateUser,
  useUpsertApprovalLimit,
  useUsers,
  useWarehouses,
  useWebhookEvents,
} from '@/lib/queries';

type Tab = 'users' | 'limits' | 'audit' | 'webhooks' | 'jobs' | 'data';

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  department?: string | null;
  lastLoginAt?: string | null;
  warehouseAccess?: Array<{ warehouseId: string }>;
}

export default function AdminPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('users');

  const tabs: Array<{ key: Tab; label: string; icon: typeof Users }> = [
    { key: 'users', label: 'Users & roles', icon: Users },
    { key: 'limits', label: 'Approval limits', icon: Settings2 },
    { key: 'audit', label: 'Audit log', icon: ScrollText },
    { key: 'webhooks', label: 'Webhooks', icon: Webhook },
    { key: 'jobs', label: 'Integration jobs', icon: Activity },
    { key: 'data', label: 'Import & export', icon: FileUp },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Governance"
        title="Administration"
        description="Role-based access, approval thresholds, the append-only audit trail, webhook receipts and integration job monitoring."
      />

      <div className="flex flex-wrap gap-1 rounded-lg border border-steel-200 bg-steel-50 p-1">
        {tabs.map((entry) => (
          <button
            key={entry.key}
            type="button"
            onClick={() => setTab(entry.key)}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
              tab === entry.key ? 'bg-white text-ink-900 shadow-sm' : 'text-steel-500 hover:text-ink-900'
            }`}
          >
            <entry.icon className="h-3.5 w-3.5" /> {entry.label}
          </button>
        ))}
      </div>

      {tab === 'users' && can('admin.users') ? <UsersPanel /> : null}
      {tab === 'limits' && can('admin.users') ? <LimitsPanel /> : null}
      {tab === 'audit' && can('audit.read') ? <AuditPanel /> : null}
      {tab === 'webhooks' && can('admin.jobs') ? <WebhooksPanel /> : null}
      {tab === 'jobs' && can('admin.jobs') ? <JobsPanel /> : null}
      {tab === 'data' && can('reports.read') ? <DataPanel /> : null}

      {((tab === 'users' || tab === 'limits') && !can('admin.users')) ||
      (tab === 'audit' && !can('audit.read')) ||
      ((tab === 'webhooks' || tab === 'jobs') && !can('admin.jobs')) ||
      (tab === 'data' && !can('reports.read')) ? (
        <EmptyState title="Not authorised" description="Your role does not include access to this administrative area." />
      ) : null}
    </div>
  );
}

function UsersPanel() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const users = useUsers({ page, pageSize: 15, search: search || undefined });
  const update = useUpdateUser();
  const warehouses = useWarehouses();

  useEffect(() => setPage(1), [search]);

  const rows = (users.data?.data ?? []) as unknown as UserRow[];
  const meta = users.data?.meta;
  const warehouseNames = new Map((warehouses.data?.data ?? []).map((warehouse) => [warehouse.id, warehouse.code]));

  return (
    <Card>
      <div className="flex flex-col gap-3 border-b border-steel-100 p-4 sm:flex-row sm:items-center sm:justify-between">
        <SearchInput value={search} onChange={setSearch} placeholder="Search users…" />
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> New user
        </Button>
      </div>
      {notice ? <div className="p-4 pb-0"><Notice tone="success">{notice}</Notice></div> : null}
      {users.isLoading ? (
        <LoadingBlock rows={5} />
      ) : users.isError ? (
        <ErrorState message={(users.error as Error).message} onRetry={() => users.refetch()} />
      ) : (
        <>
          <TableShell>
            <thead>
              <tr>
                <Th>User</Th>
                <Th>Role</Th>
                <Th>Department</Th>
                <Th>Warehouse scope</Th>
                <Th>Status</Th>
                <Th>Last login</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {rows.map((user) => (
                <tr key={user.id}>
                  <Td>
                    <p className="text-sm font-semibold text-ink-900">{user.name}</p>
                    <p className="text-xs text-steel-500">{user.email}</p>
                  </Td>
                  <Td>
                    <Badge tone="blue">{titleCase(user.role)}</Badge>
                  </Td>
                  <Td className="text-xs">{user.department ?? '—'}</Td>
                  <Td className="text-xs">
                    {(user.warehouseAccess ?? []).map((access) => warehouseNames.get(access.warehouseId) ?? access.warehouseId.slice(0, 8)).join(', ') || 'Plant-wide'}
                  </Td>
                  <Td>
                    <Badge tone={user.isActive ? 'green' : 'red'}>{user.isActive ? 'Active' : 'Disabled'}</Badge>
                  </Td>
                  <Td className="text-xs text-steel-500">{dateTime(user.lastLoginAt)}</Td>
                  <Td className="text-right">
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={update.isPending && update.variables?.id === user.id}
                      onClick={async () => {
                        await update.mutateAsync({ id: user.id, isActive: !user.isActive });
                        setNotice(`User ${user.email} ${user.isActive ? 'disabled' : 'enabled'}.`);
                        void users.refetch();
                      }}
                    >
                      {user.isActive ? 'Disable' : 'Enable'}
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableShell>
          {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /> : null}
        </>
      )}
      <CreateUserModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        warehouses={warehouses.data?.data ?? []}
        onCreated={(email) => {
          setCreateOpen(false);
          setNotice(`User ${email} created.`);
          void users.refetch();
        }}
      />
    </Card>
  );
}

function CreateUserModal({
  open,
  onClose,
  warehouses,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  warehouses: Array<{ id: string; code: string; name: string; plantId: string }>;
  onCreated: (email: string) => void;
}) {
  const create = useCreateUser();
  const suppliers = useSuppliers({ pageSize: 100 });
  const [error, setError] = useState<string | null>(null);
  const [selectedWarehouses, setSelectedWarehouses] = useState<string[]>([]);
  const { register, handleSubmit, watch, reset, formState } = useForm({
    defaultValues: {
      email: '',
      name: '',
      password: '',
      role: 'WAREHOUSE_OPERATOR',
      plantId: '',
      supplierId: '',
      department: '',
    },
  });
  const role = watch('role');
  const isSupplier = role === 'SUPPLIER';

  useEffect(() => {
    if (!open) return;
    reset({
      email: '',
      name: '',
      password: '',
      role: 'WAREHOUSE_OPERATOR',
      plantId: '',
      supplierId: '',
      department: '',
    });
    setSelectedWarehouses([]);
    setError(null);
  }, [open, reset]);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      await create.mutateAsync({
        ...values,
        plantId: isSupplier ? undefined : values.plantId,
        supplierId: isSupplier ? values.supplierId : undefined,
        warehouseIds: selectedWarehouses,
      });
      onCreated(values.email);
    } catch (err) {
      setError((err as Error).message);
    }
  });

  return (
    <Modal open={open} onClose={onClose} title="New user" description="Supplier users must be bound to a supplier; internal users must be bound to a plant." size="lg">
      <form onSubmit={onSubmit} className="space-y-4">
        {error ? <Notice>{error}</Notice> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name">
            <Input {...register('name', { required: true, minLength: 2 })} />
          </Field>
          <Field label="Email">
            <Input type="email" {...register('email', { required: true })} />
          </Field>
          <Field label="Temporary password" hint="Minimum 12 characters; the user should rotate it.">
            <Input type="password" {...register('password', { required: true, minLength: 12 })} />
          </Field>
          <Field label="Role">
            <Select {...register('role')}>
              {['SUPER_ADMIN', 'PROCUREMENT_OFFICER', 'SUPPLIER', 'WAREHOUSE_OPERATOR', 'PRODUCTION_PLANNER', 'QUALITY_INSPECTOR', 'FINANCE_OFFICER'].map((value) => (
                <option key={value} value={value}>
                  {titleCase(value)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Department">
            <Input {...register('department')} />
          </Field>
          {isSupplier ? (
            <Field label="Supplier">
              <Select {...register('supplierId', { required: true })}>
                <option value="">Select supplier</option>
                {(suppliers.data?.data ?? []).map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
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
          )}
        </div>
        <Field label="Warehouse access" hint="Leave empty for plant-wide access (non-supplier roles only).">
          <div className="grid gap-2 sm:grid-cols-2">
            {warehouses.map((warehouse) => (
              <label key={warehouse.id} className="flex items-center gap-2 rounded-lg border border-steel-200 px-3 py-2 text-xs text-steel-700">
                <input
                  type="checkbox"
                  checked={selectedWarehouses.includes(warehouse.id)}
                  onChange={(event) =>
                    setSelectedWarehouses((current) =>
                      event.target.checked ? [...current, warehouse.id] : current.filter((id) => id !== warehouse.id),
                    )
                  }
                />
                {warehouse.code} — {warehouse.name}
              </label>
            ))}
          </div>
        </Field>
        <div className="flex justify-end gap-2 border-t border-steel-100 pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={formState.isSubmitting || create.isPending}>
            Create user
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function LimitsPanel() {
  const limits = useApprovalLimits();
  const upsert = useUpsertApprovalLimit();
  const [notice, setNotice] = useState<string | null>(null);
  const [role, setRole] = useState('PROCUREMENT_OFFICER');
  const [maxAmount, setMaxAmount] = useState(25000);

  const rows = (limits.data?.data ?? []) as unknown as Array<{ id: string; role: string; maxAmount: string; currency: string; plant?: { code: string } | null }>;

  return (
    <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
      <Card>
        <div className="border-b border-steel-100 p-4">
          <h2 className="font-bold text-ink-950">Configured approval thresholds</h2>
          <p className="text-xs text-steel-500">Purchase orders above a role's limit are refused at approval.</p>
        </div>
        {notice ? <div className="p-4 pb-0"><Notice tone="success">{notice}</Notice></div> : null}
        {limits.isLoading ? (
          <LoadingBlock rows={4} />
        ) : rows.length === 0 ? (
          <EmptyState title="No approval limits" description="Configure a limit for each approving role." />
        ) : (
          <TableShell>
            <thead>
              <tr>
                <Th>Role</Th>
                <Th>Scope</Th>
                <Th className="text-right">Maximum amount</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((limit) => (
                <tr key={limit.id}>
                  <Td>
                    <Badge tone="blue">{titleCase(limit.role)}</Badge>
                  </Td>
                  <Td className="text-xs">{limit.plant?.code ?? 'Global default'}</Td>
                  <Td className="text-right font-semibold">{money(limit.maxAmount, limit.currency)}</Td>
                </tr>
              ))}
            </tbody>
          </TableShell>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="font-bold text-ink-950">Set a limit</h2>
        <p className="text-xs text-steel-500">Upserts the global limit for the selected role.</p>
        <div className="mt-4 space-y-4">
          <Field label="Role">
            <Select value={role} onChange={(event) => setRole(event.target.value)}>
              {['PROCUREMENT_OFFICER', 'FINANCE_OFFICER', 'PRODUCTION_PLANNER'].map((value) => (
                <option key={value} value={value}>
                  {titleCase(value)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Maximum amount (USD)">
            <Input type="number" min="0" step="100" value={maxAmount} onChange={(event) => setMaxAmount(Number(event.target.value))} />
          </Field>
          <Button
            className="w-full"
            loading={upsert.isPending}
            onClick={async () => {
              await upsert.mutateAsync({ role, maxAmount, currency: 'USD' });
              setNotice(`Approval limit for ${titleCase(role)} set to ${money(maxAmount)}.`);
              void limits.refetch();
            }}
          >
            Save approval limit
          </Button>
        </div>
      </Card>
    </div>
  );
}

function AuditPanel() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const logs = useAuditLogs({ page, pageSize: 20, action: search || undefined });
  const rows = (logs.data?.data ?? []) as unknown as Array<{
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    actorId?: string | null;
    createdAt: string;
    requestId?: string | null;
  }>;
  const meta = logs.data?.meta;

  useEffect(() => setPage(1), [search]);

  return (
    <Card>
      <div className="flex flex-col gap-3 border-b border-steel-100 p-4 sm:flex-row sm:items-center sm:justify-between">
        <SearchInput value={search} onChange={setSearch} placeholder="Filter by action…" />
        <span className="text-xs text-steel-500">Append-only. No update or delete endpoint exists.</span>
      </div>
      {logs.isLoading ? (
        <LoadingBlock rows={6} />
      ) : logs.isError ? (
        <ErrorState message={(logs.error as Error).message} onRetry={() => logs.refetch()} />
      ) : (
        <>
          <TableShell>
            <thead>
              <tr>
                <Th>Timestamp</Th>
                <Th>Action</Th>
                <Th>Entity</Th>
                <Th>Actor</Th>
                <Th>Request</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((log) => (
                <tr key={log.id}>
                  <Td className="whitespace-nowrap text-xs text-steel-500">{dateTime(log.createdAt)}</Td>
                  <Td>
                    <p className="text-sm font-medium text-ink-900">{titleCase(log.action.replaceAll('.', ' '))}</p>
                    <p className="font-mono text-[10px] text-steel-400">{log.action}</p>
                  </Td>
                  <Td>
                    <p className="text-xs">{log.entityType}</p>
                    <p className="font-mono text-[10px] text-steel-400">{log.entityId.slice(0, 8)}…</p>
                  </Td>
                  <Td className="font-mono text-[10px] text-steel-500">{log.actorId?.slice(0, 8) ?? 'system'}</Td>
                  <Td className="font-mono text-[10px] text-steel-500">{log.requestId?.slice(0, 8) ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </TableShell>
          {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /> : null}
        </>
      )}
    </Card>
  );
}

function WebhooksPanel() {
  const [page, setPage] = useState(1);
  const events = useWebhookEvents({ page, pageSize: 20 });
  const rows = (events.data?.data ?? []) as unknown as Array<{
    id: string;
    source: string;
    eventType: string;
    signatureValid: boolean;
    processedAt?: string | null;
    receivedAt?: string | null;
    createdAt: string;
    error?: string | null;
  }>;
  const meta = events.data?.meta;

  return (
    <Card>
      <div className="border-b border-steel-100 p-4">
        <h2 className="font-bold text-ink-950">Webhook receipts</h2>
        <p className="text-xs text-steel-500">Raw-body HMAC signatures are verified before any processing.</p>
      </div>
      {events.isLoading ? (
        <LoadingBlock rows={5} />
      ) : events.isError ? (
        <ErrorState message={(events.error as Error).message} onRetry={() => events.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Webhook className="h-6 w-6" />} title="No webhook events" description="Signed partner webhooks will appear here." />
      ) : (
        <>
          <TableShell>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Source</Th>
                <Th>Event</Th>
                <Th>Signature</Th>
                <Th>Processed</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((event) => (
                <tr key={event.id}>
                  <Td className="whitespace-nowrap text-xs text-steel-500">{dateTime(event.createdAt)}</Td>
                  <Td className="text-xs">{event.source}</Td>
                  <Td className="text-xs">{event.eventType}</Td>
                  <Td>
                    <Badge tone={event.signatureValid ? 'green' : 'red'}>{event.signatureValid ? 'Valid' : 'Invalid'}</Badge>
                  </Td>
                  <Td className="text-xs">{event.processedAt ? dateTime(event.processedAt) : event.error ?? 'Pending'}</Td>
                </tr>
              ))}
            </tbody>
          </TableShell>
          {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} onPage={setPage} /> : null}
        </>
      )}
    </Card>
  );
}

function JobsPanel() {
  const [page, setPage] = useState(1);
  const jobs = useIntegrationJobs({ page, pageSize: 20 });
  const retry = useRetryJob();
  const rows = jobs.data?.data ?? [];
  const meta = jobs.data?.meta;

  return (
    <Card>
      <div className="border-b border-steel-100 p-4">
        <h2 className="font-bold text-ink-950">Integration jobs</h2>
        <p className="text-xs text-steel-500">Idempotent external jobs with bounded retries. Failures are visible and replayable.</p>
      </div>
      {jobs.isLoading ? (
        <LoadingBlock rows={5} />
      ) : jobs.isError ? (
        <ErrorState message={(jobs.error as Error).message} onRetry={() => jobs.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Activity className="h-6 w-6" />} title="No integration jobs" description="Supplier syncs and shipping label jobs appear here." />
      ) : (
        <>
          <TableShell>
            <thead>
              <tr>
                <Th>Job</Th>
                <Th>Status</Th>
                <Th>Attempts</Th>
                <Th>Created</Th>
                <Th>Error</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {rows.map((job) => (
                <tr key={job.id}>
                  <Td>
                    <p className="text-sm font-medium text-ink-900">{titleCase(job.name.replaceAll('.', ' '))}</p>
                    <p className="font-mono text-[10px] text-steel-400">{job.id.slice(0, 8)}…</p>
                  </Td>
                  <Td>
                    <StatusBadge value={job.status} />
                  </Td>
                  <Td className="text-xs">
                    {job.attempts} / {job.maxAttempts}
                  </Td>
                  <Td className="text-xs text-steel-500">{dateTime(job.createdAt)}</Td>
                  <Td className="max-w-xs truncate text-xs text-red-600">{job.error ?? '—'}</Td>
                  <Td className="text-right">
                    {['FAILED', 'RETRYING', 'QUEUED'].includes(job.status) ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={retry.isPending && retry.variables?.id === job.id}
                        onClick={async () => {
                          await retry.mutateAsync({ id: job.id });
                          void jobs.refetch();
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Retry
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
  );
}

function DataPanel() {
  const exportCsv = useExportCsv();
  const importItems = useImportItems();
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <Card className="p-5">
        <h2 className="font-bold text-ink-950">CSV exports</h2>
        <p className="mt-1 text-sm text-steel-500">Export operational data for reconciliation or hand-off.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {(['items', 'suppliers', 'inventory', 'purchase-orders'] as const).map((type) => (
            <Button
              key={type}
              variant="secondary"
              size="sm"
              loading={exportCsv.isPending && exportCsv.variables?.type === type}
              onClick={() => exportCsv.mutate({ type })}
            >
              <Download className="h-3.5 w-3.5" /> {titleCase(type)}
            </Button>
          ))}
        </div>
        {exportCsv.isError ? <div className="mt-3"><Notice>{(exportCsv.error as Error).message}</Notice></div> : null}
      </Card>

      <Card className="p-5">
        <h2 className="font-bold text-ink-950">Item master CSV import</h2>
        <p className="mt-1 text-sm text-steel-500">
          Headers: sku,name,type,baseUom,standardCost,reorderPoint,safetyStock,leadTimeDays,requiresInspection. Validation is all-or-nothing.
        </p>
        <textarea
          value={csv}
          onChange={(event) => setCsv(event.target.value)}
          rows={8}
          className="mt-3 w-full rounded-lg border border-steel-200 bg-white p-3 font-mono text-xs text-ink-900 outline-none focus:border-ember-500 focus:ring-2 focus:ring-ember-100"
          placeholder={'sku,name,type,baseUom,standardCost,reorderPoint,safetyStock,leadTimeDays,requiresInspection\nRAW-NEW-01,New Raw Material,RAW_MATERIAL,KG,2.5,100,20,5,false'}
        />
        {error ? <div className="mt-3"><Notice>{error}</Notice></div> : null}
        {result ? <div className="mt-3"><Notice tone="success">{result}</Notice></div> : null}
        <div className="mt-3 flex justify-end">
          <Button
            size="sm"
            loading={importItems.isPending}
            disabled={!csv.trim()}
            onClick={async () => {
              setError(null);
              setResult(null);
              try {
                const outcome = await importItems.mutateAsync({ csv });
                setResult(`Imported ${outcome.created ?? 0} created, ${outcome.updated ?? 0} updated (${outcome.total ?? 0} rows).`);
                setCsv('');
              } catch (err) {
                setError((err as Error).message);
              }
            }}
          >
            <FileUp className="h-3.5 w-3.5" /> Import items
          </Button>
        </div>
      </Card>
    </div>
  );
}
