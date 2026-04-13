// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MATToken} from "../../contracts/MATToken.sol";
import {SecondaryMarket} from "../../contracts/SecondaryMarket.sol";
import {MockUSDT} from "../../contracts/mocks/MockUSDT.sol";

// ─────────────────────── Handler ─────────────────────────────

contract SecondaryMarketHandler is Test {
    MATToken public mat;
    MockUSDT public usdt;
    SecondaryMarket public market;

    address public immutable op;
    address[] public actors;

    uint256 public ghost_totalEscrowed;
    uint256 public ghost_listingsCreated;

    constructor(MATToken _mat, MockUSDT _usdt, SecondaryMarket _market) {
        mat = _mat;
        usdt = _usdt;
        market = _market;
        op = mat.operator();

        for (uint256 i; i < 4; i++) {
            address a = makeAddr(string(abi.encodePacked("trader", i)));
            actors.push(a);
            vm.prank(op);
            mat.approveAddress(a);
            vm.prank(op);
            mat.mint(a, 5000e18);
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _pickActor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    // ──── Actions ────

    function list(uint256 actorSeed, uint256 qty, uint256 price) external {
        address seller = _pickActor(actorSeed);
        uint256 bal = mat.balanceOf(seller);
        if (bal == 0) return;

        qty = bound(qty, 1, bal);
        price = bound(price, 1e6, 1e12);

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        market.list(address(mat), qty, price);
        vm.stopPrank();

        ghost_totalEscrowed += qty;
        ghost_listingsCreated++;
    }

    function buy(uint256 buyerSeed, uint256 listingSeed, uint256 qty) external {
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

        ghost_totalEscrowed -= qty;
    }

    function cancel(uint256 actorSeed, uint256 listingSeed) external {
        if (market.nextListingId() == 0) return;

        uint256 listingId = listingSeed % market.nextListingId();
        (address seller, bool active,, uint256 remaining,) = market.listings(listingId);
        if (!active) return;

        address caller = _pickActor(actorSeed);
        if (caller != seller) return;

        vm.prank(seller);
        market.cancel(listingId);

        ghost_totalEscrowed -= remaining;
    }
}

// ─────────────────────── Invariant Test ──────────────────────

contract SecondaryMarketInvariantTest is Test {
    MATToken mat;
    MockUSDT usdt;
    SecondaryMarket market;
    SecondaryMarketHandler handler;

    function setUp() public {
        mat = new MATToken("Vessel Alpha MAT", "VAMT");
        usdt = new MockUSDT();
        market = new SecondaryMarket(address(usdt));

        mat.approveAddress(address(market));

        handler = new SecondaryMarketHandler(mat, usdt, market);
        targetContract(address(handler));
    }

    function invariant_escrowAccounting() public view {
        uint256 sumActive;
        for (uint256 i; i < market.nextListingId(); i++) {
            (, bool active,, uint256 qty,) = market.listings(i);
            if (active) sumActive += qty;
        }
        assertEq(
            mat.balanceOf(address(market)),
            sumActive,
            "MAT escrow balance must match sum of active listing quantities"
        );
    }

    function invariant_escrowMatchesGhost() public view {
        assertEq(
            mat.balanceOf(address(market)),
            handler.ghost_totalEscrowed(),
            "escrow balance must match ghost tracking"
        );
    }

    function invariant_cancelledListingsInactive() public view {
        for (uint256 i; i < market.nextListingId(); i++) {
            (, bool active,, uint256 qty,) = market.listings(i);
            if (!active) {
                assertEq(qty, 0, "inactive listing must have zero quantity");
            }
        }
    }

    function invariant_usdtNeverHeld() public view {
        assertEq(usdt.balanceOf(address(market)), 0, "market should never hold USDT");
    }

    function invariant_listingIdSequential() public view {
        assertEq(market.nextListingId(), handler.ghost_listingsCreated(), "listing ID mismatch");
    }
}
