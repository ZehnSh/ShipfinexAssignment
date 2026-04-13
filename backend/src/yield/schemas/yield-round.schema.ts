import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ collection: 'yield_rounds', timestamps: true })
export class YieldRound extends Document {
  @Prop({ required: true, index: true })
  roundId: number;

  @Prop({ required: true, index: true })
  matToken: string;

  @Prop({ required: true })
  totalAmount: string;

  @Prop({ required: true })
  snapshotBlock: number;

  @Prop({ required: true })
  circulatingSupplyAtSnapshot: string;

  @Prop({ required: true })
  blockNumber: number;

  @Prop({ required: true })
  blockHash: string;

  @Prop({ required: true })
  txHash: string;

  @Prop({ required: true })
  logIndex: number;
}

export const YieldRoundSchema = SchemaFactory.createForClass(YieldRound);
YieldRoundSchema.index({ blockNumber: 1 });
YieldRoundSchema.index({ txHash: 1, logIndex: 1 }, { unique: true });
