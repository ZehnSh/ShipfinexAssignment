// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MATToken} from "../../contracts/MATToken.sol";
import {YieldDistributor} from "../../contracts/YieldDistributor.sol";
import {SecondaryMarket} from "../../contracts/SecondaryMarket.sol";
import {MockUSDT} from "../../contracts/mocks/MockUSDT.sol";

// ─────────────────────── Handler ─────────────────────────────
// Drives all three contracts together in random sequences.

contract IntegrationHandler is Test {
    MATToken public mat;
    MockUSDT public usdt;
    YieldDistributor public yd;
    SecondaryMarket public market;

    address public immutable op;
    address[] public actors;

    constructor(
        MATToken _mat,
        MockUSDT _usdt,
        YieldDistributor _yd,
        SecondaryMarket _market
    ) {
        mat = _mat;
        usdt = _usdt;
        yd = _yd;
        market = _market;
        op = mat.operator();

        for (uint256 i; i < 4; i++) {
            address a = makeAddr(string(abi.encodePacked("user", i)));
            actors.push(a);
            vm.prank(op);
            mat.approveAddress(a);
        }

        // Initial token distribution
        for (uint256 i; i < actors.length; i++) {
            vm.prank(op);
            mat.mint(actors[i], 2500e18);
        }
        vm.roll(block.number + 2);
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _pickActor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    // ──── Token actions ────

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 amount) external {
        address from = _pickActor(fromSeed);
        address to = _pickActor(toSeed);
        if (from == to) return;
        uint256 bal = mat.balanceOf(from);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(from);
        mat.transfer(to, amount);
    }

    function mintMore(uint256 actorSeed, uint256 amount) external {
        amount = bound(amount, 1, 1000e18);
        address to = _pickActor(actorSeed);
        vm.prank(op);
        mat.mint(to, amount);
    }

    // ──── Yield actions ────

    function openRound(uint256 amount) external {
        amount = bound(amount, 1, 1e12);
        usdt.mint(op, amount);
        vm.startPrank(op);
        usdt.approve(address(yd), amount);
        yd.openRound(address(mat), amount);
        vm.stopPrank();
    }

    function claimYield(uint256 actorSeed, uint256 roundSeed) external {
        if (yd.nextRoundId() == 0) return;
        address holder = _pickActor(actorSeed);
        uint256 roundId = roundSeed % yd.nextRoundId();
        if (yd.hasClaimed(roundId, holder)) return;

        (, , uint256 snap, ,) = yd.rounds(roundId);
        uint256 votes = mat.getPastVotes(holder, snap);
        if (votes == 0) return;

        vm.prank(holder);
        yd.claim(roundId);
    }

    // ──── Market actions ────

    function listTokens(uint256 actorSeed, uint256 qty, uint256 price) external {
        address seller = _pickActor(actorSeed);
        uint256 bal = mat.balanceOf(seller);
        if (bal == 0) return;
        qty = bound(qty, 1, bal);
        price = bound(price, 1e6, 1e12);

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        market.list(address(mat), qty, price);
        vm.stopPrank();
    }

    function buyTokens(uint256 buyerSeed, uint256 listingSeed, uint256 qty) external {
        if (market.nextListingId() == 0) return;
        uint256 listingId = listingSeed % market.nextListingId();
        (, bool active,, uint256 available, uint256 price) = market.listings(listingId);
        if (!active || available == 0) return;

        address buyerAddr = _pickActor(buyerSeed);
        qty = bound(qty, 1, available);
        uint256 totalCost = (qty * price) / 1e18;
        if (totalCost == 0) return;

        usdt.mint(buyerAddr, totalCost);
        vm.startPrank(buyerAddr);
        usdt.approve(address(market), totalCost);
        market.buy(listingId, qty);
        vm.stopPrank();
    }

    function cancelListing(uint256 actorSeed, uint256 listingSeed) external {
        if (market.nextListingId() == 0) return;
        uint256 listingId = listingSeed % market.nextListingId();
        (address seller, bool active,,,) = market.listings(listingId);
        if (!active) return;
        address caller = _pickActor(actorSeed);
        if (caller != seller) return;

        vm.prank(seller);
        market.cancel(listingId);
    }

    // ──── Time progression ────

    function advanceBlock() external {
        vm.roll(block.number + 1);
    }
}

// ─────────────────────── Invariant Test ──────────────────────

contract IntegrationInvariantTest is Test {
    MATToken mat;
    MockUSDT usdt;
    YieldDistributor yd;
    SecondaryMarket market;
    IntegrationHandler handler;

    address operator;

    function setUp() public {
        operator = address(this);

        mat = new MATToken("Vessel Alpha MAT", "VAMT");
        usdt = new MockUSDT();
        yd = new YieldDistributor(address(usdt));
        market = new SecondaryMarket(address(usdt));

        mat.approveAddress(address(market));

        handler = new IntegrationHandler(mat, usdt, yd, market);
        targetContract(address(handler));
    }

    /// Sum of all actor balances + operator balance + market escrow == totalSupply
    function invariant_globalTokenConservation() public view {
        uint256 sum = mat.balanceOf(operator) + mat.balanceOf(address(market));
        for (uint256 i; i < handler.actorCount(); i++) {
            sum += mat.balanceOf(handler.actors(i));
        }
        assertEq(sum, mat.totalSupply(), "token conservation violated");
    }

    /// circulatingSupply identity always holds
    function invariant_circulatingSupplyIdentity() public view {
        assertEq(
            mat.circulatingSupply(),
            mat.totalSupply() - mat.balanceOf(operator),
            "circulatingSupply identity broken"
        );
    }

    /// Escrowed tokens' votes belong to the market address, not to any actor.
    /// The market is auto-self-delegated on first receive, so votes == balance.
    function invariant_escrowedVotesMatchBalance() public view {
        assertEq(
            mat.getVotes(address(market)),
            mat.balanceOf(address(market)),
            "market votes must equal its escrowed balance"
        );
    }

    /// No actor's votes exceed their actual balance (escrow shouldn't inflate votes)
    function invariant_actorVotesNotInflated() public view {
        for (uint256 i; i < handler.actorCount(); i++) {
            address actor = handler.actors(i);
            assertLe(
                mat.getVotes(actor),
                mat.balanceOf(actor),
                "actor votes exceed balance"
            );
        }
    }

    /// Market never holds USDT — it routes directly from buyer to seller
    function invariant_marketNoUsdt() public view {
        assertEq(usdt.balanceOf(address(market)), 0, "market must hold zero USDT");
    }

    /// Yield distributor USDT solvency across the full system
    function invariant_yieldSolvency() public view {
        uint256 unclaimed;
        for (uint256 i; i < yd.nextRoundId(); i++) {
            (, uint256 total,, , uint256 claimed) = yd.rounds(i);
            unclaimed += total - claimed;
        }
        assertGe(
            usdt.balanceOf(address(yd)),
            unclaimed,
            "yield distributor USDT insolvency"
        );
    }
}
