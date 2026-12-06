export const workOrderTransitions = {
  DRAFT: ['RESERVED', 'CANCELLED'],
  RESERVED: ['RELEASED', 'CANCELLED'],
  RELEASED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['QUALITY_HOLD', 'CANCELLED'],
  QUALITY_HOLD: ['DISPATCH_READY', 'COMPLETED', 'CANCELLED'],
  COMPLETED: ['DISPATCH_READY'],
  DISPATCH_READY: [],
  CANCELLED: [],
} as const;

export const purchaseOrderTransitions = {
  DRAFT: ['PENDING_APPROVAL', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  PARTIALLY_RECEIVED: ['RECEIVED'],
  RECEIVED: [],
  CANCELLED: [],
  REJECTED: [],
} as const;

export function canTransition<T extends Record<string, readonly string[]>>(
  transitions: T,
  from: string,
  to: string,
): boolean {
  const allowed = transitions[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function assertTransition<T extends Record<string, readonly string[]>>(
  transitions: T,
  from: string,
  to: string,
  entity = 'entity',
): void {
  if (!canTransition(transitions, from, to)) {
    const error = new Error(`Invalid ${entity} transition from ${from} to ${to}`);
    (error as Error & { code?: string }).code = 'INVALID_TRANSITION';
    throw error;
  }
}
