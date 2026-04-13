/**
 * Seed script — exercises every contract action the indexer tracks.
 *
 * Events generated:
 *   MATToken        → Transfer  (mint, investor-to-investor, escrow, buy)
 *   YieldDistributor → RoundOpened, YieldClaimed
 *   SecondaryMarket  → Listed, Purchased, ListingCancelled
 *
 * Usage:
 *   1. Start a local Hardhat node:       npx hardhat node
 *   2. Deploy contracts:                 npx hardhat ignition deploy ignition/modules/Deploy.ts --network localhost
 *   3. Update ADDRESSES below if needed
 *   4. Run this script:                  npx tsx scripts/seed.ts
 */

import {
  createPublicClient,
  createWalletClient,
  http,
  parseEther,
  parseUnits,
  type Address,
} from "viem";
import { hardhat } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";

import MATTokenArtifact from "../artifacts/contracts/MATToken.sol/MATToken.json";
import MockUSDTArtifact from "../artifacts/contracts/mocks/MockUSDT.sol/MockUSDT.json";
import YieldDistributorArtifact from "../artifacts/contracts/YieldDistributor.sol/YieldDistributor.json";
import SecondaryMarketArtifact from "../artifacts/contracts/SecondaryMarket.sol/SecondaryMarket.json";

// ─────────────────────── Configuration ───────────────────────

const RPC_URL = "http://127.0.0.1:8545";

const ADDRESSES = {
  matToken: "0x5FbDB2315678afecb367f032d93F642f64180aa3" as Address,
  yieldDistributor: "0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9" as Address,
  secondaryMarket: "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0" as Address,
};

const PRIVATE_KEYS = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
] as const;

// ─────────────────────── ABIs (from compiled artifacts) ──────

const matTokenAbi = MATTokenArtifact.abi;
const mockUsdtAbi = MockUSDTArtifact.abi;
const yieldDistributorAbi = YieldDistributorArtifact.abi;
const secondaryMarketAbi = SecondaryMarketArtifact.abi;

// ─────────────────────── Helpers ─────────────────────────────

function log(icon: string, msg: string) {
  console.log(`  ${icon}  ${msg}`);
}

function header(title: string) {
  console.log(`\n${"─".repeat(60)}\n  ${title}\n${"─".repeat(60)}`);
}

async function mine(client: ReturnType<typeof createPublicClient>) {
  await (client as any).request({ method: "evm_mine" });
}

// ─────────────────────── Main ────────────────────────────────

async function main() {
  const transport = http(RPC_URL);

  const publicClient = createPublicClient({ chain: hardhat, transport });

  const [operatorAccount, investor1Account, investor2Account] =
    PRIVATE_KEYS.map((k) => privateKeyToAccount(k));

  const operatorWallet = createWalletClient({
    account: operatorAccount,
    chain: hardhat,
    transport,
  });
  const investor1Wallet = createWalletClient({
    account: investor1Account,
    chain: hardhat,
    transport,
  });
  const investor2Wallet = createWalletClient({
    account: investor2Account,
    chain: hardhat,
    transport,
  });

  const operator = operatorAccount.address;
  const investor1 = investor1Account.address;
  const investor2 = investor2Account.address;

  // Discover MockUSDT address from YieldDistributor
  const usdtAddress = (await publicClient.readContract({
    address: ADDRESSES.yieldDistributor,
    abi: yieldDistributorAbi,
    functionName: "usdt",
  })) as Address;

  console.log("\n  ShipFinex Seed Script");
  console.log("  =====================");
  console.log(`  Operator :  ${operator}`);
  console.log(`  Investor1:  ${investor1}`);
  console.log(`  Investor2:  ${investor2}`);
  console.log(`  MATToken :  ${ADDRESSES.matToken}`);
  console.log(`  MockUSDT :  ${usdtAddress}`);
  console.log(`  Yield    :  ${ADDRESSES.yieldDistributor}`);
  console.log(`  Market   :  ${ADDRESSES.secondaryMarket}`);

  // ────────────────── 1. MATToken: Transfers ──────────────────

  header("1. MATToken — Mint & Transfer  →  Transfer events");

  // Mint 10,000 MAT to operator (treasury)
  let hash = await operatorWallet.writeContract({
    address: ADDRESSES.matToken,
    abi: matTokenAbi,
    functionName: "mint",
    args: [operator, parseEther("10000")],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Minted 10,000 MAT to operator (treasury)  [Transfer from 0x0]`);

  // KYC-approve both investors
  hash = await operatorWallet.writeContract({
    address: ADDRESSES.matToken,
    abi: matTokenAbi,
    functionName: "approveAddress",
    args: [investor1],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `KYC-approved investor1`);

  hash = await operatorWallet.writeContract({
    address: ADDRESSES.matToken,
    abi: matTokenAbi,
    functionName: "approveAddress",
    args: [investor2],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `KYC-approved investor2`);

  // Transfer MAT from operator → investors
  hash = await operatorWallet.writeContract({
    address: ADDRESSES.matToken,
    abi: matTokenAbi,
    functionName: "transfer",
    args: [investor1, parseEther("3000")],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Transferred 3,000 MAT to investor1  [Transfer]`);

  hash = await operatorWallet.writeContract({
    address: ADDRESSES.matToken,
    abi: matTokenAbi,
    functionName: "transfer",
    args: [investor2, parseEther("2000")],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Transferred 2,000 MAT to investor2  [Transfer]`);

  // Mine an extra block so getPastCirculatingSupply works at snapshot
  await mine(publicClient);

  // ────────── 2. YieldDistributor: RoundOpened + YieldClaimed ──────────

  header("2. YieldDistributor — Open Round & Claim  →  RoundOpened, YieldClaimed");

  const yieldAmount = parseUnits("1000", 6); // 1,000 USDT

  // Mint USDT to operator
  hash = await operatorWallet.writeContract({
    address: usdtAddress,
    abi: mockUsdtAbi,
    functionName: "mint",
    args: [operator, yieldAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Minted 1,000 USDT to operator`);

  // Approve YieldDistributor to spend USDT
  hash = await operatorWallet.writeContract({
    address: usdtAddress,
    abi: mockUsdtAbi,
    functionName: "approve",
    args: [ADDRESSES.yieldDistributor, yieldAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Operator approved YieldDistributor for 1,000 USDT`);

  // Open yield round
  hash = await operatorWallet.writeContract({
    address: ADDRESSES.yieldDistributor,
    abi: yieldDistributorAbi,
    functionName: "openRound",
    args: [ADDRESSES.matToken, yieldAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Opened yield round #0 with 1,000 USDT  [RoundOpened]`);

  // Investor1 claims yield
  hash = await investor1Wallet.writeContract({
    address: ADDRESSES.yieldDistributor,
    abi: yieldDistributorAbi,
    functionName: "claim",
    args: [0n],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Investor1 claimed yield from round #0  [YieldClaimed]`);

  // Investor2 claims yield
  hash = await investor2Wallet.writeContract({
    address: ADDRESSES.yieldDistributor,
    abi: yieldDistributorAbi,
    functionName: "claim",
    args: [0n],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Investor2 claimed yield from round #0  [YieldClaimed]`);

  // ────────── 3. SecondaryMarket: Listed + Purchased ──────────

  header("3. SecondaryMarket — List & Buy  →  Listed, Purchased");

  const listQuantity = parseEther("500");
  const pricePerToken = parseUnits("2", 6); // 2 USDT per whole MAT token

  // Investor1 approves SecondaryMarket for MAT tokens
  hash = await investor1Wallet.writeContract({
    address: ADDRESSES.matToken,
    abi: matTokenAbi,
    functionName: "approve",
    args: [ADDRESSES.secondaryMarket, listQuantity],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Investor1 approved SecondaryMarket for 500 MAT`);

  // Investor1 lists 500 MAT at 2 USDT each
  hash = await investor1Wallet.writeContract({
    address: ADDRESSES.secondaryMarket,
    abi: secondaryMarketAbi,
    functionName: "list",
    args: [ADDRESSES.matToken, listQuantity, pricePerToken],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Investor1 listed 500 MAT at 2 USDT/token  [Listed]`);

  // Investor2 buys 200 MAT from listing #0
  const buyQuantity = parseEther("200");
  // totalCost = 200e18 * 2e6 / 1e18 = 400e6 = 400 USDT
  const buyCost = parseUnits("400", 6);

  // Mint USDT to investor2 and approve market
  hash = await operatorWallet.writeContract({
    address: usdtAddress,
    abi: mockUsdtAbi,
    functionName: "mint",
    args: [investor2, buyCost],
  });
  await publicClient.waitForTransactionReceipt({ hash });

  hash = await investor2Wallet.writeContract({
    address: usdtAddress,
    abi: mockUsdtAbi,
    functionName: "approve",
    args: [ADDRESSES.secondaryMarket, buyCost],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Investor2 funded with 400 USDT and approved market`);

  // Buy
  hash = await investor2Wallet.writeContract({
    address: ADDRESSES.secondaryMarket,
    abi: secondaryMarketAbi,
    functionName: "buy",
    args: [0n, buyQuantity],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Investor2 bought 200 MAT from listing #0  [Purchased]`);

  // ────────── 4. SecondaryMarket: ListingCancelled ──────────

  header("4. SecondaryMarket — List & Cancel  →  Listed, ListingCancelled");

  const cancelQuantity = parseEther("100");

  // Investor2 lists 100 MAT then cancels
  hash = await investor2Wallet.writeContract({
    address: ADDRESSES.matToken,
    abi: matTokenAbi,
    functionName: "approve",
    args: [ADDRESSES.secondaryMarket, cancelQuantity],
  });
  await publicClient.waitForTransactionReceipt({ hash });

  hash = await investor2Wallet.writeContract({
    address: ADDRESSES.secondaryMarket,
    abi: secondaryMarketAbi,
    functionName: "list",
    args: [ADDRESSES.matToken, cancelQuantity, pricePerToken],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Investor2 listed 100 MAT at 2 USDT/token  [Listed]`);

  // Cancel listing #1
  hash = await investor2Wallet.writeContract({
    address: ADDRESSES.secondaryMarket,
    abi: secondaryMarketAbi,
    functionName: "cancel",
    args: [1n],
  });
  await publicClient.waitForTransactionReceipt({ hash });
  log("✓", `Investor2 cancelled listing #1  [ListingCancelled]`);

  // ────────── Summary ──────────

  header("Done! Events generated for the indexer");
  console.log(`
  Transfer (MATToken)
    • Mint 10,000 MAT to operator          (from 0x0)
    • Transfer 3,000 MAT to investor1
    • Transfer 2,000 MAT to investor2
    • Escrow 500 MAT into market            (list)
    • 200 MAT from market to investor2      (buy)
    • Escrow 100 MAT into market            (list)
    • 100 MAT returned to investor2         (cancel)

  RoundOpened (YieldDistributor)
    • Round #0: 1,000 USDT

  YieldClaimed (YieldDistributor)
    • Investor1 claimed round #0
    • Investor2 claimed round #0

  Listed (SecondaryMarket)
    • Listing #0: 500 MAT at 2 USDT
    • Listing #1: 100 MAT at 2 USDT

  Purchased (SecondaryMarket)
    • Listing #0: 200 MAT bought by investor2

  ListingCancelled (SecondaryMarket)
    • Listing #1 cancelled

  Check the API:
    curl http://localhost:3000/api/transactions/${operator}
    curl http://localhost:3000/api/transactions/${investor1}
    curl http://localhost:3000/api/yield/rounds/${ADDRESSES.matToken}
    curl http://localhost:3000/api/yield/unclaimed/${investor1}
    curl http://localhost:3000/api/market/listings/${ADDRESSES.matToken}
    curl http://localhost:3000/api/market/listings/${ADDRESSES.matToken}/all
`);
}

main().catch((err) => {
  console.error("\n  ✗ Seed failed:", err.message || err);
  process.exit(1);
});
