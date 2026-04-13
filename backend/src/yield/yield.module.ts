import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { YieldController } from './yield.controller';
import { YieldService } from './yield.service';
import { YieldRound, YieldRoundSchema } from './schemas/yield-round.schema';
import { YieldClaim, YieldClaimSchema } from './schemas/yield-claim.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: YieldRound.name, schema: YieldRoundSchema },
      { name: YieldClaim.name, schema: YieldClaimSchema },
    ]),
  ],
  controllers: [YieldController],
  providers: [YieldService],
})
export class YieldModule {}
