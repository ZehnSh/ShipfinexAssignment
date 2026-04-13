import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import configuration from './config/configuration';
import { IndexerModule } from './indexer/indexer.module';
import { YieldModule } from './yield/yield.module';
import { MarketModule } from './market/market.module';
import { TransactionsModule } from './transactions/transactions.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
    }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        uri: config.get<string>('mongodb.uri'),
      }),
    }),
    IndexerModule,
    YieldModule,
    MarketModule,
    TransactionsModule,
  ],
})
export class AppModule {}
