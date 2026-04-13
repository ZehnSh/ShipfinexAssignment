// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MATToken} from "../../contracts/MATToken.sol";
import {SecondaryMarket} from "../../contracts/SecondaryMarket.sol";
import {MockUSDT} from "../../contracts/mocks/MockUSDT.sol";

contract SecondaryMarketFuzzTest is Test {
    MATToken mat;
    MockUSDT usdt;
    SecondaryMarket market;

    address operator;
    address seller;
    address buyer;

    function setUp() public {
        operator = address(this);
        seller = makeAddr("seller");
        buyer = makeAddr("buyer");

        mat = new MATToken("Vessel Alpha MAT", "VAMT");
        usdt = new MockUSDT();
        market = new SecondaryMarket(address(usdt));

        mat.approveAddress(seller);
        mat.approveAddress(buyer);
        mat.approveAddress(address(market));

        mat.mint(seller, 10_000e18);
    }

    // ──────────────── List ────────────────

    function testFuzz_list(uint256 qty, uint256 price) public {
        qty = bound(qty, 1, 10_000e18);
        price = bound(price, 1, 1e12);

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        market.list(address(mat), qty, price);
        vm.stopPrank();

        (address s, bool active, address token, uint256 q, uint256 p) = market.listings(0);
        assertEq(s, seller);
        assertTrue(active);
        assertEq(token, address(mat));
        assertEq(q, qty);
        assertEq(p, price);
        assertEq(mat.balanceOf(address(market)), qty, "escrow balance");
    }

    function testFuzz_listZeroQuantity_reverts(uint256 price) public {
        price = bound(price, 1, 1e12);

        vm.startPrank(seller);
        mat.approve(address(market), 1e18);
        vm.expectRevert(SecondaryMarket.ZeroValue.selector);
        market.list(address(mat), 0, price);
        vm.stopPrank();
    }

    function testFuzz_listZeroPrice_reverts(uint256 qty) public {
        qty = bound(qty, 1, 10_000e18);

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        vm.expectRevert(SecondaryMarket.ZeroValue.selector);
        market.list(address(mat), qty, 0);
        vm.stopPrank();
    }

    // ──────────────── Buy — partial ────────────────

    function testFuzz_buyPartial(uint256 listQty, uint256 buyQty, uint256 price) public {
        listQty = bound(listQty, 2e18, 10_000e18);
        price = bound(price, 1e6, 1e12); // min 1 USDT per token to avoid zero totalPrice
        buyQty = bound(buyQty, 1e18, listQty - 1e18);

        vm.startPrank(seller);
        mat.approve(address(market), listQty);
        market.list(address(mat), listQty, price);
        vm.stopPrank();

        uint256 totalCost = (buyQty * price) / 1e18;
        vm.assume(totalCost > 0);

        usdt.mint(buyer, totalCost);
        vm.startPrank(buyer);
        usdt.approve(address(market), totalCost);
        market.buy(0, buyQty);
        vm.stopPrank();

        (,bool active,, uint256 remaining,) = market.listings(0);
        assertTrue(active, "partial fill should stay active");
        assertEq(remaining, listQty - buyQty);
        assertEq(mat.balanceOf(buyer), buyQty);
    }

    // ──────────────── Buy — full ────────────────

    function testFuzz_buyFull(uint256 qty, uint256 price) public {
        qty = bound(qty, 1e18, 10_000e18);
        price = bound(price, 1e6, 1e12);

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        market.list(address(mat), qty, price);
        vm.stopPrank();

        uint256 totalCost = (qty * price) / 1e18;
        vm.assume(totalCost > 0);

        usdt.mint(buyer, totalCost);
        vm.startPrank(buyer);
        usdt.approve(address(market), totalCost);
        market.buy(0, qty);
        vm.stopPrank();

        (,bool active,, uint256 remaining,) = market.listings(0);
        assertFalse(active, "full fill should deactivate");
        assertEq(remaining, 0);
        assertEq(mat.balanceOf(buyer), qty);
    }

    // ──────────────── Cancel ────────────────

    function testFuzz_cancel(uint256 qty, uint256 price) public {
        qty = bound(qty, 1, 10_000e18);
        price = bound(price, 1, 1e12);

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        market.list(address(mat), qty, price);
        vm.stopPrank();

        uint256 balBefore = mat.balanceOf(seller);

        vm.prank(seller);
        market.cancel(0);

        (,bool active,, uint256 remaining,) = market.listings(0);
        assertFalse(active);
        assertEq(remaining, 0);
        assertEq(mat.balanceOf(seller), balBefore + qty, "tokens returned to seller");
    }

    // ──────────────── Access control ────────────────

    function testFuzz_buyUnapproved_reverts(uint256 qty, uint256 price, address randomBuyer) public {
        qty = bound(qty, 1e18, 10_000e18);
        price = bound(price, 1e6, 1e12);
        vm.assume(randomBuyer != seller);
        vm.assume(randomBuyer != buyer);
        vm.assume(randomBuyer != operator);
        vm.assume(randomBuyer != address(market));
        vm.assume(randomBuyer != address(0));

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        market.list(address(mat), qty, price);
        vm.stopPrank();

        uint256 totalCost = (qty * price) / 1e18;
        vm.assume(totalCost > 0);
        usdt.mint(randomBuyer, totalCost);

        vm.startPrank(randomBuyer);
        usdt.approve(address(market), totalCost);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.BuyerNotApproved.selector, randomBuyer));
        market.buy(0, qty);
        vm.stopPrank();
    }

    function testFuzz_cancelNotSeller_reverts(uint256 qty, uint256 price, address notSeller) public {
        qty = bound(qty, 1, 10_000e18);
        price = bound(price, 1, 1e12);
        vm.assume(notSeller != seller);

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        market.list(address(mat), qty, price);
        vm.stopPrank();

        vm.prank(notSeller);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.NotSeller.selector, 0));
        market.cancel(0);
    }

    // ──────────────── Constructor revert ────────────────

    function test_constructorZeroAddress_reverts() public {
        vm.expectRevert(SecondaryMarket.ZeroAddress.selector);
        new SecondaryMarket(address(0));
    }

    // ──────────────── List revert — zero address ────────────────

    function test_listZeroMatToken_reverts() public {
        vm.startPrank(seller);
        vm.expectRevert(SecondaryMarket.ZeroAddress.selector);
        market.list(address(0), 100e18, 1e6);
        vm.stopPrank();
    }

    // ──────────────── Buy reverts ────────────────

    function test_buyInactiveListing_reverts() public {
        vm.startPrank(seller);
        mat.approve(address(market), 100e18);
        market.list(address(mat), 100e18, 1e6);
        market.cancel(0);
        vm.stopPrank();

        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.ListingNotActive.selector, 0));
        market.buy(0, 100e18);
    }

    function test_buyZeroQuantity_reverts() public {
        vm.startPrank(seller);
        mat.approve(address(market), 100e18);
        market.list(address(mat), 100e18, 1e6);
        vm.stopPrank();

        vm.prank(buyer);
        vm.expectRevert(SecondaryMarket.ZeroValue.selector);
        market.buy(0, 0);
    }

    function testFuzz_buyExceedsAvailable_reverts(uint256 listQty, uint256 buyQty) public {
        listQty = bound(listQty, 1e18, 5_000e18);
        buyQty = bound(buyQty, listQty + 1, 10_000e18);

        vm.startPrank(seller);
        mat.approve(address(market), listQty);
        market.list(address(mat), listQty, 1e6);
        vm.stopPrank();

        usdt.mint(buyer, buyQty * 1e6 / 1e18 + 1e6);
        vm.startPrank(buyer);
        usdt.approve(address(market), type(uint256).max);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.InsufficientListingQuantity.selector, 0, listQty, buyQty));
        market.buy(0, buyQty);
        vm.stopPrank();
    }

    function test_buyInvalidTotalPrice_reverts() public {
        // Tiny quantity * tiny price / 1e18 = 0 → InvalidTotalPrice
        vm.startPrank(seller);
        mat.approve(address(market), 1);
        market.list(address(mat), 1, 1);
        vm.stopPrank();

        vm.prank(buyer);
        vm.expectRevert(SecondaryMarket.InvalidTotalPrice.selector);
        market.buy(0, 1);
    }

    // ──────────────── Cancel reverts ────────────────

    function test_cancelInactiveListing_reverts() public {
        vm.startPrank(seller);
        mat.approve(address(market), 100e18);
        market.list(address(mat), 100e18, 1e6);
        market.cancel(0);
        vm.stopPrank();

        vm.prank(seller);
        vm.expectRevert(abi.encodeWithSelector(SecondaryMarket.ListingNotActive.selector, 0));
        market.cancel(0);
    }

    // ──────────────── Price calculation ────────────────

    function testFuzz_priceCalculation(uint256 qty, uint256 price) public {
        qty = bound(qty, 1e18, 10_000e18);
        price = bound(price, 1e6, 1e12);

        uint256 totalPrice = (qty * price) / 1e18;
        vm.assume(totalPrice > 0);

        vm.startPrank(seller);
        mat.approve(address(market), qty);
        market.list(address(mat), qty, price);
        vm.stopPrank();

        usdt.mint(buyer, totalPrice);
        uint256 sellerBalBefore = usdt.balanceOf(seller);

        vm.startPrank(buyer);
        usdt.approve(address(market), totalPrice);
        market.buy(0, qty);
        vm.stopPrank();

        assertEq(usdt.balanceOf(seller) - sellerBalBefore, totalPrice, "seller received correct USDT");
        assertEq(usdt.balanceOf(address(market)), 0, "market holds no USDT");
    }
}
