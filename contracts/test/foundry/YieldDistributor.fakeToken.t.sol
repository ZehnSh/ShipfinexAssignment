// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MATToken} from "../../contracts/MATToken.sol";
import {YieldDistributor} from "../../contracts/YieldDistributor.sol";
import {MockUSDT} from "../../contracts/mocks/MockUSDT.sol";

/// @dev Reports any number of votes against a circulating supply of 1.
contract FakeMAT {
    uint256 private immutable _votes;

    constructor(uint256 votes_) {
        _votes = votes_;
    }

    function getPastCirculatingSupply(uint256) external pure returns (uint256) {
        return 1;
    }

    function getPastVotes(address, uint256) external view returns (uint256) {
        return _votes;
    }
}

/// @notice A round opened with a fake token must never pay out another round's USDT.
contract YieldDistributorFakeTokenTest is Test {
    uint256 internal constant YIELD = 100_000e6;

    MockUSDT internal usdt;
    MATToken internal mat;
    YieldDistributor internal dist;
    address internal holder = makeAddr("holder");
    address internal attacker = makeAddr("attacker");

    function setUp() public {
        usdt = new MockUSDT();
        mat = new MATToken("Vessel Alpha MAT", "VAMT");
        dist = new YieldDistributor(address(usdt));

        mat.approveAddress(holder);
        mat.mint(holder, 100e18);
        vm.roll(block.number + 5);

        usdt.mint(address(this), YIELD);
        usdt.approve(address(dist), YIELD);
        dist.openRound(address(mat), YIELD);
    }

    function testFuzz_fakeTokenCannotTakeAnotherRound(uint256 votes, uint256 deposit) public {
        votes = bound(votes, 2, 1e30);
        deposit = bound(deposit, 1, 1_000e6);

        usdt.mint(attacker, deposit);
        vm.startPrank(attacker);
        usdt.approve(address(dist), deposit);
        dist.openRound(address(new FakeMAT(votes)), deposit);
        vm.expectRevert(
            abi.encodeWithSelector(
                YieldDistributor.ClaimExceedsRound.selector, 1, deposit, deposit * votes
            )
        );
        dist.claim(1);
        vm.stopPrank();

        vm.prank(holder);
        dist.claim(0);
        assertEq(usdt.balanceOf(holder), YIELD, "holder is paid in full");
        assertEq(usdt.balanceOf(attacker), 0, "attacker gains nothing");
    }

    function test_twoFakeAccountsCannotOverclaim() public {
        usdt.mint(attacker, 1e6);
        vm.startPrank(attacker);
        usdt.approve(address(dist), 1e6);
        dist.openRound(address(new FakeMAT(1)), 1e6);
        dist.claim(1);
        vm.stopPrank();
        assertEq(usdt.balanceOf(attacker), 1e6, "gets back only the deposit");

        vm.prank(makeAddr("attacker2"));
        vm.expectRevert(
            abi.encodeWithSelector(YieldDistributor.ClaimExceedsRound.selector, 1, 0, 1e6)
        );
        dist.claim(1);
    }
}
