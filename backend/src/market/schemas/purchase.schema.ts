import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ collection: 'purchases', timestamps: true })
export class Purchase extends Document {
  @Prop({ required: true, index: true })
  listingId: number;

  @Prop({ required: true, index: true })
  buyer: string;

  @Prop({ required: true })
  quantity: string;

  @Prop({ required: true })
  totalPrice: string;

  @Prop({ required: true })
  blockNumber: number;

  @Prop({ required: true })
  blockHash: string;

  @Prop({ required: true })
  txHash: string;

  @Prop({ required: true })
  logIndex: number;
}

export const PurchaseSchema = SchemaFactory.createForClass(Purchase);
PurchaseSchema.index({ blockNumber: 1 });
PurchaseSchema.index({ txHash: 1, logIndex: 1 }, { unique: true });
