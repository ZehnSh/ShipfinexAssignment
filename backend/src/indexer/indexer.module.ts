import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { IndexerService } from './indexer.service';
import {
  IndexerState,
  IndexerStateSchema,
} from './schemas/indexer-state.schema';
import { YieldRound, YieldRoundSchema } from '../yield/schemas/yield-round.schema';
import { YieldClaim, YieldClaimSchema } from '../yield/schemas/yield-claim.schema';
import { Listing, ListingSchema } from '../market/schemas/listing.schema';
import { Purchase, PurchaseSchema } from '../market/schemas/purchase.schema';
import { Transfer, TransferSchema } from '../transactions/schemas/transfer.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: IndexerState.name, schema: IndexerStateSchema },
      { name: YieldRound.name, schema: YieldRoundSchema },
      { name: YieldClaim.name, schema: YieldClaimSchema },
      { name: Listing.name, schema: ListingSchema },
      { name: Purchase.name, schema: PurchaseSchema },
      { name: Transfer.name, schema: TransferSchema },
    ]),
  ],
  providers: [IndexerService],
  exports: [IndexerService],
})
export class IndexerModule {}
