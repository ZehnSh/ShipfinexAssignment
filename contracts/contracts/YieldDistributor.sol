// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IMATToken} from "./interfaces/IMATToken.sol";

/**
 * @title YieldDistributor
 * @notice Distributes USDT yield to MAT token holders proportionally.
 *         The vessel operator deposits USDT to open a yield round; each
 *         round snapshots token holdings at the previous block so holders
 *         can claim their proportional share independently.
 *
 * @dev    Uses MATToken's ERC20Votes checkpoints (`getPastVotes`) for
 *         per-holder balances and a custom `getPastCirculatingSupply` for
 *         the total denominator. This ensures operator-held (treasury)
 *         tokens are excluded — 100 % of deposited yield is distributable
 *         to investors.
 *
 *         Snapshot block is `block.number − 1` to prevent same-block
 *         manipulation and satisfy the ERC-5805 "past only" requirement.
 */
contract YieldDistributor is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ───────────────────────── Errors ─────────────────────────

    /// @dev The MAT token address is the zero address.
    error ZeroAddress();
    /// @dev The deposited amount must be greater than zero.
    error ZeroAmount();
    /// @dev No circulating supply at snapshot — no one to distribute to.
    error NoCirculatingSupply();
    /// @dev Round ID does not exist.
    error InvalidRound(uint256 roundId);
    /// @dev Caller already claimed this round.
    error AlreadyClaimed(uint256 roundId, address holder);
    /// @dev Caller had no tokens at the snapshot block.
    error NothingToClaim(uint256 roundId, address holder);
    /// @dev Share is larger than what is left in this round.
    error ClaimExceedsRound(uint256 roundId, uint256 remaining, uint256 requested);

    // ───────────────────────── Events ─────────────────────────

    /**
     * @notice Emitted when a new yield round is opened.
     * @param roundId       Sequential round identifier.
     * @param matToken      The MAT token this round distributes yield for.
     * @param totalAmount   USDT deposited into the round.
     * @param snapshotBlock Block number used for balance snapshots.
     */
    event RoundOpened(
        uint256 indexed roundId,
        address indexed matToken,
        uint256 totalAmount,
        uint256 snapshotBlock
    );

    /**
     * @notice Emitted when a holder claims their share of a round.
     * @param roundId Sequential round identifier.
     * @param holder  Address that claimed.
     * @param amount  USDT amount received.
     */
    event YieldClaimed(
        uint256 indexed roundId,
        address indexed holder,
        uint256 amount
    );

    // ───────────────────────── Types ──────────────────────────

    struct Round {
        // slot 0: address (20 bytes) — tightly packed alone since the
        //         following fields are uint256 and won't fit in the gap.
        address matToken;
        // slot 1
        uint256 totalAmount;
        // slot 2
        uint256 snapshotBlock;
        // slot 3
        uint256 circulatingSupplyAtSnapshot;
        // slot 4
        uint256 claimedAmount;
    }

    // ───────────────────────── State ──────────────────────────

    /// @notice USDT token used for yield payments.
    IERC20 public immutable usdt;

    /// @notice Auto-incrementing round counter.
    uint256 public nextRoundId;

    /// @notice Round data keyed by round ID.
    mapping(uint256 roundId => Round) public rounds;

    /// @notice Tracks whether `holder` has claimed `roundId`.
    mapping(uint256 roundId => mapping(address holder => bool)) public hasClaimed;

    // ───────────────────────── Constructor ────────────────────

    /**
     * @param usdt_ Address of the USDT ERC-20 contract.
     */
    constructor(address usdt_) {
        if (usdt_ == address(0)) revert ZeroAddress();
        usdt = IERC20(usdt_);
    }

    // ───────────────────── Core functions ─────────────────────

    /**
     * @notice Open a new yield round by depositing USDT.
     * @param matToken Address of the MAT token this round applies to.
     * @param amount   USDT amount to deposit (6 decimals).
     * @dev   Caller must have approved this contract to spend `amount` USDT.
     *        Snapshot is taken at `block.number − 1`.
     */
    function openRound(address matToken, uint256 amount) external {
        if (matToken == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();

        uint256 snapshotBlock = block.number - 1;
        uint256 circSupply = IMATToken(matToken).getPastCirculatingSupply(snapshotBlock);
        if (circSupply == 0) revert NoCirculatingSupply();

        // Pull USDT from the depositor
        usdt.safeTransferFrom(msg.sender, address(this), amount);

        uint256 roundId = nextRoundId++;
        rounds[roundId] = Round({
            matToken: matToken,
            totalAmount: amount,
            snapshotBlock: snapshotBlock,
            circulatingSupplyAtSnapshot: circSupply,
            claimedAmount: 0
        });

        emit RoundOpened(roundId, matToken, amount, snapshotBlock);
    }

    /**
     * @notice Claim your proportional share of a yield round.
     * @param roundId The round to claim from.
     * @dev   Share = roundTotal × holderVotes / circulatingSupply at snapshot.
     *        Checks-effects-interactions: state is updated before the transfer.
     *        `matToken` is caller-supplied in `openRound`, so its vote numbers
     *        are untrusted. Capping each claim at what is left in the round
     *        stops a fake token from paying out USDT that belongs to another round.
     */
    function claim(uint256 roundId) external nonReentrant {
        if (roundId >= nextRoundId) revert InvalidRound(roundId);

        Round storage round = rounds[roundId];
        if (hasClaimed[roundId][msg.sender]) revert AlreadyClaimed(roundId, msg.sender);

        uint256 holderVotes = IMATToken(round.matToken).getPastVotes(
            msg.sender,
            round.snapshotBlock
        );
        if (holderVotes == 0) revert NothingToClaim(roundId, msg.sender);

        uint256 share = (round.totalAmount * holderVotes) / round.circulatingSupplyAtSnapshot;

        uint256 remaining = round.totalAmount - round.claimedAmount;
        if (share > remaining) revert ClaimExceedsRound(roundId, remaining, share);

        // Effects
        hasClaimed[roundId][msg.sender] = true;
        round.claimedAmount += share;

        // Interaction
        usdt.safeTransfer(msg.sender, share);

        emit YieldClaimed(roundId, msg.sender, share);
    }

    // ──────────────────────── View helpers ────────────────────

    /**
     * @notice Total unclaimed USDT for `holder` across all rounds of a given MAT token.
     * @param holder   Wallet address to query.
     * @param matToken MAT token address to filter rounds.
     * @return total   Unclaimed USDT amount (6 decimals).
     * @dev    Iterates all rounds — acceptable for a view function (no gas
     *         cost for off-chain callers). The backend computes this off-chain
     *         for on-chain efficiency.
     */
    function unclaimedYield(
        address holder,
        address matToken
    ) external view returns (uint256 total) {
        uint256 count = nextRoundId;
        for (uint256 i; i < count; ++i) {
            Round storage round = rounds[i];
            if (round.matToken != matToken) continue;
            if (hasClaimed[i][holder]) continue;

            uint256 votes = IMATToken(matToken).getPastVotes(holder, round.snapshotBlock);
            if (votes == 0) continue;

            total += (round.totalAmount * votes) / round.circulatingSupplyAtSnapshot;
        }
    }
}
