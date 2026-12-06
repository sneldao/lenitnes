import { describe, expect, it } from 'vitest';
import {
  contractTransferAmount,
  mirrorTransactionId,
  transactionAccountId,
  verifySuccessfulContractTransaction,
  type MirrorTransaction,
} from '../src/services/hedera-mirror.js';
import { extractJsonObject, sha256Hex } from '../scripts/market-llm.js';
import { marketPayloadHash } from '../src/services/market.js';

describe('hedera mirror transaction helpers', () => {
  it('converts SDK transaction ids to mirror ids', () => {
    expect(mirrorTransactionId('0.0.123@1796511404.158483656')).toBe(
      '0.0.123-1796511404-158483656',
    );
    expect(transactionAccountId('0.0.123@1796511404.158483656')).toBe('0.0.123');
  });

  it('verifies successful contract calls and payer identity', () => {
    const tx: MirrorTransaction = {
      transactionId: '0.0.123-1-2',
      result: 'SUCCESS',
      name: 'CONTRACTCALL',
      entityId: '0.0.999',
      transfers: [{ account: '0.0.999', amount: 50_000_000 }],
    };
    expect(
      verifySuccessfulContractTransaction({
        tx,
        txId: '0.0.123@1.2',
        contractId: '0.0.999',
        participantAccountId: '0.0.123',
      }),
    ).toBeNull();
    expect(contractTransferAmount(tx, '0.0.999')).toBe(50_000_000);
  });

  it('rejects wrong contract/payer transactions', () => {
    const tx: MirrorTransaction = {
      transactionId: '0.0.123-1-2',
      result: 'SUCCESS',
      name: 'CONTRACTCALL',
      entityId: '0.0.999',
      transfers: [],
    };
    expect(
      verifySuccessfulContractTransaction({
        tx,
        txId: '0.0.124@1.2',
        contractId: '0.0.999',
        participantAccountId: '0.0.123',
      }),
    ).toBe('transaction_payer_mismatch');
  });
});

describe('market llm evidence helpers', () => {
  it('extracts a JSON object from model text', () => {
    expect(extractJsonObject('prefix {"side":"yes","confidence":0.7} suffix')).toEqual({
      side: 'yes',
      confidence: 0.7,
    });
    expect(extractJsonObject('not json')).toBeNull();
  });

  it('hashes evidence deterministically', () => {
    expect(sha256Hex('abc')).toBe(
      '0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('market payload hash is independent of object key order', () => {
    expect(marketPayloadHash({ b: 1, a: { d: 2, c: 3 } })).toBe(
      marketPayloadHash({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });
});
