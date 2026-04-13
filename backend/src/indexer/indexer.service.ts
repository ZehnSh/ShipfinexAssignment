import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ethers } from 'ethers';
import { IndexerState } from './schemas/indexer-state.schema';
import { YieldRound } from '../yield/schemas/yield-round.schema';
import { YieldClaim } from '../yield/schemas/yield-claim.schema';
import { Listing } from '../market/schemas/listing.schema';
import { Purchase } from '../market/schemas/purchase.schema';
import { Transfer } from '../transactions/schemas/transfer.schema';

import MATTokenABI from '../shared/abis/MATToken.json';
import YieldDistributorABI from '../shared/abis/YieldDistributor.json';
import SecondaryMarketABI from '../shared/abis/SecondaryMarket.json';

@Injectable()
export class IndexerService implements OnModuleInit {
  private readonly logger = new Logger(IndexerService.name);
  private provider: ethers.JsonRpcProvider;
  private matTokenIface: ethers.Interface;
  private yieldDistributorIface: ethers.Interface;
  private secondaryMarketIface: ethers.Interface;
  private matTokenAddress: string;
  private yieldDistributorAddress: string;
  private secondaryMarketAddress: string;
  private startBlock: number;
  private pollIntervalMs: number;
  private isRunning = false;

  constructor(
    private configService: ConfigService,
    @InjectModel(IndexerState.name)
    private indexerStateModel: Model<IndexerState>,
    @InjectModel(YieldRound.name)
    private yieldRoundModel: Model<YieldRound>,
    @InjectModel(YieldClaim.name)
    private yieldClaimModel: Model<YieldClaim>,
    @InjectModel(Listing.name)
    private listingModel: Model<Listing>,
    @InjectModel(Purchase.name)
    private purchaseModel: Model<Purchase>,
    @InjectModel(Transfer.name)
    private transferModel: Model<Transfer>,
  ) {
    const rpcUrl = this.configService.get<string>('blockchain.rpcUrl')!;
    this.provider = new ethers.JsonRpcProvider(rpcUrl);

    this.matTokenAddress = (
      this.configService.get<string>('blockchain.matTokenAddress') || ''
    ).toLowerCase();
    this.yieldDistributorAddress = (
      this.configService.get<string>('blockchain.yieldDistributorAddress') || ''
    ).toLowerCase();
    this.secondaryMarketAddress = (
      this.configService.get<string>('blockchain.secondaryMarketAddress') || ''
    ).toLowerCase();
    this.startBlock = this.configService.get<number>(
      'blockchain.startBlock',
      0,
    );
    this.pollIntervalMs = this.configService.get<number>(
      'blockchain.pollIntervalMs',
      2000,
    );

    this.matTokenIface = new ethers.Interface(MATTokenABI);
    this.yieldDistributorIface = new ethers.Interface(YieldDistributorABI);
    this.secondaryMarketIface = new ethers.Interface(SecondaryMarketABI);
  }

  async onModuleInit() {
    if (!this.matTokenAddress || !this.yieldDistributorAddress || !this.secondaryMarketAddress) {
      this.logger.warn(
        'Contract addresses not configured — indexer will not start. Set MAT_TOKEN_ADDRESS, YIELD_DISTRIBUTOR_ADDRESS, SECONDARY_MARKET_ADDRESS in .env',
      );
      return;
    }
    this.startPolling();
  }

  private startPolling() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.logger.log(
      `Indexer started — polling every ${this.pollIntervalMs}ms`,
    );
    this.poll();
  }

  private async poll() {
    while (this.isRunning) {
      try {
        await this.indexNewBlocks();
      } catch (err) {
        this.logger.error('Indexer poll error', (err as Error).stack);
      }
      await this.sleep(this.pollIntervalMs);
    }
  }

  private async indexNewBlocks() {
    const state = await this.getOrCreateState();
    const latestBlock = await this.provider.getBlockNumber();

    // Reorg check: verify the last processed block still has the same hash
    if (state.lastProcessedBlock > 0) {
      const reorgFork = await this.detectReorg(
        state.lastProcessedBlock,
        state.lastBlockHash,
      );
      if (reorgFork !== null) {
        this.logger.warn(
          `Reorg detected at block ${state.lastProcessedBlock}. Rolling back to block ${reorgFork}`,
        );
        await this.rollback(reorgFork);
        state.lastProcessedBlock = reorgFork;
      }
    }

    const fromBlock = state.lastProcessedBlock + 1;
    if (fromBlock > latestBlock) return;

    // Process in batches of up to 100 blocks
    const toBlock = Math.min(fromBlock + 99, latestBlock);

    const addresses = [
      this.matTokenAddress,
      this.yieldDistributorAddress,
      this.secondaryMarketAddress,
    ];

    const logs = await this.provider.getLogs({
      fromBlock,
      toBlock,
      address: addresses,
    });

    for (const log of logs) {
      await this.processLog(log);
    }

    // Update state to the last fully processed block
    const block = await this.provider.getBlock(toBlock);
    if (block) {
      await this.indexerStateModel.updateOne(
        { chainId: 1 },
        {
          lastProcessedBlock: toBlock,
          lastBlockHash: block.hash,
        },
      );
    }
  }

  private async detectReorg(
    blockNumber: number,
    expectedHash: string,
  ): Promise<number | null> {
    const block = await this.provider.getBlock(blockNumber);
    if (!block || block.hash === expectedHash) return null;

    // Walk backwards to find fork point
    let forkBlock = blockNumber - 1;
    while (forkBlock >= this.startBlock) {
      const state = await this.indexerStateModel.findOne({ chainId: 1 });
      if (!state || forkBlock < state.lastProcessedBlock - 100) break;

      const chainBlock = await this.provider.getBlock(forkBlock);
      if (!chainBlock) break;

      // Check if any of our stored events at this block match the chain's hash
      const storedTransfer = await this.transferModel.findOne({
        blockNumber: forkBlock,
      });
      if (
        storedTransfer &&
        storedTransfer.blockHash === chainBlock.hash
      ) {
        return forkBlock;
      }
      if (!storedTransfer) {
        return forkBlock;
      }
      forkBlock--;
    }
    return forkBlock;
  }

  private async rollback(toBlock: number) {
    const filter = { blockNumber: { $gt: toBlock } };
    await Promise.all([
      this.yieldRoundModel.deleteMany(filter),
      this.yieldClaimModel.deleteMany(filter),
      this.listingModel.deleteMany(filter),
      this.purchaseModel.deleteMany(filter),
      this.transferModel.deleteMany(filter),
    ]);
  }

  private async processLog(log: ethers.Log) {
    const addr = log.address.toLowerCase();
    const blockNumber = log.blockNumber;
    const blockHash = log.blockHash;
    const txHash = log.transactionHash;
    const logIndex = log.index;

    try {
      if (addr === this.matTokenAddress) {
        await this.processMatTokenLog(
          log,
          blockNumber,
          blockHash,
          txHash,
          logIndex,
        );
      } else if (addr === this.yieldDistributorAddress) {
        await this.processYieldDistributorLog(
          log,
          blockNumber,
          blockHash,
          txHash,
          logIndex,
        );
      } else if (addr === this.secondaryMarketAddress) {
        await this.processSecondaryMarketLog(
          log,
          blockNumber,
          blockHash,
          txHash,
          logIndex,
        );
      }
    } catch {
      // Skip unrecognized events
    }
  }

  private async processMatTokenLog(
    log: ethers.Log,
    blockNumber: number,
    blockHash: string,
    txHash: string,
    logIndex: number,
  ) {
    const parsed = this.matTokenIface.parseLog({
      topics: log.topics as string[],
      data: log.data,
    });
    if (!parsed) return;

    if (parsed.name === 'Transfer') {
      await this.transferModel.updateOne(
        { txHash, logIndex },
        {
          $setOnInsert: {
            matToken: this.matTokenAddress,
            from: parsed.args[0].toLowerCase(),
            to: parsed.args[1].toLowerCase(),
            value: parsed.args[2].toString(),
            blockNumber,
            blockHash,
            txHash,
            logIndex,
          },
        },
        { upsert: true },
      );
    }
  }

  private async processYieldDistributorLog(
    log: ethers.Log,
    blockNumber: number,
    blockHash: string,
    txHash: string,
    logIndex: number,
  ) {
    const parsed = this.yieldDistributorIface.parseLog({
      topics: log.topics as string[],
      data: log.data,
    });
    if (!parsed) return;

    if (parsed.name === 'RoundOpened') {
      await this.yieldRoundModel.updateOne(
        { txHash, logIndex },
        {
          $setOnInsert: {
            roundId: Number(parsed.args[0]),
            matToken: parsed.args[1].toLowerCase(),
            totalAmount: parsed.args[2].toString(),
            snapshotBlock: Number(parsed.args[3]),
            circulatingSupplyAtSnapshot: '',
            blockNumber,
            blockHash,
            txHash,
            logIndex,
          },
        },
        { upsert: true },
      );
    } else if (parsed.name === 'YieldClaimed') {
      await this.yieldClaimModel.updateOne(
        { txHash, logIndex },
        {
          $setOnInsert: {
            roundId: Number(parsed.args[0]),
            holder: parsed.args[1].toLowerCase(),
            amount: parsed.args[2].toString(),
            blockNumber,
            blockHash,
            txHash,
            logIndex,
          },
        },
        { upsert: true },
      );
    }
  }

  private async processSecondaryMarketLog(
    log: ethers.Log,
    blockNumber: number,
    blockHash: string,
    txHash: string,
    logIndex: number,
  ) {
    const parsed = this.secondaryMarketIface.parseLog({
      topics: log.topics as string[],
      data: log.data,
    });
    if (!parsed) return;

    if (parsed.name === 'Listed') {
      await this.listingModel.updateOne(
        { txHash, logIndex },
        {
          $setOnInsert: {
            listingId: Number(parsed.args[0]),
            seller: parsed.args[1].toLowerCase(),
            matToken: parsed.args[2].toLowerCase(),
            quantity: parsed.args[3].toString(),
            pricePerToken: parsed.args[4].toString(),
            active: true,
            blockNumber,
            blockHash,
            txHash,
            logIndex,
          },
        },
        { upsert: true },
      );
    } else if (parsed.name === 'Purchased') {
      await this.purchaseModel.updateOne(
        { txHash, logIndex },
        {
          $setOnInsert: {
            listingId: Number(parsed.args[0]),
            buyer: parsed.args[1].toLowerCase(),
            quantity: parsed.args[2].toString(),
            totalPrice: parsed.args[3].toString(),
            blockNumber,
            blockHash,
            txHash,
            logIndex,
          },
        },
        { upsert: true },
      );
      // Update listing's active status based on remaining quantity
      // We check on-chain or just mark based on events
      // For simplicity, keep the listing active flag managed by the ListingCancelled event
      // and full-purchase deactivation
    } else if (parsed.name === 'ListingCancelled') {
      const listingId = Number(parsed.args[0]);
      await this.listingModel.updateOne(
        { listingId },
        { $set: { active: false } },
      );
    }
  }

  private async getOrCreateState(): Promise<IndexerState> {
    let state = await this.indexerStateModel.findOne({ chainId: 1 });
    if (!state) {
      state = await this.indexerStateModel.create({
        chainId: 1,
        lastProcessedBlock: Math.max(this.startBlock - 1, 0),
        lastBlockHash:
          '0x0000000000000000000000000000000000000000000000000000000000000000',
      });
    }
    return state;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
