// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MATToken} from "../../contracts/MATToken.sol";
import {YieldDistributor} from "../../contracts/YieldDistributor.sol";
import {MockUSDT} from "../../contracts/mocks/MockUSDT.sol";

contract YieldDistributorFuzzTest is Test {
    MATToken mat;
    MockUSDT usdt;
    YieldDistributor yd;

    address operator;
    address investor1;
    address investor2;

    function setUp() public {
        operator = address(this);
        investor1 = makeAddr("investor1");
        investor2 = makeAddr("investor2");

        mat = new MATToken("Vessel Alpha MAT", "VAMT");
        usdt = new MockUSDT();
        yd = new YieldDistributor(address(usdt));

        mat.approveAddress(investor1);
        mat.approveAddress(investor2);
    }

    function _distributeTokensAndAdvance(uint256 inv1Amt, uint256 inv2Amt) internal {
        if (inv1Amt > 0) mat.mint(investor1, inv1Amt);
        if (inv2Amt > 0) mat.mint(investor2, inv2Amt);
        vm.roll(block.number + 1);
    }

    function _fundAndOpenRound(uint256 yieldAmt) internal returns (uint256 roundId) {
        usdt.mint(operator, yieldAmt);
        usdt.approve(address(yd), yieldAmt);
        yd.openRound(address(mat), yieldAmt);
        roundId = yd.nextRoundId() - 1;
    }

    // ──────────────── openRound ────────────────

    function testFuzz_openRound(uint256 yieldAmt) public {
        yieldAmt = bound(yieldAmt, 1, 1e18);

        mat.mint(investor1, 1000e18);
        vm.roll(block.number + 1);

        uint256 roundId = _fundAndOpenRound(yieldAmt);

        (address token, uint256 total, uint256 snap, uint256 circ,) = yd.rounds(roundId);
        assertEq(token, address(mat));
        assertEq(total, yieldAmt);
        assertEq(snap, block.number - 1);
        assertGt(circ, 0);
    }

    function testFuzz_openRoundZeroCirculating_reverts(uint256 yieldAmt) public {
        yieldAmt = bound(yieldAmt, 1, 1e18);

        // Only mint to operator (0 circulating supply)
        mat.mint(operator, 1000e18);
        vm.roll(block.number + 1);

        usdt.mint(operator, yieldAmt);
        usdt.approve(address(yd), yieldAmt);

        vm.expectRevert(YieldDistributor.NoCirculatingSupply.selector);
        yd.openRound(address(mat), yieldAmt);
    }

    function testFuzz_openRoundZeroAmount_reverts() public {
        mat.mint(investor1, 1000e18);
        vm.roll(block.number + 1);

        vm.expectRevert(YieldDistributor.ZeroAmount.selector);
        yd.openRound(address(mat), 0);
    }

    // ──────────────── claim proportional ────────────────

    function testFuzz_claimProportional(uint256 inv1Amt, uint256 inv2Amt, uint256 yieldAmt) public {
        inv1Amt = bound(inv1Amt, 1e18, 1e26);
        inv2Amt = bound(inv2Amt, 1e18, 1e26);
        yieldAmt = bound(yieldAmt, 1, 1e15);

        _distributeTokensAndAdvance(inv1Amt, inv2Amt);

        uint256 roundId = _fundAndOpenRound(yieldAmt);
        (, uint256 totalAmount,, uint256 circ,) = yd.rounds(roundId);

        uint256 snap = block.number - 1;
        uint256 inv1Votes = mat.getPastVotes(investor1, snap);
        uint256 inv2Votes = mat.getPastVotes(investor2, snap);

        uint256 expectedShare1 = (totalAmount * inv1Votes) / circ;
        uint256 expectedShare2 = (totalAmount * inv2Votes) / circ;

        uint256 bal1Before = usdt.balanceOf(investor1);
        vm.prank(investor1);
        yd.claim(roundId);
        assertEq(usdt.balanceOf(investor1) - bal1Before, expectedShare1);

        uint256 bal2Before = usdt.balanceOf(investor2);
        vm.prank(investor2);
        yd.claim(roundId);
        assertEq(usdt.balanceOf(investor2) - bal2Before, expectedShare2);

        // Total claimed should not exceed deposited (dust is ok)
        assertLe(expectedShare1 + expectedShare2, yieldAmt);
    }

    // ──────────────── double claim ────────────────

    function testFuzz_claimTwice_reverts(uint256 yieldAmt) public {
        yieldAmt = bound(yieldAmt, 1, 1e15);

        mat.mint(investor1, 1000e18);
        vm.roll(block.number + 1);

        uint256 roundId = _fundAndOpenRound(yieldAmt);

        vm.prank(investor1);
        yd.claim(roundId);

        vm.prank(investor1);
        vm.expectRevert(abi.encodeWithSelector(YieldDistributor.AlreadyClaimed.selector, roundId, investor1));
        yd.claim(roundId);
    }

    // ──────────────── zero votes ────────────────

    function testFuzz_claimZeroVotes_reverts(uint256 yieldAmt) public {
        yieldAmt = bound(yieldAmt, 1, 1e15);

        mat.mint(investor1, 1000e18);
        vm.roll(block.number + 1);

        uint256 roundId = _fundAndOpenRound(yieldAmt);

        // investor2 had no tokens at snapshot
        vm.prank(investor2);
        vm.expectRevert(abi.encodeWithSelector(YieldDistributor.NothingToClaim.selector, roundId, investor2));
        yd.claim(roundId);
    }

    // ──────────────── invalid round ────────────────

    function testFuzz_claimInvalidRound(uint256 roundId) public {
        roundId = bound(roundId, 0, type(uint256).max);
        vm.assume(roundId >= yd.nextRoundId());

        vm.prank(investor1);
        vm.expectRevert(abi.encodeWithSelector(YieldDistributor.InvalidRound.selector, roundId));
        yd.claim(roundId);
    }

    // ──────────────── openRound revert paths ────────────────

    function test_openRoundZeroAddress_reverts() public {
        usdt.mint(operator, 1000e6);
        usdt.approve(address(yd), 1000e6);
        vm.expectRevert(YieldDistributor.ZeroAddress.selector);
        yd.openRound(address(0), 1000e6);
    }

    function test_constructorZeroAddress_reverts() public {
        vm.expectRevert(YieldDistributor.ZeroAddress.selector);
        new YieldDistributor(address(0));
    }

    // ──────────────── unclaimedYield view ────────────────

    function testFuzz_unclaimedYield(uint256 yieldAmt) public {
        yieldAmt = bound(yieldAmt, 1e6, 1e15);

        mat.mint(investor1, 3000e18);
        mat.mint(investor2, 2000e18);
        vm.roll(block.number + 1);

        _fundAndOpenRound(yieldAmt);

        uint256 unclaimed1 = yd.unclaimedYield(investor1, address(mat));
        uint256 unclaimed2 = yd.unclaimedYield(investor2, address(mat));
        assertGt(unclaimed1, 0, "investor1 should have unclaimed yield");
        assertGt(unclaimed2, 0, "investor2 should have unclaimed yield");
        assertLe(unclaimed1 + unclaimed2, yieldAmt, "unclaimed sum <= deposited");

        // After claim, unclaimed should be 0
        vm.prank(investor1);
        yd.claim(0);
        assertEq(yd.unclaimedYield(investor1, address(mat)), 0, "should be 0 after claim");

        // Unrelated address has 0
        assertEq(yd.unclaimedYield(operator, address(mat)), 0, "operator has no yield");
    }

    function test_unclaimedYieldNoRounds() public view {
        assertEq(yd.unclaimedYield(investor1, address(mat)), 0);
    }

    // ──────────────── multiple rounds ────────────────

    function testFuzz_multipleRounds(uint256 amt1, uint256 amt2) public {
        amt1 = bound(amt1, 1, 1e15);
        amt2 = bound(amt2, 1, 1e15);

        mat.mint(investor1, 1000e18);
        vm.roll(block.number + 1);

        uint256 r0 = _fundAndOpenRound(amt1);
        uint256 r1 = _fundAndOpenRound(amt2);

        assertEq(r0, 0);
        assertEq(r1, 1);
        assertEq(yd.nextRoundId(), 2);

        vm.startPrank(investor1);
        yd.claim(r0);
        yd.claim(r1);
        vm.stopPrank();

        assertTrue(yd.hasClaimed(r0, investor1));
        assertTrue(yd.hasClaimed(r1, investor1));
    }
}
