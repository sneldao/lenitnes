import { z } from 'zod';

const slugSchema = z
  .string()
  .min(3)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/, 'slug must be lowercase alphanumeric with hyphens');

const hederaAccountSchema = z
  .string()
  .regex(/^0\.0\.\d+$/, 'expected a Hedera account id like 0.0.123');
const hederaTopicSchema = z
  .string()
  .regex(/^0\.0\.\d+$/, 'expected a Hedera topic id like 0.0.123');

export const createMarketSellerSchema = z.object({
  slug: slugSchema,
  name: z.string().min(2).max(120),
  description: z.string().max(2_000).optional().default(''),
  payeeAccountId: hederaAccountSchema,
  hcsTopicId: hederaTopicSchema.nullish(),
  homepageUrl: z.string().url().nullish(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

const priceSchema = z
  .object({
    priceHbar: z.number().positive().max(1_000_000).optional(),
    priceTinybar: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).optional(),
  })
  .refine((v) => (v.priceHbar !== undefined) !== (v.priceTinybar !== undefined), {
    message: 'provide exactly one of priceHbar or priceTinybar',
  });

export const patchMarketSellerSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  description: z.string().max(2_000).optional(),
  payeeAccountId: hederaAccountSchema.optional(),
  hcsTopicId: hederaTopicSchema.nullish(),
  homepageUrl: z.string().url().nullish(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const createMarketListingSchema = z
  .object({
    slug: slugSchema,
    title: z.string().min(3).max(160),
    description: z.string().max(2_000).optional().default(''),
    outputSchema: z.record(z.string(), z.unknown()).optional().default({}),
    active: z.boolean().optional().default(true),
  })
  .and(priceSchema);

export const patchMarketListingSchema = z
  .object({
    title: z.string().min(3).max(160).optional(),
    description: z.string().max(2_000).optional(),
    outputSchema: z.record(z.string(), z.unknown()).optional(),
    active: z.boolean().optional(),
  })
  .and(
    z
      .object({
        priceHbar: z.number().positive().max(1_000_000).optional(),
        priceTinybar: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).optional(),
      })
      .refine((v) => !(v.priceHbar !== undefined && v.priceTinybar !== undefined), {
        message: 'provide at most one of priceHbar or priceTinybar',
      }),
  );

export const createMarketSignalSchema = z
  .object({
    listingId: z.string().uuid().optional(),
    listingSlug: slugSchema.optional(),
    title: z.string().min(3).max(200),
    summary: z.string().max(2_000).nullish(),
    payload: z.record(z.string(), z.unknown()).optional().default({}),
    detectedAt: z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), 'detectedAt must be an ISO date/time')
      .nullish(),
  })
  .refine((v) => (v.listingId !== undefined) !== (v.listingSlug !== undefined), {
    message: 'provide exactly one of listingId or listingSlug',
  });
