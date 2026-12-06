'use client';

import { useState } from 'react';
import { Camera, ScanLine, Search } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Field, Input, Notice, PageHeader, StatusBadge, TableShell, Td, Th } from '@/components/ui';
import { quantity, titleCase } from '@/lib/format';
import { useScanBarcode } from '@/lib/queries';

export default function ScannerPage() {
  const scan = useScanBarcode();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const result = scan.data?.data as
    | {
        type: 'ITEM' | 'BATCH' | 'DISPATCH';
        item?: { id: string; sku: string; name: string; type: string; baseUom: string; reorderPoint: string; safetyStock: string };
        batch?: {
          id: string;
          batchNumber: string;
          status: string;
          item?: { sku: string; name: string; baseUom: string };
          supplier?: { name: string };
          balances?: Array<{ id: string; warehouseId: string; onHandQuantity: string; reservedQuantity: string; binId: string }>;
        };
        dispatch?: { id: string; dispatchNumber: string; status: string; carrier?: string | null; lines?: Array<{ id: string; quantity: string; item?: { sku: string }; batch?: { batchNumber: string } }> };
      }
    | undefined;

  const submit = async () => {
    setError(null);
    if (!code.trim()) return setError('Enter or scan a barcode.');
    try {
      await scan.mutateAsync(code.trim());
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Traceability"
        title="Scan & trace"
        description="Scan a SupplySphere barcode (SS:ITEM:<id>, SS:BATCH:<id>, SS:DISPATCH:<id>), an item SKU or a supplier batch number."
      />

      <Card className="p-5">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <Field label="Barcode, SKU or batch number" className="flex-1" htmlFor="scan-code">
            <Input
              id="scan-code"
              autoFocus
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="SS:BATCH:… or BOLT-2026-001"
            />
          </Field>
          <Button type="submit" loading={scan.isPending}>
            <ScanLine className="h-4 w-4" /> Scan
          </Button>
        </form>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-steel-500">
          <Camera className="h-3.5 w-3.5" />
          Hardware scanners act as keyboards. Focus the field and scan; the reader submits the code automatically.
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {['BOLT-2026-001', 'RAW-ALUM-6061', 'FIN-FRAME-700C'].map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => setCode(sample)}
              className="rounded-full border border-steel-200 bg-white px-3 py-1 font-mono text-[11px] text-steel-600 hover:border-ember-300 hover:text-ember-700"
            >
              {sample}
            </button>
          ))}
        </div>
        {error ? <div className="mt-4"><Notice>{error}</Notice></div> : null}
      </Card>

      {scan.isSuccess && result ? (
        <Card className="p-5">
          <div className="mb-4 flex items-center gap-2">
            <Badge tone="blue">{result.type}</Badge>
            <span className="text-xs text-steel-500">Resolved {scan.data?.data ? 'successfully' : ''}</span>
          </div>

          {result.type === 'ITEM' && result.item ? (
            <div className="space-y-3">
              <div>
                <p className="text-lg font-bold text-ink-950">{result.item.name}</p>
                <p className="font-mono text-xs text-steel-500">{result.item.sku}</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Info label="Type" value={titleCase(result.item.type)} />
                <Info label="Base UoM" value={result.item.baseUom} />
                <Info label="Reorder point" value={quantity(result.item.reorderPoint, result.item.baseUom)} />
              </div>
            </div>
          ) : null}

          {result.type === 'BATCH' && result.batch ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-mono text-lg font-bold text-ink-950">{result.batch.batchNumber}</p>
                <StatusBadge value={result.batch.status} />
                <span className="text-xs text-steel-500">
                  {result.batch.item?.sku} · {result.batch.item?.name}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Info label="Supplier" value={result.batch.supplier?.name ?? 'Internal production'} />
                <Info label="Base UoM" value={result.batch.item?.baseUom ?? '—'} />
                <Info label="Balances" value={String(result.batch.balances?.length ?? 0)} />
              </div>
              {result.batch.balances && result.batch.balances.length > 0 ? (
                <TableShell>
                  <thead>
                    <tr>
                      <Th>On hand</Th>
                      <Th>Reserved</Th>
                      <Th>Available</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.batch.balances.map((balance) => {
                      const available = Number(balance.onHandQuantity) - Number(balance.reservedQuantity);
                      return (
                        <tr key={balance.id}>
                          <Td>{quantity(balance.onHandQuantity, result.batch?.item?.baseUom)}</Td>
                          <Td>{quantity(balance.reservedQuantity, result.batch?.item?.baseUom)}</Td>
                          <Td className="font-semibold text-emerald-700">{quantity(available, result.batch?.item?.baseUom)}</Td>
                        </tr>
                      );
                    })}
                  </tbody>
                </TableShell>
              ) : null}
            </div>
          ) : null}

          {result.type === 'DISPATCH' && result.dispatch ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-mono text-lg font-bold text-ink-950">{result.dispatch.dispatchNumber}</p>
                <StatusBadge value={result.dispatch.status} />
                <span className="text-xs text-steel-500">{result.dispatch.carrier ?? 'No carrier'}</span>
              </div>
              {result.dispatch.lines && result.dispatch.lines.length > 0 ? (
                <TableShell>
                  <thead>
                    <tr>
                      <Th>Item</Th>
                      <Th>Batch</Th>
                      <Th className="text-right">Quantity</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.dispatch.lines.map((line) => (
                      <tr key={line.id}>
                        <Td className="font-mono text-xs">{line.item?.sku}</Td>
                        <Td className="font-mono text-xs">{line.batch?.batchNumber}</Td>
                        <Td className="text-right">{line.quantity}</Td>
                      </tr>
                    ))}
                  </tbody>
                </TableShell>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : scan.isSuccess && !result ? (
        <EmptyState icon={<Search className="h-6 w-6" />} title="No match" description="The barcode did not resolve to a record in your scope." />
      ) : (
        <Card className="flex flex-col items-center gap-3 p-10 text-center">
          <div className="rounded-2xl bg-steel-100 p-3 text-steel-500">
            <ScanLine className="h-6 w-6" />
          </div>
          <p className="font-semibold text-ink-900">Ready to scan</p>
          <p className="max-w-md text-sm text-steel-500">Scan a batch to see available stock, or scan a dispatch to review picked lines.</p>
        </Card>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-steel-100 bg-steel-50/60 p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-steel-500">{label}</p>
      <p className="mt-1 text-sm font-semibold text-ink-900">{value}</p>
    </div>
  );
}
