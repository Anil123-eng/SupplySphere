'use client';

import clsx from 'clsx';
import {
  Activity,
  BadgeCheck,
  BarChart3,
  Boxes,
  ClipboardList,
  Factory,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  ScanLine,
  ShieldCheck,
  Truck,
  Warehouse as WarehouseIcon,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ROLE_LABELS, useAuth } from '@/lib/auth';
import { Logo } from './logo';
import { Badge } from './ui';

const nav = [
  { href: '/dashboard', label: 'Command centre', icon: LayoutDashboard, permission: 'reports.read' },
  { href: '/procurement', label: 'Procurement', icon: ClipboardList, permission: 'po.read' },
  { href: '/suppliers', label: 'Suppliers', icon: BadgeCheck, permission: 'supplier.read' },
  { href: '/warehouse', label: 'Warehouse', icon: WarehouseIcon, permission: 'inventory.read' },
  { href: '/production', label: 'Production', icon: Factory, permission: 'workorder.read' },
  { href: '/quality', label: 'Quality', icon: ShieldCheck, permission: 'quality.read' },
  { href: '/dispatch', label: 'Dispatch', icon: Truck, permission: 'dispatch.read' },
  { href: '/analytics', label: 'Operations analytics', icon: BarChart3, permission: 'reports.read' },
  { href: '/scanner', label: 'Scan & trace', icon: ScanLine, permission: 'inventory.read' },
  { href: '/admin', label: 'Admin & audit', icon: Activity, permission: 'admin.users' },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, isLoading, logout, can } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) router.replace('/login');
  }, [isLoading, router, user]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  if (isLoading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex items-center gap-3 text-steel-500">
          <Boxes className="h-5 w-5 animate-pulse text-ember-500" />
          <span className="text-sm">Loading your workspace…</span>
        </div>
      </div>
    );
  }

  const visibleNav = nav.filter((item) => can(item.permission));
  const initials = user.name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const sidebar = (
    <div className="flex h-full flex-col bg-ink-950 text-white">
      <div className="flex h-20 items-center justify-between px-5">
        <Logo light />
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="mx-5 mb-4 rounded-xl border border-white/10 bg-white/[0.04] p-3">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/40">
          {user.plant?.name ?? user.supplier?.name ?? 'Supply network'}
        </p>
        <div className="mt-2 flex items-center gap-2 text-xs text-white/70">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          System operational
        </div>
      </div>
      <nav aria-label="Primary" className="flex-1 space-y-1 overflow-y-auto px-3 pb-6">
        {visibleNav.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={clsx(
                'group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember-500',
                active
                  ? 'bg-ember-500 text-white shadow-lg shadow-ember-950/20'
                  : 'text-white/60 hover:bg-white/[0.06] hover:text-white',
              )}
            >
              <item.icon className="h-[18px] w-[18px] shrink-0" aria-hidden />
              {item.label}
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-white/10 p-4">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/10 text-xs font-bold text-white">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">{user.name}</p>
            <p className="truncate text-[11px] text-white/40">{ROLE_LABELS[user.role] ?? user.role}</p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="rounded-lg p-2 text-white/50 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember-500"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[264px_1fr]">
      <aside className="sticky top-0 hidden h-screen lg:block">{sidebar}</aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-ink-950/60 backdrop-blur-sm"
            aria-label="Close navigation overlay"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative h-full w-[286px] shadow-float">{sidebar}</div>
        </div>
      ) : null}

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-steel-200/70 bg-steel-50/85 px-4 backdrop-blur-md lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg border border-steel-200 bg-white p-2 text-steel-600 shadow-sm"
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>
          <Logo compact />
          <Badge tone="green">Live</Badge>
        </header>
        <main id="main-content" className="mx-auto w-full max-w-[1600px] p-4 sm:p-6 lg:p-8">
          {children}
        </main>
        <footer className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 pb-8 text-[11px] text-steel-400 sm:px-6 lg:px-8">
          <span className="flex items-center gap-1.5">
            <PackageCheck className="h-3.5 w-3.5" /> SupplySphere v1.0 · transactional inventory ledger
          </span>
          <span className="flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5" /> API v1 · request-correlated
          </span>
        </footer>
      </div>
    </div>
  );
}
