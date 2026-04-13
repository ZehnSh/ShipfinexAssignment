import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ collection: 'yield_claims', timestamps: true })
export class YieldClaim extends Document {
  @Prop({ required: true, index: true })
  roundId: number;

  @Prop({ required: true, index: true })
  holder: string;

  @Prop({ required: true })
  amount: string;

  @Prop({ required: true })
  blockNumber: number;

  @Prop({ required: true })
  blockHash: string;

  @Prop({ required: true })
  txHash: string;

  @Prop({ required: true })
  logIndex: number;
}

export const YieldClaimSchema = SchemaFactory.createForClass(YieldClaim);
YieldClaimSchema.index({ blockNumber: 1 });
YieldClaimSchema.index({ txHash: 1, logIndex: 1 }, { unique: true });
