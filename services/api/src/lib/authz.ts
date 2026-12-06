import type { Role } from '@prisma/client';
import type { AuthContext } from '../types/express';
import { forbidden } from './errors';

export function assertPlantAccess(user: AuthContext, plantId: string): void {
  if (user.role === 'SUPER_ADMIN') return;
  if (!user.plantId || user.plantId !== plantId) {
    throw forbidden('You do not have access to this plant');
  }
}

export function assertWarehouseAccess(
  user: AuthContext,
  warehouse: { id: string; plantId: string },
): void {
  if (user.role === 'SUPER_ADMIN') return;
  assertPlantAccess(user, warehouse.plantId);
  if (user.warehouseIds.length > 0 && !user.warehouseIds.includes(warehouse.id)) {
    throw forbidden('You do not have access to this warehouse');
  }
}

export function assertSupplierScope(user: AuthContext, supplierId: string | null | undefined): void {
  if (user.role !== 'SUPPLIER') return;
  if (!user.supplierId || user.supplierId !== supplierId) {
    throw forbidden('Suppliers may only access their own records');
  }
}

export function isPrivileged(role: Role): boolean {
  return role === 'SUPER_ADMIN';
}
