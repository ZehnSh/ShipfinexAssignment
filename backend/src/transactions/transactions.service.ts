import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Transfer } from './schemas/transfer.schema';
import { YieldClaim } from '../yield/schemas/yield-claim.schema';
import { Purchase } from '../market/schemas/purchase.schema';
import { Listing } from '../market/schemas/listing.schema';

export interface TransactionRecord {
  type: 'transfer' | 'yield_claim' | 'purchase' | 'listing';
  blockNumber: number;
  txHash: string;
  data: Record<string, unknown>;
}

@Injectable()
export class TransactionsService {
  constructor(
    @InjectModel(Transfer.name)
    private transferModel: Model<Transfer>,
    @InjectModel(YieldClaim.name)
    private yieldClaimModel: Model<YieldClaim>,
    @InjectModel(Purchase.name)
    private purchaseModel: Model<Purchase>,
    @InjectModel(Listing.name)
    private listingModel: Model<Listing>,
  ) {}

  /**
   * Full transaction history for a wallet — aggregates transfers, yield
   * claims, purchases, and listings. Sorted by block number descending.
   */
  async getWalletHistory(wallet: string): Promise<TransactionRecord[]> {
    const addr = wallet.toLowerCase();

    const [transfers, claims, purchases, listings] = await Promise.all([
      this.transferModel
        .find({ $or: [{ from: addr }, { to: addr }] })
        .lean()
        .exec(),
      this.yieldClaimModel.find({ holder: addr }).lean().exec(),
      this.purchaseModel.find({ buyer: addr }).lean().exec(),
      this.listingModel.find({ seller: addr }).lean().exec(),
    ]);

    const records: TransactionRecord[] = [
      ...transfers.map((t) => ({
        type: 'transfer' as const,
        blockNumber: t.blockNumber,
        txHash: t.txHash,
        data: {
          matToken: t.matToken,
          from: t.from,
          to: t.to,
          value: t.value,
        },
      })),
      ...claims.map((c) => ({
        type: 'yield_claim' as const,
        blockNumber: c.blockNumber,
        txHash: c.txHash,
        data: {
          roundId: c.roundId,
          amount: c.amount,
        },
      })),
      ...purchases.map((p) => ({
        type: 'purchase' as const,
        blockNumber: p.blockNumber,
        txHash: p.txHash,
        data: {
          listingId: p.listingId,
          quantity: p.quantity,
          totalPrice: p.totalPrice,
        },
      })),
      ...listings.map((l) => ({
        type: 'listing' as const,
        blockNumber: l.blockNumber,
        txHash: l.txHash,
        data: {
          listingId: l.listingId,
          matToken: l.matToken,
          quantity: l.quantity,
          pricePerToken: l.pricePerToken,
          active: l.active,
        },
      })),
    ];

    records.sort((a, b) => b.blockNumber - a.blockNumber);
    return records;
  }
}
