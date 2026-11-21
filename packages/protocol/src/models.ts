import { z } from "zod";

/** Native discovery normalized for the browser. */
export const ConnectionModelSchema = z
  .object({
    id: z.string().min(1).max(256),
    name: z.string(),
    description: z.string(),
    isDefault: z.boolean(),
    /** Native per-model discovery only; absence means reasoning is not selectable here. */
    reasoning: z
      .object({
        options: z
          .array(
            z
              .object({ value: z.string().min(1).max(100), description: z.string().optional() })
              .strict(),
          )
          .min(1)
          .max(100),
        default: z.string().min(1).max(100).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const ModelCatalogSchema = z
  .object({
    models: z.array(ConnectionModelSchema).min(1).max(2000),
    source: z.string(),
    fetchedAt: z.iso.datetime(),
    /** Observed native executable version. */
    nativeVersion: z.string().min(1).max(100),
  })
  .strict();
export type ModelCatalog = z.infer<typeof ModelCatalogSchema>;
