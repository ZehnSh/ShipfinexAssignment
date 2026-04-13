export default () => ({
  mongodb: {
    uri: process.env.MONGODB_URI || 'mongodb://localhost:27017/shipfinex',
  },
  blockchain: {
    rpcUrl: process.env.RPC_URL || 'http://127.0.0.1:8545',
    matTokenAddress: process.env.MAT_TOKEN_ADDRESS || '',
    yieldDistributorAddress: process.env.YIELD_DISTRIBUTOR_ADDRESS || '',
    secondaryMarketAddress: process.env.SECONDARY_MARKET_ADDRESS || '',
    startBlock: parseInt(process.env.START_BLOCK || '0', 10),
    pollIntervalMs: parseInt(process.env.POLL_INTERVAL_MS || '2000', 10),
  },
});
