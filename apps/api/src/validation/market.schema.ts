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

export const enableListingAccessSchema = z.object({
  accessDurationSeconds: z
    .number()
    .int()
    .min(3600)
    .max(365 * 24 * 3600),
});

export const accessFeedQuerySchema = z.object({
  accountId: hederaAccountSchema,
  serial: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
});

export const createMarketChallengeSchema = z.object({
  sellerSignalId: z.string().uuid(),
  statement: z.string().min(10).max(500),
  resolutionCriteria: z.record(z.string(), z.unknown()),
  closeTime: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'closeTime must be ISO'),
  resolutionDeadline: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), 'resolutionDeadline must be ISO'),
});

export const recordChallengePositionSchema = z.object({
  participantAccountId: hederaAccountSchema,
  participantEvmAddress: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .nullish(),
  side: z.enum(['yes', 'no']),
  amountTinybar: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
  stakeTxId: z.string().min(3).max(200),
  decision: z.record(z.string(), z.unknown()).nullish(),
});

export const buyerManifestSchema = z.object({
  // Kept as an open machine-readable object, but the payment linkage fields
  // are required so the route can verify the manifest against x402_payments
  // before spending an HCS write on it.
  manifest: z
    .record(z.string(), z.unknown())
    .refine(
      (m) =>
        typeof m.x402_payment_reference === 'string' &&
        m.x402_payment_reference.length >= 8 &&
        typeof m.buyer_account_id === 'string' &&
        /^0\.0\.\d+$/.test(m.buyer_account_id) &&
        typeof m.seller_slug === 'string' &&
        typeof m.listing_slug === 'string' &&
        typeof m.hbar_transfer_tx_id === 'string' &&
        m.hbar_transfer_tx_id.length >= 8,
      'manifest must include buyer/seller/listing slugs, payment reference, and transfer tx id',
    ),
});

export const indexChallengeMarketSchema = z.object({
  createTxId: z.string().min(3).max(200),
  creatorAccountId: hederaAccountSchema,
});

export const chainResolutionSchema = z.object({
  resolveTxId: z.string().min(3).max(200),
  resolverAccountId: hederaAccountSchema,
  evidence: z.record(z.string(), z.unknown()).nullish(),
});

export const claimChallengePositionSchema = z.object({
  payoutAmountTinybar: z.union([z.number().int(), z.string().regex(/^\d+$/)]).optional(),
  payoutTxId: z.string().min(3).max(200).optional(),
  status: z.enum(['claimed', 'refunded', 'failed']).optional(),
});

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
