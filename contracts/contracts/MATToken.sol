// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ERC20Votes} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Votes.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {Checkpoints} from "@openzeppelin/contracts/utils/structs/Checkpoints.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/**
 * @title MATToken — Marine Asset Token
 * @notice ERC-20 representing fractional ownership of a commercial vessel.
 *         Only KYC-approved addresses may hold or receive tokens.
 * @dev    Extends ERC20Votes so the YieldDistributor can query historical
 *         balances via `getPastVotes`. A separate circulating-supply checkpoint
 *         tracks `totalSupply - operatorBalance` over time so yield rounds
 *         can use the correct denominator (excluding treasury tokens).
 *
 *         Auto-delegation: every non-operator recipient is self-delegated
 *         before their first incoming transfer so that `getPastVotes` returns
 *         their actual balance. The operator is never delegated — their tokens
 *         do not count as votes and cannot earn yield.
 */
contract MATToken is ERC20, ERC20Permit, ERC20Votes {
    using Checkpoints for Checkpoints.Trace208;

    // ───────────────────────── Errors ─────────────────────────

    /// @dev Caller is not the operator.
    error Unauthorized();
    /// @dev Recipient address has not been KYC-approved.
    error RecipientNotApproved(address to);
    /// @dev Cannot revoke the operator's own address.
    error CannotRevokeOperator();
    /// @dev Cannot approve or revoke the zero address.
    error ZeroAddress();

    // ───────────────────────── Events ─────────────────────────

    /// @notice Emitted when an address is added to the approved list.
    event AddressApproved(address indexed account);
    /// @notice Emitted when an address is removed from the approved list.
    event AddressRevoked(address indexed account);

    // ───────────────────────── State ──────────────────────────

    /// @notice The vessel operator / contract admin. Set once at deployment.
    address public immutable operator;

    /// @notice KYC whitelist — only `true` addresses may receive tokens.
    mapping(address account => bool approved) public approvedAddresses;

    /// @dev Checkpointed history of circulating supply (totalSupply − operator balance).
    Checkpoints.Trace208 private _circulatingSupplyCheckpoints;

    // ───────────────────────── Modifiers ──────────────────────

    modifier onlyOperator() {
        if (msg.sender != operator) revert Unauthorized();
        _;
    }

    // ───────────────────────── Constructor ────────────────────

    /**
     * @param name_   Token name, e.g. "Vessel Alpha MAT"
     * @param symbol_ Token symbol, e.g. "VAMT"
     */
    constructor(
        string memory name_,
        string memory symbol_
    ) ERC20(name_, symbol_) ERC20Permit(name_) {
        operator = msg.sender;
        approvedAddresses[msg.sender] = true;
    }

    // ───────────────────── Admin functions ────────────────────

    /**
     * @notice Mint `amount` tokens to `to`. Only callable by the operator.
     * @param to     Recipient (must be approved or the operator).
     * @param amount Number of token-units (18 decimals) to mint.
     */
    function mint(address to, uint256 amount) external onlyOperator {
        _mint(to, amount);
    }

    /**
     * @notice Burn `amount` tokens from `from`. Only callable by the operator.
     * @param from   Address whose tokens are burned.
     * @param amount Number of token-units to burn.
     */
    function burn(address from, uint256 amount) external onlyOperator {
        _burn(from, amount);
    }

    /**
     * @notice Add `account` to the KYC-approved whitelist.
     * @param account Address to approve.
     */
    function approveAddress(address account) external onlyOperator {
        if (account == address(0)) revert ZeroAddress();
        approvedAddresses[account] = true;
        emit AddressApproved(account);
    }

    /**
     * @notice Remove `account` from the KYC-approved whitelist.
     * @param account Address to revoke (cannot be the operator).
     */
    function revokeAddress(address account) external onlyOperator {
        if (account == address(0)) revert ZeroAddress();
        if (account == operator) revert CannotRevokeOperator();
        approvedAddresses[account] = false;
        emit AddressRevoked(account);
    }

    // ──────────────────── Supply accounting ───────────────────

    /**
     * @notice Current circulating supply: tokens held by investors.
     * @return Circulating supply in token-units.
     * @dev    Defined as `totalSupply() − balanceOf(operator)`. Operator-held
     *         tokens are treasury/un-distributed and not "in circulation."
     */
    function circulatingSupply() public view returns (uint256) {
        return totalSupply() - balanceOf(operator);
    }

    /**
     * @notice Historical circulating supply at a past block.
     * @param timepoint Block number to query (must be < current block).
     * @return Circulating supply at `timepoint`.
     * @dev    Used by YieldDistributor as the denominator for proportional
     *         yield distribution, ensuring operator-held tokens are excluded.
     */
    function getPastCirculatingSupply(uint256 timepoint) public view returns (uint256) {
        uint48 key = SafeCast.toUint48(timepoint);
        uint48 currentClock = clock();
        if (key >= currentClock) {
            revert ERC5805FutureLookup(timepoint, currentClock);
        }
        return _circulatingSupplyCheckpoints.upperLookupRecent(key);
    }

    // ──────────────────── Internal overrides ──────────────────

    /**
     * @dev Core transfer hook. Enforces:
     *      1. Recipient must be approved (unless burning to address(0)).
     *      2. Auto-self-delegate non-operator recipients so `getPastVotes`
     *         tracks their balance. Delegation is set BEFORE super._update
     *         so `_transferVotingUnits` routes votes in a single step.
     *      3. After the transfer, update the circulating-supply checkpoint
     *         when `totalSupply − operatorBalance` has changed.
     */
    function _update(
        address from,
        address to,
        uint256 value
    ) internal override(ERC20, ERC20Votes) {
        if (to != address(0)) {
            if (!approvedAddresses[to]) revert RecipientNotApproved(to);

            // Auto-delegate investors so their votes == their balance.
            // Skip the operator so their tokens never count as votes.
            if (to != operator && delegates(to) == address(0)) {
                _delegate(to, to);
            }
        }

        super._update(from, to, value);

        // Checkpoint circulating supply only when it actually changes:
        // mints, burns, or transfers involving the operator.
        if (
            from == address(0) ||
            to == address(0) ||
            from == operator ||
            to == operator
        ) {
            _circulatingSupplyCheckpoints.push(
                clock(),
                SafeCast.toUint208(circulatingSupply())
            );
        }
    }

    /// @dev Resolve Nonces ambiguity between ERC20Permit and Votes (both inherit Nonces).
    function nonces(
        address owner
    ) public view override(ERC20Permit, Nonces) returns (uint256) {
        return super.nonces(owner);
    }
}
