import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { MarketService } from './market.service';

@ApiTags('Market')
@Controller('api/market')
export class MarketController {
  constructor(private readonly marketService: MarketService) {}

  @Get('listings/:matToken')
  @ApiOperation({ summary: 'Active listings for a MAT token' })
  @ApiParam({ name: 'matToken', description: 'MAT token contract address' })
  async getActiveListings(@Param('matToken') matToken: string) {
    return this.marketService.getActiveListings(matToken);
  }

  @Get('listings/:matToken/all')
  @ApiOperation({ summary: 'All listings (including cancelled) for a MAT token' })
  @ApiParam({ name: 'matToken', description: 'MAT token contract address' })
  async getAllListings(@Param('matToken') matToken: string) {
    return this.marketService.getAllListings(matToken);
  }
}
