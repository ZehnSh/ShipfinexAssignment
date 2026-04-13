import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ collection: 'indexer_state' })
export class IndexerState extends Document {
  @Prop({ required: true, unique: true })
  chainId: number;

  @Prop({ required: true })
  lastProcessedBlock: number;

  @Prop({ required: true })
  lastBlockHash: string;
}

export const IndexerStateSchema = SchemaFactory.createForClass(IndexerState);
