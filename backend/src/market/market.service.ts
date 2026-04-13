import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Listing } from './schemas/listing.schema';
import { Purchase } from './schemas/purchase.schema';

@Injectable()
export class MarketService {
  constructor(
    @InjectModel(Listing.name)
    private listingModel: Model<Listing>,
    @InjectModel(Purchase.name)
    private purchaseModel: Model<Purchase>,
  ) {}

  /**
   * Active listings for a given MAT token, newest first.
   */
  async getActiveListings(matToken: string) {
    return this.listingModel
      .find({ matToken: matToken.toLowerCase(), active: true })
      .sort({ blockNumber: -1 })
      .lean()
      .exec();
  }

  /**
   * All listings (active and inactive) for a given MAT token.
   */
  async getAllListings(matToken: string) {
    return this.listingModel
      .find({ matToken: matToken.toLowerCase() })
      .sort({ blockNumber: -1 })
      .lean()
      .exec();
  }

  /**
   * Purchase history for a given listing.
   */
  async getPurchasesByListing(listingId: number) {
    return this.purchaseModel
      .find({ listingId })
      .sort({ blockNumber: -1 })
      .lean()
      .exec();
  }
}
