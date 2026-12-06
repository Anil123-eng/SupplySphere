'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './ui';

export function Pagination({
  page,
  totalPages,
  total,
  onPage,
}: {
  page: number;
  totalPages: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-steel-100 px-4 py-3 text-xs text-steel-500">
      <span>
        Page <strong className="text-ink-900">{page}</strong> of{' '}
        <strong className="text-ink-900">{Math.max(totalPages, 1)}</strong> · {total} records
      </span>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="h-3.5 w-3.5" /> Previous
        </Button>
        <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder ?? 'Search…'}
      className="w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm text-ink-900 shadow-sm outline-none transition placeholder:text-steel-400 focus:border-ember-500 focus:ring-2 focus:ring-ember-100 sm:w-64"
    />
  );
}
