import type { Role } from '@prisma/client';

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  role: Role;
  plantId: string | null;
  supplierId: string | null;
  department: string | null;
  warehouseIds: string[];
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
      validated?: {
        body?: unknown;
        query?: unknown;
        params?: unknown;
      };
    }
  }
}

export {};
