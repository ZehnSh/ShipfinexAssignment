import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { YieldRound } from './schemas/yield-round.schema';
import { YieldClaim } from './schemas/yield-claim.schema';

@Injectable()
export class YieldService {
  constructor(
    @InjectModel(YieldRound.name)
    private yieldRoundModel: Model<YieldRound>,
    @InjectModel(YieldClaim.name)
    private yieldClaimModel: Model<YieldClaim>,
  ) {}

  /**
   * All yield rounds for a given MAT token address, newest first.
   */
  async getRoundsByMatToken(matToken: string) {
    return this.yieldRoundModel
      .find({ matToken: matToken.toLowerCase() })
      .sort({ blockNumber: -1 })
      .lean()
      .exec();
  }

  /**
   * Total unclaimed USDT for a wallet across all rounds.
   * Computes: sum of (roundTotal * walletShare / totalSupply) for each
   * round where the wallet hasn't claimed.
   *
   * Since we don't store per-holder snapshots off-chain, we return
   * the rounds the wallet has NOT yet claimed plus the total amounts.
   * The exact per-holder share requires on-chain getPastVotes — the
   * REST response provides the rounds and totals so the frontend can
   * call the contract's unclaimedYield view for the precise figure.
   */
  async getUnclaimedRoundsForWallet(wallet: string) {
    const addr = wallet.toLowerCase();
    const claims = await this.yieldClaimModel
      .find({ holder: addr })
      .lean()
      .exec();
    const claimedRoundIds = new Set(claims.map((c) => c.roundId));

    const allRounds = await this.yieldRoundModel.find().lean().exec();
    const unclaimed = allRounds.filter(
      (r) => !claimedRoundIds.has(r.roundId),
    );

    return {
      wallet: addr,
      unclaimedRounds: unclaimed,
      claimedRoundIds: Array.from(claimedRoundIds),
    };
  }
}
