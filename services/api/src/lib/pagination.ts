import { z } from 'zod';

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(120).optional(),
  sort: z.string().max(80).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export type PaginationInput = z.infer<typeof paginationSchema>;

export function paginationArgs(input: PaginationInput) {
  return {
    skip: (input.page - 1) * input.pageSize,
    take: input.pageSize,
  };
}

export function safeSort(
  input: PaginationInput,
  allowed: Record<string, string>,
  fallback: string,
): Record<string, 'asc' | 'desc'> {
  const field = input.sort ? allowed[input.sort] : undefined;
  return { [field ?? fallback]: input.order };
}
