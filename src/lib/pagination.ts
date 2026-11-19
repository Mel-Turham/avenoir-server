import { z } from "zod";
import { buildPagination } from "@/lib/api-response";

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export const paginationQuerySchema = z.strictObject({
  page: z.coerce
    .number()
    .int("La page doit être un entier.")
    .min(1, "La page commence à 1.")
    .default(1),
  limit: z.coerce
    .number()
    .int("La limite doit être un entier.")
    .min(1, "La limite minimale est 1.")
    .max(MAX_PAGE_SIZE, `La limite maximale est ${MAX_PAGE_SIZE}.`)
    .default(DEFAULT_PAGE_SIZE),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const pageOffset = ({ page, limit }: PaginationQuery) =>
  (page - 1) * limit;

export const pageMeta = ({ page, limit }: PaginationQuery, total: number) =>
  buildPagination(page, limit, total);
