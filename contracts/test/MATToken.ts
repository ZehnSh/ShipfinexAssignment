import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { parseEther, getAddress } from "viem";

describe("MATToken", async function () {
  const { viem } = await network.connect();
  const publicClient = await viem.getPublicClient();
  const [operator, investor1, investor2, unapproved] =
    await viem.getWalletClients();

  async function deployMAT() {
    const mat = await viem.deployContract("MATToken", [
      "Vessel Alpha MAT",
      "VAMT",
    ]);
    // Approve investors
    await mat.write.approveAddress([investor1.account.address]);
    await mat.write.approveAddress([investor2.account.address]);
    return mat;
  }

  // ──────────────── Deployment ────────────────

  describe("Deployment", async function () {
    it("sets the deployer as operator and approves them", async function () {
      const mat = await viem.deployContract("MATToken", [
        "Vessel Alpha MAT",
        "VAMT",
      ]);
      assert.equal(
        getAddress(await mat.read.operator()),
        getAddress(operator.account.address),
      );
      assert.equal(
        await mat.read.approvedAddresses([operator.account.address]),
        true,
      );
    });

    it("has correct name, symbol, and 18 decimals", async function () {
      const mat = await viem.deployContract("MATToken", [
        "Vessel Alpha MAT",
        "VAMT",
      ]);
      assert.equal(await mat.read.name(), "Vessel Alpha MAT");
      assert.equal(await mat.read.symbol(), "VAMT");
      assert.equal(await mat.read.decimals(), 18);
    });

    it("starts with zero total and circulating supply", async function () {
      const mat = await viem.deployContract("MATToken", [
        "Vessel Alpha MAT",
        "VAMT",
      ]);
      assert.equal(await mat.read.totalSupply(), 0n);
      assert.equal(await mat.read.circulatingSupply(), 0n);
    });
  });

  // ──────────────── Minting ────────────────

  describe("Minting", async function () {
    it("operator can mint to an approved investor", async function () {
      const mat = await deployMAT();
      const amount = parseEther("1000");
      await mat.write.mint([investor1.account.address, amount]);
      assert.equal(
        await mat.read.balanceOf([investor1.account.address]),
        amount,
      );
    });

    it("minting to operator increases totalSupply but not circulatingSupply", async function () {
      const mat = await deployMAT();
      const amount = parseEther("5000");
      await mat.write.mint([operator.account.address, amount]);
      assert.equal(await mat.read.totalSupply(), amount);
      assert.equal(await mat.read.circulatingSupply(), 0n);
    });

    it("minting to investor increases both totalSupply and circulatingSupply", async function () {
      const mat = await deployMAT();
      const amount = parseEther("1000");
      await mat.write.mint([investor1.account.address, amount]);
      assert.equal(await mat.read.totalSupply(), amount);
      assert.equal(await mat.read.circulatingSupply(), amount);
    });

    it("reverts when non-operator calls mint", async function () {
      const mat = await deployMAT();
      const matAsInvestor = await viem.getContractAt("MATToken", mat.address, {
        client: { wallet: investor1 },
      });
      await viem.assertions.revertWithCustomError(
        matAsInvestor.write.mint([investor1.account.address, parseEther("1")]),
        mat,
        "Unauthorized",
      );
    });

    it("reverts when minting to unapproved address", async function () {
      const mat = await deployMAT();
      await viem.assertions.revertWithCustomError(
        mat.write.mint([unapproved.account.address, parseEther("1")]),
        mat,
        "RecipientNotApproved",
      );
    });
  });

  // ──────────────── Burning ────────────────

  describe("Burning", async function () {
    it("operator can burn investor tokens", async function () {
      const mat = await deployMAT();
      const amount = parseEther("1000");
      await mat.write.mint([investor1.account.address, amount]);
      await mat.write.burn([investor1.account.address, parseEther("400")]);
      assert.equal(
        await mat.read.balanceOf([investor1.account.address]),
        parseEther("600"),
      );
      assert.equal(await mat.read.totalSupply(), parseEther("600"));
      assert.equal(await mat.read.circulatingSupply(), parseEther("600"));
    });

    it("operator can burn own tokens (circulating unchanged)", async function () {
      const mat = await deployMAT();
      await mat.write.mint([operator.account.address, parseEther("500")]);
      await mat.write.mint([investor1.account.address, parseEther("300")]);
      await mat.write.burn([operator.account.address, parseEther("200")]);
      assert.equal(await mat.read.totalSupply(), parseEther("600"));
      assert.equal(await mat.read.circulatingSupply(), parseEther("300"));
    });

    it("reverts when non-operator calls burn", async function () {
      const mat = await deployMAT();
      await mat.write.mint([investor1.account.address, parseEther("100")]);
      const matAsInvestor = await viem.getContractAt("MATToken", mat.address, {
        client: { wallet: investor1 },
      });
      await viem.assertions.revertWithCustomError(
        matAsInvestor.write.burn([
          investor1.account.address,
          parseEther("100"),
        ]),
        mat,
        "Unauthorized",
      );
    });
  });

  // ──────────────── Transfer Restrictions ────────────────

  describe("Transfer restrictions", async function () {
    it("approved investor can transfer to another approved investor", async function () {
      const mat = await deployMAT();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);
      const matAsInvestor1 = await viem.getContractAt(
        "MATToken",
        mat.address,
        { client: { wallet: investor1 } },
      );
      await matAsInvestor1.write.transfer([
        investor2.account.address,
        parseEther("250"),
      ]);
      assert.equal(
        await mat.read.balanceOf([investor1.account.address]),
        parseEther("750"),
      );
      assert.equal(
        await mat.read.balanceOf([investor2.account.address]),
        parseEther("250"),
      );
    });

    it("rejects transfer to unapproved address", async function () {
      const mat = await deployMAT();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);
      const matAsInvestor1 = await viem.getContractAt(
        "MATToken",
        mat.address,
        { client: { wallet: investor1 } },
      );
      await viem.assertions.revertWithCustomError(
        matAsInvestor1.write.transfer([
          unapproved.account.address,
          parseEther("100"),
        ]),
        mat,
        "RecipientNotApproved",
      );
    });

    it("investor can transfer back to operator", async function () {
      const mat = await deployMAT();
      await mat.write.mint([investor1.account.address, parseEther("500")]);
      const matAsInvestor1 = await viem.getContractAt(
        "MATToken",
        mat.address,
        { client: { wallet: investor1 } },
      );
      await matAsInvestor1.write.transfer([
        operator.account.address,
        parseEther("200"),
      ]);
      assert.equal(await mat.read.circulatingSupply(), parseEther("300"));
    });

    it("transfer between investors does not change circulatingSupply", async function () {
      const mat = await deployMAT();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);
      const before = await mat.read.circulatingSupply();
      const matAsInvestor1 = await viem.getContractAt(
        "MATToken",
        mat.address,
        { client: { wallet: investor1 } },
      );
      await matAsInvestor1.write.transfer([
        investor2.account.address,
        parseEther("500"),
      ]);
      assert.equal(await mat.read.circulatingSupply(), before);
    });
  });

  // ──────────────── Approve / Revoke ────────────────

  describe("Address approval management", async function () {
    it("operator can approve and revoke addresses", async function () {
      const mat = await viem.deployContract("MATToken", [
        "Vessel Alpha MAT",
        "VAMT",
      ]);
      await mat.write.approveAddress([unapproved.account.address]);
      assert.equal(
        await mat.read.approvedAddresses([unapproved.account.address]),
        true,
      );
      await mat.write.revokeAddress([unapproved.account.address]);
      assert.equal(
        await mat.read.approvedAddresses([unapproved.account.address]),
        false,
      );
    });

    it("emits AddressApproved and AddressRevoked events", async function () {
      const mat = await viem.deployContract("MATToken", [
        "Vessel Alpha MAT",
        "VAMT",
      ]);
      await viem.assertions.emitWithArgs(
        mat.write.approveAddress([unapproved.account.address]),
        mat,
        "AddressApproved",
        [getAddress(unapproved.account.address)],
      );
      await viem.assertions.emitWithArgs(
        mat.write.revokeAddress([unapproved.account.address]),
        mat,
        "AddressRevoked",
        [getAddress(unapproved.account.address)],
      );
    });

    it("cannot revoke operator", async function () {
      const mat = await viem.deployContract("MATToken", [
        "Vessel Alpha MAT",
        "VAMT",
      ]);
      await viem.assertions.revertWithCustomError(
        mat.write.revokeAddress([operator.account.address]),
        mat,
        "CannotRevokeOperator",
      );
    });

    it("cannot approve zero address", async function () {
      const mat = await viem.deployContract("MATToken", [
        "Vessel Alpha MAT",
        "VAMT",
      ]);
      await viem.assertions.revertWithCustomError(
        mat.write.approveAddress([
          "0x0000000000000000000000000000000000000000",
        ]),
        mat,
        "ZeroAddress",
      );
    });
  });

  // ──────────────── ERC20Votes / Delegation ────────────────

  describe("Voting and checkpoints", async function () {
    it("auto-delegates investors so getVotes equals balance", async function () {
      const mat = await deployMAT();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);
      assert.equal(
        await mat.read.getVotes([investor1.account.address]),
        parseEther("1000"),
      );
    });

    it("operator has zero votes (never auto-delegated)", async function () {
      const mat = await deployMAT();
      await mat.write.mint([operator.account.address, parseEther("5000")]);
      assert.equal(await mat.read.getVotes([operator.account.address]), 0n);
    });

    it("getPastVotes returns historical balance after block advances", async function () {
      const mat = await deployMAT();
      await mat.write.mint([investor1.account.address, parseEther("1000")]);
      const mintBlock = await publicClient.getBlockNumber();

      // Transfer some tokens to advance a block
      const matAsInvestor1 = await viem.getContractAt(
        "MATToken",
        mat.address,
        { client: { wallet: investor1 } },
      );
      await matAsInvestor1.write.transfer([
        investor2.account.address,
        parseEther("400"),
      ]);

      // At mintBlock, investor1 had 1000 tokens
      assert.equal(
        await mat.read.getPastVotes([investor1.account.address, mintBlock]),
        parseEther("1000"),
      );
    });

    it("getPastCirculatingSupply tracks circulating supply history", async function () {
      const mat = await deployMAT();
      await mat.write.mint([operator.account.address, parseEther("5000")]);
      await mat.write.mint([investor1.account.address, parseEther("2000")]);
      const afterMints = await publicClient.getBlockNumber();

      // Advance one more block
      await mat.write.mint([investor2.account.address, parseEther("1")]);

      const pastCirc = await mat.read.getPastCirculatingSupply([afterMints]);
      assert.equal(pastCirc, parseEther("2000"));
    });
  });
});
