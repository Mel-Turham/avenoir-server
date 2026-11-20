import { z } from "zod";
import { paginationQuerySchema } from "@/lib/pagination";

export const timezoneListQuerySchema = paginationQuerySchema.extend({
  search: z
    .string()
    .trim()
    .max(64, "La recherche ne doit pas dépasser 64 caractères.")
    .optional(),
});

export type TimezoneListQuery = z.infer<typeof timezoneListQuerySchema>;
