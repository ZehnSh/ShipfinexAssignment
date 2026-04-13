import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ collection: 'transfers', timestamps: true })
export class Transfer extends Document {
  @Prop({ required: true, index: true })
  matToken: string;

  @Prop({ required: true, index: true })
  from: string;

  @Prop({ required: true, index: true })
  to: string;

  @Prop({ required: true })
  value: string;

  @Prop({ required: true })
  blockNumber: number;

  @Prop({ required: true })
  blockHash: string;

  @Prop({ required: true })
  txHash: string;

  @Prop({ required: true })
  logIndex: number;
}

export const TransferSchema = SchemaFactory.createForClass(Transfer);
TransferSchema.index({ blockNumber: 1 });
TransferSchema.index({ txHash: 1, logIndex: 1 }, { unique: true });
