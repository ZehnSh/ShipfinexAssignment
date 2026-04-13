import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';
import { Transfer, TransferSchema } from './schemas/transfer.schema';
import { YieldClaim, YieldClaimSchema } from '../yield/schemas/yield-claim.schema';
import { Purchase, PurchaseSchema } from '../market/schemas/purchase.schema';
import { Listing, ListingSchema } from '../market/schemas/listing.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Transfer.name, schema: TransferSchema },
      { name: YieldClaim.name, schema: YieldClaimSchema },
      { name: Purchase.name, schema: PurchaseSchema },
      { name: Listing.name, schema: ListingSchema },
    ]),
  ],
  controllers: [TransactionsController],
  providers: [TransactionsService],
})
export class TransactionsModule {}
