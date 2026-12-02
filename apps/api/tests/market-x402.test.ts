import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { encodePaymentSignatureHeader, decodePaymentRequiredHeader } from '@x402/core/http';
import type { PaymentRequired } from '@x402/core/types';

process.env.ENCRYPTION_KEY ??= 'a'.repeat(64);
process.env.JWT_SECRET ??= 'b'.repeat(64);
process.env.WEBHOOK_SECRET ??= 'c'.repeat(64);
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/lenitnes-test';
process.env.X402_MERCHANT_ENABLED = 'true';
process.env.HEDERA_OPERATOR_ID = '0.0.1000';
process.env.HEDERA_OPERATOR_KEY = '302e020100300506032b657004220420' + '1'.repeat(64);

const { mockVerify, mockSettle } = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockSettle: vi.fn(),
}));

vi.mock('../src/services/x402/config.js', () => ({
  isX402MerchantEnabled: vi.fn().mockReturnValue(true),
  getX402RequirementsConfig: vi.fn().mockReturnValue({ payTo: '0.0.1000', maxTimeoutSeconds: 120 }),
  getX402Facilitator: vi.fn().mockReturnValue({ verify: mockVerify, settle: mockSettle }),
}));

const { x402DynamicPayment } = await import('../src/middleware/x402.js');
const { SCHEME, NETWORK } = await import('../src/services/x402/types.js');

const LISTING_PRICE = {
  resource: '/market/listings/research-feed/feed',
  description: 'research feed',
  mimeType: 'application/json',
  priceHbar: 0.37,
  amountTinybar: '37000000',
  payTo: '0.0.2222',
  outputSchema: { type: 'array' },
};

function makeApp() {
  const app = express();
  app.get(
    '/market/listings/:slug/feed',
    x402DynamicPayment(() => LISTING_PRICE),
    (_req, res) => res.json({ ok: true }),
  );
  app.get(
    '/inactive/feed',
    x402DynamicPayment(() => null),
    (_req, res) => res.json({ ok: true }),
  );
  return app;
}

describe('dynamic marketplace x402 terms', () => {
  beforeEach(() => {
    mockVerify.mockReset();
    mockSettle.mockReset();
  });

  it('402 challenge uses the listing exact amount and seller payee', async () => {
    const res = await request(makeApp()).get('/market/listings/research-feed/feed');
    expect(res.status).toBe(402);
    const required = decodePaymentRequiredHeader(
      res.headers['payment-required'],
    ) as PaymentRequired;
    const accepted = required.accepts[0];
    expect(accepted.scheme).toBe(SCHEME);
    expect(accepted.network).toBe(NETWORK);
    expect(accepted.amount).toBe('37000000');
    expect(accepted.payTo).toBe('0.0.2222');
  });

  it('client-tampered accepted amount/payee cannot alter server-derived requirements', async () => {
    mockVerify.mockImplementation(async (_payload, requirements) => {
      expect(requirements.amount).toBe('37000000');
      expect(requirements.payTo).toBe('0.0.2222');
      return { isValid: true, payer: '0.0.3333' };
    });
    mockSettle.mockResolvedValue({
      success: true,
      transaction: '0.0.3333@1.1',
      network: NETWORK,
      payer: '0.0.3333',
      amount: '37000000',
    });

    const tamperedPayload = {
      x402Version: 2,
      accepted: {
        scheme: SCHEME,
        network: NETWORK,
        asset: 'HBAR',
        amount: '1',
        payTo: '0.0.9999',
        maxTimeoutSeconds: 120,
        extra: { paymentReference: 'ref-tampered' },
      },
      payload: { signedTransaction: 'deadbeef', transactionId: '0.0.3333@1.1', payer: '0.0.3333' },
    };

    const res = await request(makeApp())
      .get('/market/listings/research-feed/feed')
      .set('PAYMENT-SIGNATURE', encodePaymentSignatureHeader(tamperedPayload));

    expect(res.status).toBe(200);
    expect(mockVerify).toHaveBeenCalledOnce();
    expect(mockSettle).toHaveBeenCalledOnce();
  });

  it('inactive or missing listings return 404 rather than a payment challenge', async () => {
    const res = await request(makeApp()).get('/inactive/feed');
    expect(res.status).toBe(404);
  });
});
