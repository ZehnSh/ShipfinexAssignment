# ShipFinex — Marine Asset Token Platform

Three Solidity smart contracts and a NestJS indexer service for tokenising commercial vessels as Marine Asset Tokens (MATs), distributing charter yield to holders, and operating a secondary market.

## Repository structure

```
contracts/           Hardhat 3 + Solidity 0.8.28 + OpenZeppelin v5
  contracts/
    MATToken.sol              ERC-20 with transfer restrictions + ERC20Votes
    YieldDistributor.sol      Proportional USDT yield distribution
    SecondaryMarket.sol       Escrow-based peer-to-peer marketplace
    interfaces/IMATToken.sol  Shared interface
    mocks/MockUSDT.sol        6-decimal ERC-20 for local testing
  test/                       50 tests — viem + Node Test Runner
  ignition/modules/Deploy.ts  Hardhat Ignition deployment module

backend/             NestJS 11 + MongoDB + ethers v6
  src/
    indexer/         Event polling, decoding, reorg handling
    yield/           REST API for yield rounds & unclaimed queries
    market/          REST API for listings
    transactions/    REST API for wallet transaction history
    shared/abis/     Contract ABI JSON files
```

## Quick start

### Prerequisites

- Node.js ≥ 22
- MongoDB running locally (default: `mongodb://localhost:27017/shipfinex`)

### 1. Smart contracts

```bash
cd contracts
npm install

# Compile
npx hardhat compile

# Run all 50 tests
npx hardhat test

# Deploy to local Hardhat network
npx hardhat node                           # terminal 1
npx hardhat ignition deploy ignition/modules/Deploy.ts --network localhost  # terminal 2
```

### 2. Backend indexer

```bash
cd backend
npm install

# Copy and edit environment
cp .env.example .env
# Fill in contract addresses from the deployment output

# Start in dev mode
npm run start:dev
```

The Swagger UI is at `http://localhost:3000/api/docs`.

### 3. Seed script (end-to-end smoke test)

With the Hardhat node, contracts, and backend all running, run the seed script to simulate a full lifecycle — minting, KYC approvals, yield rounds, claims, listings, purchases, and cancellations. The backend indexer will pick up all emitted events in real time.

```bash
cd contracts

# Update the contract addresses in scripts/seed.ts to match your deployment output,
# then run:
npm run seed
```

The script uses Hardhat's default test accounts and interacts with every contract function. Check the backend's MongoDB collections (`transfers`, `yield_rounds`, `yield_claims`, `listings`, `purchases`) or hit the REST endpoints to confirm events were indexed.

### REST endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/yield/rounds/:matToken` | Yield round history for a vessel |
| GET | `/api/yield/unclaimed/:wallet` | Unclaimed yield rounds for a wallet |
| GET | `/api/market/listings/:matToken` | Active listings for a MAT token |
| GET | `/api/market/listings/:matToken/all` | All listings (including cancelled) |
| GET | `/api/transactions/:wallet` | Full transaction history for a wallet |

---

## Design decisions

### 1. Circulating supply

**Definition:** `circulatingSupply = totalSupply − balanceOf(operator)`

The operator address acts as the treasury. Tokens minted to the operator are "not yet in circulation." When the operator transfers tokens to investors, those tokens enter circulation. This is a derived value — no extra state variable, so it can never go out of sync.

A **custom checkpoint** (`Checkpoints.Trace208`) records the circulating supply at each block where it changes. This provides `getPastCirculatingSupply(timepoint)` for the yield distributor to use as the correct denominator.

### 2. ERC20Votes and auto-delegation

The yield distributor needs historical per-holder balances. OpenZeppelin v5's `ERC20Votes` provides `getPastVotes(account, timepoint)` backed by efficient checkpoints.

**Auto-delegation:** Every non-operator recipient is automatically self-delegated in the `_update` hook before the token transfer executes. This ensures `getPastVotes(investor, block)` always equals their actual balance at that block — investors don't need to manually delegate.

**Operator exclusion:** The operator is _never_ auto-delegated. This means:
- `getPastVotes(operator, timepoint)` always returns 0
- The operator cannot claim yield
- `getPastTotalSupply(timepoint)` includes operator tokens (it tracks all minted supply), which is why we use the custom `getPastCirculatingSupply` instead

### 3. Yield snapshot timing

Snapshot block = `block.number − 1`. This satisfies the ERC-5805 requirement that `getPastVotes` only accepts past timepoints, and prevents same-block manipulation (no one can buy tokens and open a round in the same transaction to claim yield they weren't entitled to).

### 4. Integer division dust

When yield doesn't divide evenly (e.g., 100 USDT among 3 holders → 33.333333 each), the remainder (1 USDT-wei in this case) stays in the contract. This is standard for proportional distribution systems and avoids the complexity of remainder-chasing algorithms.

### 5. Escrow model for secondary market

Listed tokens are transferred into the market contract (escrow) at listing time. This guarantees fills — no phantom listings where the seller has already moved their tokens.

**Trade-off:** Escrowed tokens lose their voting power for yield snapshots while listed, since the market contract is not self-delegated. Sellers should claim outstanding yield before creating a listing. This is documented in the contract's NatSpec and is an intentional simplification. Alternative designs (no escrow, `transferFrom` at buy time) introduce phantom-listing risk and require sellers to maintain both token balance and allowance.

### 6. USDT pricing convention

`pricePerToken` in the secondary market is denominated in USDT smallest units (6 decimals) per whole MAT token (1e18 token-units). Total cost = `quantity × pricePerToken / 1e18`. This allows sub-token purchases without loss of precision for practical amounts.

### 7. Reorg handling

The indexer stores `blockNumber` and `blockHash` with every persisted event. On each poll cycle:

1. Check if the last processed block's hash still matches what the chain reports.
2. If not, walk backwards to find the fork point.
3. Delete all documents with `blockNumber > forkBlock`.
4. Re-index from the fork point.

Upserts keyed on `(txHash, logIndex)` ensure idempotent re-processing — reindexing the same block twice doesn't create duplicates.

### 8. Off-chain unclaimed yield

The exact unclaimed amount per wallet requires on-chain `getPastVotes` calls (per round × per holder). The REST endpoint returns the list of unclaimed rounds plus their total amounts. Precise per-holder figures can be fetched by calling the contract's `unclaimedYield(holder, matToken)` view function directly, or computed on the frontend.

---

## Acknowledged trade-offs

| Area | Trade-off | Mitigation |
|------|-----------|------------|
| Escrow voting power | Listed tokens don't earn yield | UI should prompt sellers to claim yield first |
| `unclaimedYield` gas | On-chain view iterates all rounds | Backend computes off-chain; view is free for callers |
| Operator immutability | Operator address cannot be changed | Simplifies trust model; upgrade path would use proxy pattern |
| Yield dust | Integer division leaves residual wei | Amounts are negligible; standard for proportional systems |
| Indexer single-chain | Only tracks chainId=1 | Sufficient for local Hardhat; multi-chain would add a config map |
