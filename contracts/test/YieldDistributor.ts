import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { parseEther, parseUnits, getAddress } from "viem";

describe("YieldDistributor", async function () {
  const { viem } = await network.connect();
  const publicClient = await viem.getPublicClient();
  const [operator, investor1, investor2, investor3] =
    await viem.getWalletClients();

  const USDT_DECIMALS = 6;
  const usdtUnits = (n: number) => parseUnits(String(n), USDT_DECIMALS);

  async function deployAll() {
    const usdt = await viem.deployContract("MockUSDT");
    const mat = await viem.deployContract("MATToken", [
      "Vessel Alpha MAT",
      "VAMT",
    ]);
    const distributor = await viem.deployContract("YieldDistributor", [
      usdt.address,
    ]);

    // Approve investors
    await mat.write.approveAddress([investor1.account.address]);
    await mat.write.approveAddress([investor2.account.address]);
    await mat.write.approveAddress([investor3.account.address]);

    return { usdt, mat, distributor };
  }

  async function setupRound(
    mat: Awaited<ReturnType<typeof deployAll>>["mat"],
    usdt: Awaited<ReturnType<typeof deployAll>>["usdt"],
    distributor: Awaited<ReturnType<typeof deployAll>>["distributor"],
    inv1Amount: bigint,
    inv2Amount: bigint,
    yieldAmount: bigint,
  ) {
    // Mint MAT tokens to investors
    if (inv1Amount > 0n)
      await mat.write.mint([investor1.account.address, inv1Amount]);
    if (inv2Amount > 0n)
      await mat.write.mint([investor2.account.address, inv2Amount]);

    // Mint USDT to operator and approve distributor
    await usdt.write.mint([operator.account.address, yieldAmount]);
    await usdt.write.approve([distributor.address, yieldAmount]);

    // Open the round
    await distributor.write.openRound([mat.address, yieldAmount]);
  }

  // ──────────────── Opening rounds ────────────────

  describe("Opening rounds", async function () {
    it("opens a round and emits RoundOpened", async function () {
      const { usdt, mat, distributor } = await deployAll();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);

      const yieldAmount = usdtUnits(1000);
      await usdt.write.mint([operator.account.address, yieldAmount]);
      await usdt.write.approve([distributor.address, yieldAmount]);

      const blockNum = await publicClient.getBlockNumber();
      await viem.assertions.emitWithArgs(
        distributor.write.openRound([mat.address, yieldAmount]),
        distributor,
        "RoundOpened",
        [0n, getAddress(mat.address), yieldAmount, blockNum],
      );
    });

    it("transfers USDT from depositor to contract", async function () {
      const { usdt, mat, distributor } = await deployAll();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);

      const yieldAmount = usdtUnits(500);
      await usdt.write.mint([operator.account.address, yieldAmount]);
      await usdt.write.approve([distributor.address, yieldAmount]);
      await distributor.write.openRound([mat.address, yieldAmount]);

      assert.equal(
        await usdt.read.balanceOf([distributor.address]),
        yieldAmount,
      );
    });

    it("reverts with zero amount", async function () {
      const { mat, distributor } = await deployAll();
      await mat.write.mint([investor1.account.address, parseEther("100")]);
      await viem.assertions.revertWithCustomError(
        distributor.write.openRound([mat.address, 0n]),
        distributor,
        "ZeroAmount",
      );
    });

    it("reverts when no circulating supply", async function () {
      const { usdt, mat, distributor } = await deployAll();
      // Mint only to operator (no circulating supply)
      await mat.write.mint([operator.account.address, parseEther("1000")]);

      const yieldAmount = usdtUnits(100);
      await usdt.write.mint([operator.account.address, yieldAmount]);
      await usdt.write.approve([distributor.address, yieldAmount]);

      await viem.assertions.revertWithCustomError(
        distributor.write.openRound([mat.address, yieldAmount]),
        distributor,
        "NoCirculatingSupply",
      );
    });
  });

  // ──────────────── Claiming ────────────────

  describe("Claiming yield", async function () {
    it("distributes proportionally to two holders", async function () {
      const { usdt, mat, distributor } = await deployAll();
      // investor1: 750, investor2: 250 → 75% / 25%
      await setupRound(
        mat,
        usdt,
        distributor,
        parseEther("750"),
        parseEther("250"),
        usdtUnits(1000),
      );

      const dist1 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor1 } },
      );
      const dist2 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor2 } },
      );

      await dist1.write.claim([0n]);
      await dist2.write.claim([0n]);

      assert.equal(
        await usdt.read.balanceOf([investor1.account.address]),
        usdtUnits(750),
      );
      assert.equal(
        await usdt.read.balanceOf([investor2.account.address]),
        usdtUnits(250),
      );
    });

    it("emits YieldClaimed on successful claim", async function () {
      const { usdt, mat, distributor } = await deployAll();
      await setupRound(
        mat,
        usdt,
        distributor,
        parseEther("1000"),
        0n,
        usdtUnits(500),
      );

      const dist1 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor1 } },
      );

      await viem.assertions.emitWithArgs(
        dist1.write.claim([0n]),
        distributor,
        "YieldClaimed",
        [0n, getAddress(investor1.account.address), usdtUnits(500)],
      );
    });

    it("reverts on double claim", async function () {
      const { usdt, mat, distributor } = await deployAll();
      await setupRound(
        mat,
        usdt,
        distributor,
        parseEther("1000"),
        0n,
        usdtUnits(500),
      );

      const dist1 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor1 } },
      );
      await dist1.write.claim([0n]);

      await viem.assertions.revertWithCustomError(
        dist1.write.claim([0n]),
        distributor,
        "AlreadyClaimed",
      );
    });

    it("reverts when holder had zero balance at snapshot", async function () {
      const { usdt, mat, distributor } = await deployAll();
      // Only investor1 has tokens
      await setupRound(
        mat,
        usdt,
        distributor,
        parseEther("1000"),
        0n,
        usdtUnits(500),
      );

      // investor2 tries to claim (had 0 tokens at snapshot)
      const dist2 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor2 } },
      );

      await viem.assertions.revertWithCustomError(
        dist2.write.claim([0n]),
        distributor,
        "NothingToClaim",
      );
    });

    it("reverts with invalid round ID", async function () {
      const { distributor } = await deployAll();
      const dist1 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor1 } },
      );

      await viem.assertions.revertWithCustomError(
        dist1.write.claim([99n]),
        distributor,
        "InvalidRound",
      );
    });
  });

  // ──────────────── Multiple rounds ────────────────

  describe("Multiple rounds", async function () {
    it("holder can claim from multiple independent rounds", async function () {
      const { usdt, mat, distributor } = await deployAll();

      // Mint tokens to investor1
      await mat.write.mint([investor1.account.address, parseEther("1000")]);

      // Round 0: 100 USDT
      await usdt.write.mint([operator.account.address, usdtUnits(100)]);
      await usdt.write.approve([distributor.address, usdtUnits(100)]);
      await distributor.write.openRound([mat.address, usdtUnits(100)]);

      // Round 1: 200 USDT
      await usdt.write.mint([operator.account.address, usdtUnits(200)]);
      await usdt.write.approve([distributor.address, usdtUnits(200)]);
      await distributor.write.openRound([mat.address, usdtUnits(200)]);

      const dist1 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor1 } },
      );

      // Claim round 1 first, then round 0 (any order)
      await dist1.write.claim([1n]);
      await dist1.write.claim([0n]);

      assert.equal(
        await usdt.read.balanceOf([investor1.account.address]),
        usdtUnits(300),
      );
    });
  });

  // ──────────────── Unclaimed yield view ────────────────

  describe("Unclaimed yield view", async function () {
    it("returns correct unclaimed total across rounds", async function () {
      const { usdt, mat, distributor } = await deployAll();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);

      // Two rounds
      await usdt.write.mint([operator.account.address, usdtUnits(600)]);
      await usdt.write.approve([distributor.address, usdtUnits(600)]);
      await distributor.write.openRound([mat.address, usdtUnits(400)]);
      await distributor.write.openRound([mat.address, usdtUnits(200)]);

      const unclaimed = await distributor.read.unclaimedYield([
        investor1.account.address,
        mat.address,
      ]);
      assert.equal(unclaimed, usdtUnits(600));

      // Claim one round
      const dist1 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor1 } },
      );
      await dist1.write.claim([0n]);

      const unclaimedAfter = await distributor.read.unclaimedYield([
        investor1.account.address,
        mat.address,
      ]);
      assert.equal(unclaimedAfter, usdtUnits(200));
    });

    it("returns zero for address with no tokens", async function () {
      const { usdt, mat, distributor } = await deployAll();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);
      await usdt.write.mint([operator.account.address, usdtUnits(100)]);
      await usdt.write.approve([distributor.address, usdtUnits(100)]);
      await distributor.write.openRound([mat.address, usdtUnits(100)]);

      const unclaimed = await distributor.read.unclaimedYield([
        investor2.account.address,
        mat.address,
      ]);
      assert.equal(unclaimed, 0n);
    });
  });

  // ──────────────── Dust handling ────────────────

  describe("Integer division dust", async function () {
    it("distributes correct amounts with imperfect division", async function () {
      const { usdt, mat, distributor } = await deployAll();
      // Three equal holders, 100 USDT → 33.333333 each, 1 wei dust
      await mat.write.mint([investor1.account.address, parseEther("1")]);
      await mat.write.mint([investor2.account.address, parseEther("1")]);
      await mat.write.mint([investor3.account.address, parseEther("1")]);

      await usdt.write.mint([operator.account.address, usdtUnits(100)]);
      await usdt.write.approve([distributor.address, usdtUnits(100)]);
      await distributor.write.openRound([mat.address, usdtUnits(100)]);

      const expectedPerHolder = 100_000_000n / 3n; // 33_333_333

      const dist1 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor1 } },
      );
      const dist2 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor2 } },
      );
      const dist3 = await viem.getContractAt(
        "YieldDistributor",
        distributor.address,
        { client: { wallet: investor3 } },
      );

      await dist1.write.claim([0n]);
      await dist2.write.claim([0n]);
      await dist3.write.claim([0n]);

      assert.equal(
        await usdt.read.balanceOf([investor1.account.address]),
        expectedPerHolder,
      );
      assert.equal(
        await usdt.read.balanceOf([investor2.account.address]),
        expectedPerHolder,
      );
      assert.equal(
        await usdt.read.balanceOf([investor3.account.address]),
        expectedPerHolder,
      );

      // 1 USDT-wei dust remains in the contract
      const dust =
        usdtUnits(100) - expectedPerHolder * 3n;
      assert.equal(
        await usdt.read.balanceOf([distributor.address]),
        dust,
      );
    });
  });
});
