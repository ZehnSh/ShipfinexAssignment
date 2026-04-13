// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MATToken} from "../../contracts/MATToken.sol";

contract MATTokenFuzzTest is Test {
    MATToken mat;
    address operator;
    address investor1;
    address investor2;

    function setUp() public {
        operator = address(this);
        investor1 = makeAddr("investor1");
        investor2 = makeAddr("investor2");

        mat = new MATToken("Vessel Alpha MAT", "VAMT");
        mat.approveAddress(investor1);
        mat.approveAddress(investor2);
    }

    // ──────────────── Mint ────────────────

    function testFuzz_mint(uint256 amount) public {
        amount = bound(amount, 1, 1e30);

        mat.mint(investor1, amount);

        assertEq(mat.balanceOf(investor1), amount);
        assertEq(mat.totalSupply(), amount);
        assertEq(mat.circulatingSupply(), amount);
    }

    function testFuzz_mintToOperator(uint256 amount) public {
        amount = bound(amount, 1, 1e30);

        mat.mint(operator, amount);

        assertEq(mat.balanceOf(operator), amount);
        assertEq(mat.totalSupply(), amount);
        assertEq(mat.circulatingSupply(), 0, "operator tokens are not circulating");
    }

    function testFuzz_mintNonOperator_reverts(uint256 amount, address caller) public {
        amount = bound(amount, 1, 1e30);
        vm.assume(caller != operator);

        vm.prank(caller);
        vm.expectRevert(MATToken.Unauthorized.selector);
        mat.mint(investor1, amount);
    }

    // ──────────────── Burn ────────────────

    function testFuzz_burn(uint256 mintAmt, uint256 burnAmt) public {
        mintAmt = bound(mintAmt, 1, 1e30);
        burnAmt = bound(burnAmt, 1, mintAmt);

        mat.mint(investor1, mintAmt);
        mat.burn(investor1, burnAmt);

        assertEq(mat.balanceOf(investor1), mintAmt - burnAmt);
        assertEq(mat.totalSupply(), mintAmt - burnAmt);
    }

    // ──────────────── Transfer ────────────────

    function testFuzz_transfer(uint256 mintAmt, uint256 transferAmt) public {
        mintAmt = bound(mintAmt, 1, 1e30);
        transferAmt = bound(transferAmt, 1, mintAmt);

        mat.mint(investor1, mintAmt);

        vm.prank(investor1);
        mat.transfer(investor2, transferAmt);

        assertEq(mat.balanceOf(investor1), mintAmt - transferAmt);
        assertEq(mat.balanceOf(investor2), transferAmt);
        assertEq(mat.totalSupply(), mintAmt, "transfer does not change supply");
    }

    function testFuzz_transferToUnapproved_reverts(uint256 amount, address unapproved) public {
        amount = bound(amount, 1, 1e30);
        vm.assume(unapproved != operator);
        vm.assume(unapproved != investor1);
        vm.assume(unapproved != investor2);
        vm.assume(unapproved != address(0));

        mat.mint(investor1, amount);

        vm.prank(investor1);
        vm.expectRevert(abi.encodeWithSelector(MATToken.RecipientNotApproved.selector, unapproved));
        mat.transfer(unapproved, amount);
    }

    // ──────────────── Approve / Revoke ────────────────

    function testFuzz_approveAndTransfer(uint256 amount, address recipient) public {
        amount = bound(amount, 1, 1e30);
        vm.assume(recipient != address(0));
        vm.assume(recipient != operator);

        mat.approveAddress(recipient);
        mat.mint(operator, amount);
        mat.transfer(recipient, amount);

        assertEq(mat.balanceOf(recipient), amount);
    }

    function testFuzz_revokeBlocksTransfer(uint256 amount) public {
        amount = bound(amount, 1, 1e30);

        mat.mint(investor1, amount);
        mat.revokeAddress(investor2);

        vm.prank(investor1);
        vm.expectRevert(abi.encodeWithSelector(MATToken.RecipientNotApproved.selector, investor2));
        mat.transfer(investor2, amount);
    }

    function testFuzz_cannotRevokeOperator() public {
        vm.expectRevert(MATToken.CannotRevokeOperator.selector);
        mat.revokeAddress(operator);
    }

    // ──────────────── ZeroAddress reverts ────────────────

    function test_approveZeroAddress_reverts() public {
        vm.expectRevert(MATToken.ZeroAddress.selector);
        mat.approveAddress(address(0));
    }

    function test_revokeZeroAddress_reverts() public {
        vm.expectRevert(MATToken.ZeroAddress.selector);
        mat.revokeAddress(address(0));
    }

    // ──────────────── Burn reverts ────────────────

    function testFuzz_burnNonOperator_reverts(uint256 amount, address caller) public {
        amount = bound(amount, 1, 1e30);
        vm.assume(caller != operator);

        mat.mint(investor1, amount);

        vm.prank(caller);
        vm.expectRevert(MATToken.Unauthorized.selector);
        mat.burn(investor1, amount);
    }

    function testFuzz_burnExceedsBalance_reverts(uint256 mintAmt, uint256 burnExtra) public {
        mintAmt = bound(mintAmt, 1, 1e28);
        burnExtra = bound(burnExtra, 1, 1e28);

        mat.mint(investor1, mintAmt);
        vm.expectRevert();
        mat.burn(investor1, mintAmt + burnExtra);
    }

    // ──────────────── getPastCirculatingSupply ────────────────

    function test_getPastCirculatingSupply_futureBlock_reverts() public {
        mat.mint(investor1, 1000e18);
        vm.expectRevert();
        mat.getPastCirculatingSupply(block.number);
    }

    function testFuzz_getPastCirculatingSupply(uint256 amount) public {
        amount = bound(amount, 1, 1e28);

        mat.mint(investor1, amount);
        vm.roll(block.number + 1);

        uint256 pastCirc = mat.getPastCirculatingSupply(block.number - 1);
        assertEq(pastCirc, amount, "past circulating supply must match");
    }

    // ──────────────── transferFrom ────────────────

    function testFuzz_transferFrom(uint256 amount) public {
        amount = bound(amount, 1, 1e28);

        mat.mint(investor1, amount);

        vm.prank(investor1);
        mat.approve(investor2, amount);

        vm.prank(investor2);
        mat.transferFrom(investor1, investor2, amount);

        assertEq(mat.balanceOf(investor2), amount);
        assertEq(mat.balanceOf(investor1), 0);
    }

    // ──────────────── ERC20 view functions ────────────────

    function test_nameSymbolDecimals() public view {
        assertEq(mat.name(), "Vessel Alpha MAT");
        assertEq(mat.symbol(), "VAMT");
        assertEq(mat.decimals(), 18);
    }

    function test_nonces() public view {
        assertEq(mat.nonces(investor1), 0);
    }

    // ──────────────── Auto-delegation ────────────────

    function testFuzz_autoDelegation(uint256 amount) public {
        amount = bound(amount, 1, 1e30);

        mat.mint(investor1, amount);

        assertEq(mat.delegates(investor1), investor1, "investor auto self-delegated");
        assertEq(mat.getVotes(investor1), amount, "votes match balance");
    }

    function testFuzz_operatorNeverDelegated(uint256 amount) public {
        amount = bound(amount, 1, 1e30);

        mat.mint(operator, amount);

        assertEq(mat.delegates(operator), address(0), "operator never delegated");
        assertEq(mat.getVotes(operator), 0, "operator has zero votes");
    }

    // ──────────────── Circulating supply ────────────────

    function testFuzz_circulatingSupplyAfterMixedMints(
        uint256 opAmt,
        uint256 inv1Amt,
        uint256 inv2Amt
    ) public {
        opAmt = bound(opAmt, 0, 1e28);
        inv1Amt = bound(inv1Amt, 0, 1e28);
        inv2Amt = bound(inv2Amt, 0, 1e28);

        if (opAmt > 0) mat.mint(operator, opAmt);
        if (inv1Amt > 0) mat.mint(investor1, inv1Amt);
        if (inv2Amt > 0) mat.mint(investor2, inv2Amt);

        assertEq(mat.totalSupply(), opAmt + inv1Amt + inv2Amt);
        assertEq(mat.circulatingSupply(), inv1Amt + inv2Amt);
        assertEq(mat.circulatingSupply(), mat.totalSupply() - mat.balanceOf(operator));
    }
}
