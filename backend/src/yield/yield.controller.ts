import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { YieldService } from './yield.service';

@ApiTags('Yield')
@Controller('api/yield')
export class YieldController {
  constructor(private readonly yieldService: YieldService) {}

  @Get('rounds/:matToken')
  @ApiOperation({ summary: 'Yield round history for a vessel (MAT token)' })
  @ApiParam({ name: 'matToken', description: 'MAT token contract address' })
  async getRounds(@Param('matToken') matToken: string) {
    return this.yieldService.getRoundsByMatToken(matToken);
  }

  @Get('unclaimed/:wallet')
  @ApiOperation({ summary: 'Unclaimed yield rounds for a wallet address' })
  @ApiParam({ name: 'wallet', description: 'Investor wallet address' })
  async getUnclaimed(@Param('wallet') wallet: string) {
    return this.yieldService.getUnclaimedRoundsForWallet(wallet);
  }
}
