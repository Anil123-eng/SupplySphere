import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiData, apiRequest, loginRequest, setAccessToken } from './api';
import type { SessionUser } from './types';

const sessionUser: SessionUser = {
  id: 'user-1',
  email: 'admin@supplysphere.local',
  name: 'Ananya Rao',
  role: 'SUPER_ADMIN',
  plantId: 'plant-1',
  supplierId: null,
  department: 'Operations',
  warehouseIds: [],
  permissions: ['po.read', 'inventory.read'],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('API client', () => {
  it('unwraps the data envelope and injects the bearer token', async () => {
    setAccessToken('access-token');
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { id: 'po-1' } }));

    const result = await apiData<{ id: string }>('/purchase-orders/po-1');

    expect(result).toEqual({ id: 'po-1' });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('/purchase-orders/po-1');
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer access-token');
    expect(init?.credentials).toBe('include');
  });

  it('serialises query parameters and skips empty values', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ data: [] }));
    await apiData('/inventory/balances', {
      query: { page: 2, pageSize: 15, search: 'bolt', status: undefined, warehouseId: '' },
    });

    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('pageSize')).toBe('15');
    expect(url.searchParams.get('search')).toBe('bolt');
    expect(url.searchParams.has('status')).toBe(false);
    expect(url.searchParams.has('warehouseId')).toBe(false);
  });

  it('throws a typed ApiError containing the server error envelope', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: 'CONFLICT',
            message: 'Insufficient stock for BOLT-01: short by 5 PCS',
            details: { sku: 'BOLT-01', shortfall: '5' },
            requestId: 'req-123',
          },
        },
        409,
      ),
    );

    const error = await apiRequest('/work-orders/wo-1/release', { method: 'POST' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 409,
      code: 'CONFLICT',
      requestId: 'req-123',
      details: { sku: 'BOLT-01', shortfall: '5' },
    });
    expect((error as ApiError).message).toMatch(/Insufficient stock/);
  });

  it('refreshes once on 401 and retries with the new access token', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'UNAUTHORIZED', message: 'Access token expired' } }, 401),
      )
      .mockResolvedValueOnce(jsonResponse({ data: { accessToken: 'fresh-token', user: sessionUser } }))
      .mockResolvedValueOnce(jsonResponse({ data: { ok: true } }));

    const result = await apiData<{ ok: boolean }>('/inventory/balances');

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retryInit = fetchMock.mock.calls[2]![1];
    expect((retryInit?.headers as Record<string, string>).authorization).toBe('Bearer fresh-token');
  });

  it('stores the access token returned by login', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { accessToken: 'login-token', user: sessionUser } }),
    );

    const session = await loginRequest('admin@supplysphere.local', 'SupplySphere!2026');

    expect(session.user.role).toBe('SUPER_ADMIN');
    const init = fetchMock.mock.calls[0]![1];
    expect(init?.body).toContain('admin@supplysphere.local');
  });
});
