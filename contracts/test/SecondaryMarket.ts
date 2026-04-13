import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { parseEther, parseUnits, getAddress } from "viem";

describe("SecondaryMarket", async function () {
  const { viem } = await network.connect();
  const [operator, seller, buyer, unapprovedBuyer] =
    await viem.getWalletClients();

  const USDT_DECIMALS = 6;
  const usdtUnits = (n: number) => parseUnits(String(n), USDT_DECIMALS);

  // Price: 100 USDT per whole MAT token (per 1e18 units)
  const PRICE_PER_TOKEN = usdtUnits(100);

  async function deployAll() {
    const usdt = await viem.deployContract("MockUSDT");
    const mat = await viem.deployContract("MATToken", [
      "Vessel Alpha MAT",
      "VAMT",
    ]);
    const market = await viem.deployContract("SecondaryMarket", [
      usdt.address,
    ]);

    // Approve the market contract on MATToken so it can receive escrow
    await mat.write.approveAddress([market.address]);
    // Approve seller and buyer
    await mat.write.approveAddress([seller.account.address]);
    await mat.write.approveAddress([buyer.account.address]);

    return { usdt, mat, market };
  }

  async function setupListing(
    mat: Awaited<ReturnType<typeof deployAll>>["mat"],
    usdt: Awaited<ReturnType<typeof deployAll>>["usdt"],
    market: Awaited<ReturnType<typeof deployAll>>["market"],
    listQty: bigint,
    buyerUsdtAmount: bigint,
  ) {
    // Mint MAT to seller
    await mat.write.mint([seller.account.address, listQty]);

    // Seller approves market to spend MAT
    const matAsSeller = await viem.getContractAt("MATToken", mat.address, {
      client: { wallet: seller },
    });
    await matAsSeller.write.approve([market.address, listQty]);

    // Seller creates listing
    const marketAsSeller = await viem.getContractAt(
      "SecondaryMarket",
      market.address,
      { client: { wallet: seller } },
    );
    await marketAsSeller.write.list([mat.address, listQty, PRICE_PER_TOKEN]);

    // Mint USDT to buyer and approve market
    if (buyerUsdtAmount > 0n) {
      await usdt.write.mint([buyer.account.address, buyerUsdtAmount]);
      const usdtAsBuyer = await viem.getContractAt("MockUSDT", usdt.address, {
        client: { wallet: buyer },
      });
      await usdtAsBuyer.write.approve([market.address, buyerUsdtAmount]);
    }

    return { matAsSeller, marketAsSeller };
  }

  // ──────────────── Listing ────────────────

  describe("Listing", async function () {
    it("creates a listing and escrows tokens", async function () {
      const { usdt, mat, market } = await deployAll();
      const qty = parseEther("10");
      await mat.write.mint([seller.account.address, qty]);

      const matAsSeller = await viem.getContractAt("MATToken", mat.address, {
        client: { wallet: seller },
      });
      await matAsSeller.write.approve([market.address, qty]);

      const marketAsSeller = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: seller } },
      );

      await viem.assertions.emitWithArgs(
        marketAsSeller.write.list([mat.address, qty, PRICE_PER_TOKEN]),
        market,
        "Listed",
        [
          0n,
          getAddress(seller.account.address),
          getAddress(mat.address),
          qty,
          PRICE_PER_TOKEN,
        ],
      );

      // Tokens are in escrow
      assert.equal(await mat.read.balanceOf([market.address]), qty);
      assert.equal(await mat.read.balanceOf([seller.account.address]), 0n);

      // Listing state
      const listing = await market.read.listings([0n]);
      assert.equal(getAddress(listing[0]), getAddress(seller.account.address)); // seller
      assert.equal(listing[1], true); // active
    });

    it("reverts with zero quantity", async function () {
      const { mat, market } = await deployAll();
      const marketAsSeller = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: seller } },
      );
      await viem.assertions.revertWithCustomError(
        marketAsSeller.write.list([mat.address, 0n, PRICE_PER_TOKEN]),
        market,
        "ZeroValue",
      );
    });

    it("reverts with zero price", async function () {
      const { mat, market } = await deployAll();
      await mat.write.mint([seller.account.address, parseEther("10")]);
      const matAsSeller = await viem.getContractAt("MATToken", mat.address, {
        client: { wallet: seller },
      });
      await matAsSeller.write.approve([market.address, parseEther("10")]);

      const marketAsSeller = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: seller } },
      );
      await viem.assertions.revertWithCustomError(
        marketAsSeller.write.list([mat.address, parseEther("10"), 0n]),
        market,
        "ZeroValue",
      );
    });
  });

  // ──────────────── Buying ────────────────

  describe("Buying", async function () {
    it("full purchase transfers tokens and USDT correctly", async function () {
      const { usdt, mat, market } = await deployAll();
      const qty = parseEther("5");
      // 5 tokens at 100 USDT each = 500 USDT
      const totalCost = usdtUnits(500);
      await setupListing(mat, usdt, market, qty, totalCost);

      const marketAsBuyer = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: buyer } },
      );
      await marketAsBuyer.write.buy([0n, qty]);

      // Buyer got the MAT tokens
      assert.equal(await mat.read.balanceOf([buyer.account.address]), qty);
      // Seller got the USDT
      assert.equal(
        await usdt.read.balanceOf([seller.account.address]),
        totalCost,
      );
      // Listing is now inactive
      const listing = await market.read.listings([0n]);
      assert.equal(listing[1], false); // active = false
    });

    it("partial buy decrements quantity and keeps listing active", async function () {
      const { usdt, mat, market } = await deployAll();
      const qty = parseEther("10");
      const buyQty = parseEther("3");
      // 3 tokens at 100 USDT = 300 USDT
      const totalCost = usdtUnits(300);
      await setupListing(mat, usdt, market, qty, usdtUnits(1000));

      const marketAsBuyer = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: buyer } },
      );
      await marketAsBuyer.write.buy([0n, buyQty]);

      assert.equal(await mat.read.balanceOf([buyer.account.address]), buyQty);
      assert.equal(
        await usdt.read.balanceOf([seller.account.address]),
        totalCost,
      );

      // Listing still active with remaining quantity
      const listing = await market.read.listings([0n]);
      assert.equal(listing[1], true); // active
      assert.equal(listing[3], parseEther("7")); // remaining quantity
    });

    it("emits Purchased event", async function () {
      const { usdt, mat, market } = await deployAll();
      const qty = parseEther("2");
      const totalCost = usdtUnits(200);
      await setupListing(mat, usdt, market, qty, totalCost);

      const marketAsBuyer = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: buyer } },
      );
      await viem.assertions.emitWithArgs(
        marketAsBuyer.write.buy([0n, qty]),
        market,
        "Purchased",
        [0n, getAddress(buyer.account.address), qty, totalCost],
      );
    });

    it("rejects unapproved buyer", async function () {
      const { usdt, mat, market } = await deployAll();
      await setupListing(mat, usdt, market, parseEther("5"), 0n);

      // Give unapproved buyer USDT
      await usdt.write.mint([unapprovedBuyer.account.address, usdtUnits(500)]);
      const usdtAsUnapproved = await viem.getContractAt(
        "MockUSDT",
        usdt.address,
        { client: { wallet: unapprovedBuyer } },
      );
      await usdtAsUnapproved.write.approve([market.address, usdtUnits(500)]);

      const marketAsUnapproved = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: unapprovedBuyer } },
      );
      await viem.assertions.revertWithCustomError(
        marketAsUnapproved.write.buy([0n, parseEther("1")]),
        market,
        "BuyerNotApproved",
      );
    });

    it("reverts when buying more than available", async function () {
      const { usdt, mat, market } = await deployAll();
      await setupListing(
        mat,
        usdt,
        market,
        parseEther("5"),
        usdtUnits(10000),
      );

      const marketAsBuyer = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: buyer } },
      );
      await viem.assertions.revertWithCustomError(
        marketAsBuyer.write.buy([0n, parseEther("10")]),
        market,
        "InsufficientListingQuantity",
      );
    });

    it("reverts when buying from inactive listing", async function () {
      const { usdt, mat, market } = await deployAll();
      const qty = parseEther("5");
      await setupListing(mat, usdt, market, qty, usdtUnits(500));

      // Buy all tokens (listing becomes inactive)
      const marketAsBuyer = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: buyer } },
      );
      await marketAsBuyer.write.buy([0n, qty]);

      await viem.assertions.revertWithCustomError(
        marketAsBuyer.write.buy([0n, parseEther("1")]),
        market,
        "ListingNotActive",
      );
    });
  });

  // ──────────────── Cancellation ────────────────

  describe("Cancellation", async function () {
    it("seller can cancel and recover tokens", async function () {
      const { usdt, mat, market } = await deployAll();
      const qty = parseEther("10");
      const { marketAsSeller } = await setupListing(
        mat,
        usdt,
        market,
        qty,
        0n,
      );

      await marketAsSeller.write.cancel([0n]);

      assert.equal(await mat.read.balanceOf([seller.account.address]), qty);
      assert.equal(await mat.read.balanceOf([market.address]), 0n);

      const listing = await market.read.listings([0n]);
      assert.equal(listing[1], false); // active = false
    });

    it("emits ListingCancelled event", async function () {
      const { usdt, mat, market } = await deployAll();
      const { marketAsSeller } = await setupListing(
        mat,
        usdt,
        market,
        parseEther("5"),
        0n,
      );

      await viem.assertions.emitWithArgs(
        marketAsSeller.write.cancel([0n]),
        market,
        "ListingCancelled",
        [0n],
      );
    });

    it("non-seller cannot cancel", async function () {
      const { usdt, mat, market } = await deployAll();
      await setupListing(mat, usdt, market, parseEther("5"), 0n);

      const marketAsBuyer = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: buyer } },
      );
      await viem.assertions.revertWithCustomError(
        marketAsBuyer.write.cancel([0n]),
        market,
        "NotSeller",
      );
    });

    it("cannot cancel already-cancelled listing", async function () {
      const { usdt, mat, market } = await deployAll();
      const { marketAsSeller } = await setupListing(
        mat,
        usdt,
        market,
        parseEther("5"),
        0n,
      );
      await marketAsSeller.write.cancel([0n]);

      await viem.assertions.revertWithCustomError(
        marketAsSeller.write.cancel([0n]),
        market,
        "ListingNotActive",
      );
    });

    it("partial buy then cancel returns remaining tokens", async function () {
      const { usdt, mat, market } = await deployAll();
      const { marketAsSeller } = await setupListing(
        mat,
        usdt,
        market,
        parseEther("10"),
        usdtUnits(10000),
      );

      // Buyer purchases 4 tokens
      const marketAsBuyer = await viem.getContractAt(
        "SecondaryMarket",
        market.address,
        { client: { wallet: buyer } },
      );
      await marketAsBuyer.write.buy([0n, parseEther("4")]);

      // Seller cancels — should recover remaining 6
      await marketAsSeller.write.cancel([0n]);
      assert.equal(
        await mat.read.balanceOf([seller.account.address]),
        parseEther("6"),
      );
    });
  });
});
