import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { TransactionsService } from './transactions.service';

@ApiTags('Transactions')
@Controller('api/transactions')
export class TransactionsController {
  constructor(
    private readonly transactionsService: TransactionsService,
  ) {}

  @Get(':wallet')
  @ApiOperation({
    summary: 'Full transaction history for a wallet',
    description:
      'Aggregates transfers, yield claims, purchases, and listings involving the given wallet address.',
  })
  @ApiParam({ name: 'wallet', description: 'Wallet address' })
  async getWalletHistory(@Param('wallet') wallet: string) {
    return this.transactionsService.getWalletHistory(wallet);
  }
}
