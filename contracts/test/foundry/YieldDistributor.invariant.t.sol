// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MATToken} from "../../contracts/MATToken.sol";
import {YieldDistributor} from "../../contracts/YieldDistributor.sol";
import {MockUSDT} from "../../contracts/mocks/MockUSDT.sol";

// ─────────────────────── Handler ─────────────────────────────

contract YieldDistributorHandler is Test {
    MATToken public mat;
    MockUSDT public usdt;
    YieldDistributor public yd;

    address public immutable op;
    address[] public actors;
    uint256 public ghost_roundsOpened;
    uint256 public ghost_totalDeposited;
    uint256 public ghost_totalClaimed;

    constructor(MATToken _mat, MockUSDT _usdt, YieldDistributor _yd) {
        mat = _mat;
        usdt = _usdt;
        yd = _yd;
        op = mat.operator();

        for (uint256 i; i < 4; i++) {
            address a = makeAddr(string(abi.encodePacked("holder", i)));
            actors.push(a);
            vm.prank(op);
            mat.approveAddress(a);
        }

        // Seed actors with MAT tokens so rounds can be opened
        for (uint256 i; i < actors.length; i++) {
            vm.prank(op);
            mat.mint(actors[i], 1000e18 * (i + 1));
        }
        vm.roll(block.number + 2);
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _pickActor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    // ──── Actions ────

    function openRound(uint256 amount) external {
        amount = bound(amount, 1, 1e12); // up to 1M USDT

        usdt.mint(op, amount);
        vm.startPrank(op);
        usdt.approve(address(yd), amount);
        yd.openRound(address(mat), amount);
        vm.stopPrank();

        ghost_roundsOpened++;
        ghost_totalDeposited += amount;
    }

    function claim(uint256 actorSeed, uint256 roundSeed) external {
        if (yd.nextRoundId() == 0) return;

        address holder = _pickActor(actorSeed);
        uint256 roundId = roundSeed % yd.nextRoundId();

        if (yd.hasClaimed(roundId, holder)) return;

        (address token,, uint256 snap,,) = yd.rounds(roundId);
        uint256 votes = MATToken(token).getPastVotes(holder, snap);
        if (votes == 0) return;

        uint256 balBefore = usdt.balanceOf(holder);
        vm.prank(holder);
        yd.claim(roundId);
        ghost_totalClaimed += usdt.balanceOf(holder) - balBefore;
    }

    function advanceBlock() external {
        vm.roll(block.number + 1);
    }
}

// ─────────────────────── Invariant Test ──────────────────────

contract YieldDistributorInvariantTest is Test {
    MATToken mat;
    MockUSDT usdt;
    YieldDistributor yd;
    YieldDistributorHandler handler;

    function setUp() public {
        mat = new MATToken("Vessel Alpha MAT", "VAMT");
        usdt = new MockUSDT();
        yd = new YieldDistributor(address(usdt));

        handler = new YieldDistributorHandler(mat, usdt, yd);
        targetContract(address(handler));
    }

    function invariant_claimedNeverExceedsTotal() public view {
        for (uint256 i; i < yd.nextRoundId(); i++) {
            (,uint256 totalAmount,,, uint256 claimedAmount) = yd.rounds(i);
            assertLe(claimedAmount, totalAmount, "claimedAmount exceeds totalAmount");
        }
    }

    function invariant_usdtSolvency() public view {
        uint256 expectedBalance;
        for (uint256 i; i < yd.nextRoundId(); i++) {
            (, uint256 totalAmount,,, uint256 claimedAmount) = yd.rounds(i);
            expectedBalance += totalAmount - claimedAmount;
        }
        assertGe(
            usdt.balanceOf(address(yd)),
            expectedBalance,
            "USDT balance less than unclaimed total"
        );
    }

    function invariant_roundIdSequential() public view {
        assertEq(yd.nextRoundId(), handler.ghost_roundsOpened(), "nextRoundId mismatch");
    }

    function invariant_totalClaimedNeverExceedsDeposited() public view {
        assertLe(
            handler.ghost_totalClaimed(),
            handler.ghost_totalDeposited(),
            "total claimed exceeds total deposited"
        );
    }
}
