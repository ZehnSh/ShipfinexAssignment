import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ collection: 'listings', timestamps: true })
export class Listing extends Document {
  @Prop({ required: true, index: true })
  listingId: number;

  @Prop({ required: true, index: true })
  seller: string;

  @Prop({ required: true, index: true })
  matToken: string;

  @Prop({ required: true })
  quantity: string;

  @Prop({ required: true })
  pricePerToken: string;

  @Prop({ required: true })
  active: boolean;

  @Prop({ required: true })
  blockNumber: number;

  @Prop({ required: true })
  blockHash: string;

  @Prop({ required: true })
  txHash: string;

  @Prop({ required: true })
  logIndex: number;
}

export const ListingSchema = SchemaFactory.createForClass(Listing);
ListingSchema.index({ blockNumber: 1 });
ListingSchema.index({ txHash: 1, logIndex: 1 }, { unique: true });
