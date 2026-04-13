// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MATToken} from "../../contracts/MATToken.sol";

// ─────────────────────── Handler ─────────────────────────────

contract MATTokenHandler is Test {
    MATToken public mat;

    address public immutable op;
    address[] public actors;
    mapping(address => bool) public isActor;

    uint256 public ghost_totalMinted;
    uint256 public ghost_totalBurned;

    constructor(MATToken _mat) {
        mat = _mat;
        op = mat.operator();

        for (uint256 i; i < 5; i++) {
            address a = makeAddr(string(abi.encodePacked("actor", i)));
            actors.push(a);
            isActor[a] = true;
            vm.prank(op);
            mat.approveAddress(a);
        }
    }

    function actorCount() external view returns (uint256) {
        return actors.length;
    }

    function _pickActor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    // ──── Actions ────

    function mint(uint256 actorSeed, uint256 amount) external {
        amount = bound(amount, 1, 1e24);
        address to = _pickActor(actorSeed);
        vm.prank(op);
        mat.mint(to, amount);
        ghost_totalMinted += amount;
    }

    function mintToOperator(uint256 amount) external {
        amount = bound(amount, 1, 1e24);
        vm.prank(op);
        mat.mint(op, amount);
        ghost_totalMinted += amount;
    }

    function burn(uint256 actorSeed, uint256 amount) external {
        address from = _pickActor(actorSeed);
        uint256 bal = mat.balanceOf(from);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(op);
        mat.burn(from, amount);
        ghost_totalBurned += amount;
    }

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

    function transferToOperator(uint256 fromSeed, uint256 amount) external {
        address from = _pickActor(fromSeed);
        uint256 bal = mat.balanceOf(from);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(from);
        mat.transfer(op, amount);
    }

    function revokeAndReapprove(uint256 seed) external {
        address target = _pickActor(seed);
        if (mat.balanceOf(target) > 0) return; // skip if holding tokens
        vm.startPrank(op);
        mat.revokeAddress(target);
        mat.approveAddress(target);
        vm.stopPrank();
    }
}

// ─────────────────────── Invariant Test ──────────────────────

contract MATTokenInvariantTest is Test {
    MATToken mat;
    MATTokenHandler handler;
    address operator;

    function setUp() public {
        operator = address(this);
        mat = new MATToken("Vessel Alpha MAT", "VAMT");
        handler = new MATTokenHandler(mat);

        targetContract(address(handler));
    }

    function invariant_circulatingSupply() public view {
        assertEq(
            mat.circulatingSupply(),
            mat.totalSupply() - mat.balanceOf(operator),
            "circulatingSupply != totalSupply - operatorBalance"
        );
    }

    function invariant_operatorNeverDelegated() public view {
        assertEq(mat.delegates(operator), address(0), "operator must never be delegated");
    }

    function invariant_supplyMatchesGhosts() public view {
        assertEq(
            mat.totalSupply(),
            handler.ghost_totalMinted() - handler.ghost_totalBurned(),
            "totalSupply must equal minted - burned"
        );
    }

    function invariant_votesMatchBalance() public view {
        for (uint256 i; i < handler.actorCount(); i++) {
            address actor = handler.actors(i);
            if (mat.delegates(actor) == actor) {
                assertEq(
                    mat.getVotes(actor),
                    mat.balanceOf(actor),
                    "votes must equal balance for self-delegated actor"
                );
            }
        }
    }

    function invariant_totalSupplyConsistency() public view {
        uint256 sum = mat.balanceOf(operator);
        for (uint256 i; i < handler.actorCount(); i++) {
            sum += mat.balanceOf(handler.actors(i));
        }
        assertEq(sum, mat.totalSupply(), "sum of all balances must equal totalSupply");
    }

    function invariant_onlyApprovedHoldTokens() public view {
        for (uint256 i; i < handler.actorCount(); i++) {
            address actor = handler.actors(i);
            if (!mat.approvedAddresses(actor)) {
                assertEq(mat.balanceOf(actor), 0, "unapproved address must have zero balance");
            }
        }
    }
}
