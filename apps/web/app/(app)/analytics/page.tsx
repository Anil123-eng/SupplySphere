'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, BarChart3, CalendarClock, Factory, Search, ShieldCheck, Truck } from 'lucide-react';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, ProgressBar, Select, StatCard, TableShell, Td, Th } from '@/components/ui';
import { money, percentage, quantity, titleCase } from '@/lib/format';
import { useAnalyticsReport, usePlanningSnapshot } from '@/lib/queries';

type ReportKey = 'supplier-performance' | 'inventory-aging' | 'production-yield' | 'order-fulfillment' | 'downtime';

const REPORTS: Array<{ key: ReportKey; label: string; icon: typeof BarChart3 }> = [
  { key: 'supplier-performance', label: 'Supplier performance', icon: ShieldCheck },
  { key: 'inventory-aging', label: 'Inventory aging', icon: CalendarClock },
  { key: 'production-yield', label: 'Production yield', icon: Factory },
  { key: 'order-fulfillment', label: 'Order fulfilment', icon: Truck },
  { key: 'downtime', label: 'Downtime', icon: AlertTriangle },
];

export default function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<ReportKey>('supplier-performance');
  const [horizon, setHorizon] = useState(30);

  const analytics = useAnalyticsReport(report, days);
  const planning = usePlanningSnapshot(horizon);

  const body = analytics.data?.data as
    | { generatedAt?: string; filters?: Record<string, unknown>; summary?: Record<string, unknown>; rows?: Array<Record<string, unknown>> }
    | undefined;
  const summary = body?.summary ?? {};
  const rows = body?.rows ?? [];

  const plan = planning.data?.data as
    | {
        input?: { horizonDays?: number; items?: unknown[] };
        result?: {
          summary?: { plannedOrderCount: number; shortageCount: number; plannedOrderValue: number; overloadedWeeks: number; totalItems: number };
          plannedOrders?: Array<{ itemId: string; sku: string; quantity: number; releaseInDays: number; dueInDays: number; expectedCost: number; reason: string }>;
          shortages?: Array<{ sku: string; day: number; quantity: number; reason: string; severity: string }>;
          assumptions?: string[];
          warnings?: string[];
        };
      }
    | undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Decision support"
        title="Operations analytics"
        description="Read-only analytics served by the Python service and deterministic MRP planning. Assumptions, shortages and capacity overloads are always explicit."
        actions={
          <div className="flex items-center gap-2">
            <span className="text-xs text-steel-500">Window</span>
            <Select value={days} onChange={(event) => setDays(Number(event.target.value))} className="w-32">
              {[7, 30, 90, 180, 365].map((value) => (
                <option key={value} value={value}>
                  {value} days
                </option>
              ))}
            </Select>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Supplier average score" value={summary.averageScore !== undefined ? `${summary.averageScore}%` : '—'} icon={<ShieldCheck className="h-5 w-5" />} tone="green" />
        <StatCard label="Total spend" value={summary.totalSpend !== undefined ? money(Number(summary.totalSpend)) : '—'} tone="blue" />
        <StatCard
          label="Production yield"
          value={summary.yieldPercent !== undefined ? percentage(Number(summary.yieldPercent)) : '—'}
          icon={<Factory className="h-5 w-5" />}
        />
        <StatCard
          label="Downtime"
          value={summary.totalHours !== undefined ? `${summary.totalHours} h` : '—'}
          icon={<AlertTriangle className="h-5 w-5" />}
          tone="amber"
        />
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-steel-100 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1 rounded-lg border border-steel-200 bg-steel-50 p-1">
            {REPORTS.map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => setReport(entry.key)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  report === entry.key ? 'bg-white text-ink-900 shadow-sm' : 'text-steel-500 hover:text-ink-900'
                }`}
              >
                <entry.icon className="h-3.5 w-3.5" /> {entry.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-steel-500">Generated {body?.generatedAt ? new Date(body.generatedAt).toLocaleString() : '—'}</span>
        </div>

        {analytics.isLoading ? (
          <LoadingBlock rows={6} />
        ) : analytics.isError ? (
          <ErrorState message={(analytics.error as Error).message} onRetry={() => analytics.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<BarChart3 className="h-6 w-6" />}
            title="No analytics rows"
            description="There is no data in the selected window, or the analytics service is not reachable."
          />
        ) : (
          <>
            <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
              {Object.entries(summary)
                .filter(([, value]) => typeof value === 'number' || typeof value === 'string')
                .slice(0, 8)
                .map(([key, value]) => (
                  <div key={key} className="rounded-xl border border-steel-100 bg-steel-50/60 p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">{titleCase(key)}</p>
                    <p className="mt-1 text-lg font-bold text-ink-950">
                      {typeof value === 'number' && /percent|rate/i.test(key)
                        ? percentage(value)
                        : typeof value === 'number' && /spend|value/i.test(key)
                          ? money(value)
                          : String(value)}
                    </p>
                  </div>
                ))}
            </div>
            <AnalyticsRows rows={rows} report={report} />
          </>
        )}
      </Card>

      <Card>
        <div className="flex flex-col gap-3 border-b border-steel-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-bold text-ink-950">Material requirements planning</h2>
            <p className="text-xs text-steel-500">Deterministic daily-bucket MRP with BOM explosion, safety stock and lead-time expedites.</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-steel-500">Horizon</span>
            <Select value={horizon} onChange={(event) => setHorizon(Number(event.target.value))} className="w-28">
              {[14, 30, 60, 90].map((value) => (
                <option key={value} value={value}>
                  {value} days
                </option>
              ))}
            </Select>
            <Button variant="secondary" size="sm" onClick={() => planning.refetch()} loading={planning.isFetching}>
              <Search className="h-3.5 w-3.5" /> Run
            </Button>
          </div>
        </div>

        {planning.isLoading ? (
          <LoadingBlock rows={5} />
        ) : planning.isError ? (
          <ErrorState message={(planning.error as Error).message} onRetry={() => planning.refetch()} />
        ) : plan?.result ? (
          <div className="space-y-5 p-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[
                ['Items evaluated', plan.result.summary?.totalItems ?? 0],
                ['Planned orders', plan.result.summary?.plannedOrderCount ?? 0],
                ['Expedite shortages', plan.result.summary?.shortageCount ?? 0],
                ['Overloaded weeks', plan.result.summary?.overloadedWeeks ?? 0],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-steel-100 bg-steel-50/60 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">{label}</p>
                  <p className="mt-1 text-xl font-bold text-ink-950">{String(value)}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-4 xl:grid-cols-2">
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-steel-600">Planned orders</p>
                {plan.result.plannedOrders && plan.result.plannedOrders.length > 0 ? (
                  <TableShell className="min-w-0">
                    <thead>
                      <tr>
                        <Th>SKU</Th>
                        <Th className="text-right">Quantity</Th>
                        <Th className="text-right">Release</Th>
                        <Th className="text-right">Due</Th>
                        <Th className="text-right">Value</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.result.plannedOrders.slice(0, 10).map((order, index) => (
                        <tr key={`${order.itemId}-${index}`}>
                          <Td className="font-mono text-xs">{order.sku}</Td>
                          <Td className="text-right">{quantity(order.quantity)}</Td>
                          <Td className="text-right text-xs">{order.releaseInDays}d</Td>
                          <Td className="text-right text-xs">{order.dueInDays}d</Td>
                          <Td className="text-right">{money(order.expectedCost)}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </TableShell>
                ) : (
                  <p className="rounded-lg border border-dashed border-steel-200 p-4 text-center text-xs text-steel-500">No planned orders required.</p>
                )}
              </div>

              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-steel-600">Shortages & warnings</p>
                {plan.result.shortages && plan.result.shortages.length > 0 ? (
                  <div className="space-y-2">
                    {plan.result.shortages.slice(0, 6).map((shortage, index) => (
                      <div key={index} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-ink-900">{shortage.sku}</span>
                          <Badge tone={shortage.severity === 'HIGH' ? 'red' : 'amber'}>{shortage.severity}</Badge>
                        </div>
                        <p className="mt-1 text-steel-600">{shortage.reason}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-dashed border-steel-200 p-4 text-center text-xs text-steel-500">No expedite shortages.</p>
                )}
                {plan.result.warnings && plan.result.warnings.length > 0 ? (
                  <ul className="mt-3 space-y-1 text-[11px] text-steel-500">
                    {plan.result.warnings.slice(0, 5).map((warning, index) => (
                      <li key={index}>• {warning}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>

            {plan.result.assumptions && plan.result.assumptions.length > 0 ? (
              <div className="rounded-xl bg-ink-950 p-4 text-white">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/50">Planning assumptions</p>
                <ul className="mt-2 grid gap-1 text-xs text-white/70 sm:grid-cols-2">
                  {plan.result.assumptions.map((assumption, index) => (
                    <li key={index}>• {assumption}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <EmptyState title="MRP has not run" description="Select a horizon and run the planning snapshot." />
        )}
      </Card>

      <p className="text-center text-[11px] text-steel-400">
        Analytics is read-only. Planning writes no inventory; accepted planned orders are raised through{' '}
        <Link href="/procurement" className="font-semibold text-ember-700 hover:underline">
          procurement
        </Link>{' '}
        so approval and stock controls still apply.
      </p>
    </div>
  );
}

function AnalyticsRows({ rows, report }: { rows: Array<Record<string, unknown>>; report: ReportKey }) {
  const columns = Object.keys(rows[0] ?? {}).filter((key) => key !== 'id').slice(0, 8);
  return (
    <TableShell>
      <thead>
        <tr>
          {columns.map((column) => (
            <Th key={column}>{titleCase(column)}</Th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, 50).map((row, index) => (
          <tr key={index}>
            {columns.map((column) => (
              <Td key={column} className="whitespace-nowrap">
                {formatCell(row[column], column, report)}
              </Td>
            ))}
          </tr>
        ))}
      </tbody>
    </TableShell>
  );
}

function formatCell(value: unknown, column: string, report: ReportKey) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (/percent/i.test(column)) return percentage(value);
    if (/value|spend|cost/i.test(column)) return money(value);
    return quantity(value);
  }
  if (column === 'bucket' && report === 'inventory-aging') return <Badge tone="blue">{String(value)}</Badge>;
  if (column === 'status') return <Badge tone="slate">{titleCase(String(value))}</Badge>;
  return String(value);
}
