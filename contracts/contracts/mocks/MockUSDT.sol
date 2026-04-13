// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockUSDT
 * @notice Minimal ERC-20 with 6 decimals for local testing.
 *         Anyone can mint — this is NOT for production use.
 */
contract MockUSDT is ERC20 {
    constructor() ERC20("USD Tether Mock", "USDT") {}

    /// @notice Returns 6, matching real USDT.
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /**
     * @notice Mint `amount` tokens to `to`. Unrestricted for testing.
     * @param to     Recipient address.
     * @param amount Amount in smallest units (6 decimals).
     */
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
