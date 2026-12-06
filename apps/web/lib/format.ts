import { format, formatDistanceToNow } from 'date-fns';

export function money(value: string | number | null | undefined, currency = 'USD') {
  const amount = Number(value ?? 0);
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function quantity(value: string | number | null | undefined, uom?: string) {
  const amount = Number(value ?? 0);
  const formatted = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(
    Number.isFinite(amount) ? amount : 0,
  );
  return uom ? `${formatted} ${uom}` : formatted;
}

export function date(value: string | Date | null | undefined) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, 'dd MMM yyyy');
}

export function dateTime(value: string | Date | null | undefined) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return format(parsed, 'dd MMM yyyy, HH:mm');
}

export function relative(value: string | Date | null | undefined) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return formatDistanceToNow(parsed, { addSuffix: true });
}

export function titleCase(value: string | null | undefined) {
  if (!value) return '—';
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function statusTone(status: string | null | undefined): string {
  const value = (status ?? '').toUpperCase();
  if (['PASSED', 'APPROVED', 'AVAILABLE', 'DISPATCH_READY', 'RECEIVED', 'SUCCEEDED', 'HEALTHY'].includes(value)) {
    return 'green';
  }
  if (['PENDING', 'PENDING_APPROVAL', 'DRAFT', 'QUEUED', 'RETRYING', 'QUARANTINE', 'ON_HOLD'].includes(value)) {
    return 'amber';
  }
  if (['FAILED', 'REJECTED', 'CANCELLED', 'HOLD', 'BLOCKED', 'ATTENTION_REQUIRED'].includes(value)) {
    return 'red';
  }
  if (['IN_PROGRESS', 'RUNNING', 'RELEASED', 'PICKED', 'PARTIALLY_RECEIVED', 'RESERVED'].includes(value)) {
    return 'blue';
  }
  return 'slate';
}

export function percentage(value: string | number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return `${Number(value).toFixed(1)}%`;
}
