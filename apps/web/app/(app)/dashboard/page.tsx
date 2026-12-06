'use client';

import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  ClipboardCheck,
  ClipboardList,
  Factory,
  PackageCheck,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import Link from 'next/link';
import { Badge, Card, ErrorState, LoadingBlock, PageHeader, ProgressBar, StatCard, StatusBadge, TableShell, Td, Th } from '@/components/ui';
import { money, relative, titleCase } from '@/lib/format';
import { useExecutive, useLowStock } from '@/lib/queries';

export default function DashboardPage() {
  const executive = useExecutive();
  const lowStock = useLowStock();

  if (executive.isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Overview" title="Command centre" description="Loading operational truth…" />
        <LoadingBlock rows={6} />
      </div>
    );
  }

  if (executive.isError) {
    return <ErrorState message={(executive.error as Error).message} onRetry={() => executive.refetch()} />;
  }

  const dashboard = executive.data?.data;
  if (!dashboard) return null;
  const { kpis, workOrders, qualityByStatus, recentActivity } = dashboard;
  const lowStockItems = lowStock.data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Live operations"
        title="Command centre"
        description="Procurement, inventory, production, quality and dispatch signals in one place. Quantities are derived from the transactional stock ledger."
        actions={
          <div className="flex items-center gap-2">
            <Badge tone="green">Ledger verified</Badge>
            <Link
              href="/analytics"
              className="inline-flex items-center gap-1 text-xs font-semibold text-ember-700 hover:underline"
            >
              Open analytics <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Inventory value"
          value={money(kpis.inventoryValue)}
          hint="On-hand stock at standard cost"
          icon={<PackageCheck className="h-5 w-5" />}
        />
        <StatCard
          label="Open purchase orders"
          value={kpis.openPurchaseOrders}
          hint={`${kpis.pendingApprovals} awaiting approval`}
          icon={<ClipboardList className="h-5 w-5" />}
          tone="blue"
        />
        <StatCard
          label="Low stock items"
          value={kpis.lowStockItems}
          hint="At or below reorder point"
          icon={<AlertTriangle className="h-5 w-5" />}
          tone={kpis.lowStockItems > 0 ? 'red' : 'green'}
        />
        <StatCard
          label="Quality pass rate"
          value={kpis.qualityPassRate === null ? 'No data' : `${kpis.qualityPassRate}%`}
          hint={`${kpis.activeSuppliers} active suppliers`}
          icon={<ShieldCheck className="h-5 w-5" />}
          tone="green"
        />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.35fr_1fr]">
        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-bold text-ink-950">Work order pipeline</h2>
              <p className="text-xs text-steel-500">Live state distribution across the plant</p>
            </div>
            <Factory className="h-5 w-5 text-steel-400" />
          </div>
          <div className="space-y-3">
            {Object.keys(workOrders).length === 0 ? (
              <p className="py-6 text-center text-sm text-steel-500">No work orders yet.</p>
            ) : (
              Object.entries(workOrders).map(([status, count]) => {
                const total = Object.values(workOrders).reduce((sum, value) => sum + value, 0);
                return (
                  <div key={status}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium text-steel-700">{titleCase(status)}</span>
                      <span className="font-semibold text-ink-900">{count}</span>
                    </div>
                    <ProgressBar value={(count / Math.max(total, 1)) * 100} tone="ember" />
                  </div>
                );
              })
            )}
          </div>
          <div className="mt-5 grid gap-2 border-t border-steel-100 pt-4 sm:grid-cols-3">
            {[
              { href: '/production', label: 'Release work order', icon: Factory },
              { href: '/quality', label: 'Inspect batch', icon: ClipboardCheck },
              { href: '/dispatch', label: 'Ship dispatch', icon: Truck },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="flex items-center gap-2 rounded-lg border border-steel-200 bg-steel-50 px-3 py-2 text-xs font-semibold text-steel-700 hover:border-ember-300 hover:bg-ember-50 hover:text-ember-800"
              >
                <item.icon className="h-4 w-4" /> {item.label}
              </Link>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-bold text-ink-950">Quality outcome</h2>
              <p className="text-xs text-steel-500">Inspection status across all types</p>
            </div>
            <ShieldCheck className="h-5 w-5 text-steel-400" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            {Object.entries(qualityByStatus).length === 0 ? (
              <p className="col-span-2 py-6 text-center text-sm text-steel-500">No inspections yet.</p>
            ) : (
              Object.entries(qualityByStatus).map(([status, count]) => (
                <div key={status} className="rounded-xl border border-steel-100 bg-steel-50/60 p-3">
                  <StatusBadge value={status} />
                  <p className="mt-2 text-2xl font-bold text-ink-950">{count}</p>
                </div>
              ))
            )}
          </div>
          <div className="mt-4 rounded-xl bg-ink-950 p-4 text-white">
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/50">Dispatch in last 30 days</p>
            <p className="mt-1 text-3xl font-extrabold">{kpis.dispatchesLast30Days}</p>
            <p className="mt-1 text-xs text-white/50">Completed outbound movements</p>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <div className="flex items-center justify-between border-b border-steel-100 px-5 py-4">
            <div>
              <h2 className="font-bold text-ink-950">Replenishment attention</h2>
              <p className="text-xs text-steel-500">Items at or below reorder point + safety stock</p>
            </div>
            <Link href="/warehouse" className="text-xs font-semibold text-ember-700 hover:underline">
              Warehouse
            </Link>
          </div>
          {lowStock.isLoading ? (
            <LoadingBlock rows={3} />
          ) : lowStockItems.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-steel-500">All items are above their reorder points.</p>
          ) : (
            <TableShell className="min-w-0">
              <thead>
                <tr>
                  <Th>Item</Th>
                  <Th>On hand</Th>
                  <Th>Shortage</Th>
                </tr>
              </thead>
              <tbody>
                {lowStockItems.slice(0, 6).map((item) => (
                  <tr key={item.id}>
                    <Td>
                      <p className="font-mono text-xs font-semibold text-ink-900">{item.sku}</p>
                      <p className="text-xs text-steel-500">{item.name}</p>
                    </Td>
                    <Td>
                      {item.onHand} {item.baseUom}
                    </Td>
                    <Td>
                      <span className="font-semibold text-red-600">
                        {item.shortage} {item.baseUom}
                      </span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableShell>
          )}
        </Card>

        <Card>
          <div className="flex items-center justify-between border-b border-steel-100 px-5 py-4">
            <div>
              <h2 className="font-bold text-ink-950">Recent activity</h2>
              <p className="text-xs text-steel-500">Append-only audit trail</p>
            </div>
            <Activity className="h-5 w-5 text-steel-400" />
          </div>
          <ul className="divide-y divide-steel-100">
            {recentActivity.length === 0 ? (
              <li className="px-5 py-10 text-center text-sm text-steel-500">No activity recorded yet.</li>
            ) : (
              recentActivity.map((entry) => (
                <li key={entry.id} className="flex items-center gap-3 px-5 py-3">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-ember-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink-900">{titleCase(entry.action.replaceAll('.', ' '))}</p>
                    <p className="text-xs text-steel-500">
                      {entry.entityType} · {relative(entry.createdAt)}
                    </p>
                  </div>
                </li>
              ))
            )}
          </ul>
        </Card>
      </div>
    </div>
  );
}
