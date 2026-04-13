// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IMATToken} from "./interfaces/IMATToken.sol";

/**
 * @title SecondaryMarket
 * @notice Peer-to-peer marketplace for trading MAT tokens against USDT.
 *         Sellers escrow tokens into the contract; buyers purchase all or
 *         part of a listing. Only KYC-approved addresses may buy.
 *
 * @dev    Escrow model: listed tokens are transferred into this contract on
 *         listing and transferred out on purchase or cancellation.
 *
 *         Trade-off: escrowed tokens lose voting power for yield snapshots
 *         while listed. Sellers should claim outstanding yield before listing.
 *
 *         The operator must approve this contract's address on each MATToken
 *         (`matToken.approveAddress(address(this))`) so it can receive tokens.
 *
 *         Pricing convention: `pricePerToken` is denominated in USDT smallest
 *         units (6 decimals) per 1e18 MAT token-units (one whole token).
 *         Total cost = quantity × pricePerToken / 1e18.
 */
contract SecondaryMarket is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ───────────────────────── Errors ─────────────────────────

    /// @dev A required address parameter is zero.
    error ZeroAddress();
    /// @dev Quantity or price must be greater than zero.
    error ZeroValue();
    /// @dev Referenced listing does not exist or is no longer active.
    error ListingNotActive(uint256 listingId);
    /// @dev Requested buy quantity exceeds what is available.
    error InsufficientListingQuantity(uint256 listingId, uint256 available, uint256 requested);
    /// @dev Buyer is not on the MAT token's approved list.
    error BuyerNotApproved(address buyer);
    /// @dev Only the seller of a listing can cancel it.
    error NotSeller(uint256 listingId);
    /// @dev Computed total price overflowed or rounded to zero.
    error InvalidTotalPrice();

    // ───────────────────────── Events ─────────────────────────

    /**
     * @notice Emitted when a new listing is created.
     * @param listingId     Sequential listing identifier.
     * @param seller        Address that created the listing.
     * @param matToken      The MAT token being sold.
     * @param quantity      Number of token-units listed.
     * @param pricePerToken USDT per whole token (6 decimals per 1e18 token-units).
     */
    event Listed(
        uint256 indexed listingId,
        address indexed seller,
        address indexed matToken,
        uint256 quantity,
        uint256 pricePerToken
    );

    /**
     * @notice Emitted when a purchase (full or partial) is executed.
     * @param listingId  Listing that was (partially) filled.
     * @param buyer      Address that bought the tokens.
     * @param quantity   Number of token-units purchased.
     * @param totalPrice USDT paid by the buyer.
     */
    event Purchased(
        uint256 indexed listingId,
        address indexed buyer,
        uint256 quantity,
        uint256 totalPrice
    );

    /**
     * @notice Emitted when a seller cancels their listing.
     * @param listingId Listing that was cancelled.
     */
    event ListingCancelled(uint256 indexed listingId);

    // ───────────────────────── Types ──────────────────────────

    struct Listing {
        // slot 0: address seller (20 bytes) + bool active (1 byte)
        address seller;
        bool active;
        // slot 1: address matToken (20 bytes)
        address matToken;
        // slot 2
        uint256 quantity;
        // slot 3
        uint256 pricePerToken;
    }

    // ───────────────────────── State ──────────────────────────

    /// @notice USDT token used for settlement.
    IERC20 public immutable usdt;

    /// @notice Auto-incrementing listing counter.
    uint256 public nextListingId;

    /// @notice Listing data keyed by listing ID.
    mapping(uint256 listingId => Listing) public listings;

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
     * @notice List MAT tokens for sale. Tokens are escrowed in this contract.
     * @param matToken      MAT token contract address.
     * @param quantity      Number of token-units to sell.
     * @param pricePerToken USDT price per whole token (per 1e18 token-units).
     * @dev   Caller must have approved this contract to spend `quantity` MAT tokens.
     */
    function list(
        address matToken,
        uint256 quantity,
        uint256 pricePerToken
    ) external {
        if (matToken == address(0)) revert ZeroAddress();
        if (quantity == 0 || pricePerToken == 0) revert ZeroValue();

        // Escrow tokens
        IERC20(matToken).safeTransferFrom(msg.sender, address(this), quantity);

        uint256 listingId = nextListingId++;
        listings[listingId] = Listing({
            seller: msg.sender,
            active: true,
            matToken: matToken,
            quantity: quantity,
            pricePerToken: pricePerToken
        });

        emit Listed(listingId, msg.sender, matToken, quantity, pricePerToken);
    }

    /**
     * @notice Buy tokens from an active listing. Supports partial fills.
     * @param listingId ID of the listing to buy from.
     * @param quantity  Number of token-units to purchase (≤ listing remaining).
     * @dev   Buyer must be on the MAT token's approved list.
     *        USDT moves directly from buyer to seller; MAT tokens move from
     *        escrow to buyer. Checks-effects-interactions is followed.
     */
    function buy(uint256 listingId, uint256 quantity) external nonReentrant {
        Listing storage listing = listings[listingId];
        if (!listing.active) revert ListingNotActive(listingId);
        if (quantity == 0) revert ZeroValue();
        if (quantity > listing.quantity) {
            revert InsufficientListingQuantity(listingId, listing.quantity, quantity);
        }
        if (!IMATToken(listing.matToken).approvedAddresses(msg.sender)) {
            revert BuyerNotApproved(msg.sender);
        }

        uint256 totalPrice = (quantity * listing.pricePerToken) / 1e18;
        if (totalPrice == 0) revert InvalidTotalPrice();

        // Effects: update listing state before external calls
        listing.quantity -= quantity;
        if (listing.quantity == 0) {
            listing.active = false;
        }

        // Interactions: USDT buyer → seller, MAT escrow → buyer
        usdt.safeTransferFrom(msg.sender, listing.seller, totalPrice);
        IERC20(listing.matToken).safeTransfer(msg.sender, quantity);

        emit Purchased(listingId, msg.sender, quantity, totalPrice);
    }

    /**
     * @notice Cancel an active listing and return escrowed tokens to the seller.
     * @param listingId ID of the listing to cancel.
     */
    function cancel(uint256 listingId) external {
        Listing storage listing = listings[listingId];
        if (!listing.active) revert ListingNotActive(listingId);
        if (listing.seller != msg.sender) revert NotSeller(listingId);

        uint256 returnQuantity = listing.quantity;

        // Effects
        listing.active = false;
        listing.quantity = 0;

        // Interaction
        IERC20(listing.matToken).safeTransfer(msg.sender, returnQuantity);

        emit ListingCancelled(listingId);
    }
}
