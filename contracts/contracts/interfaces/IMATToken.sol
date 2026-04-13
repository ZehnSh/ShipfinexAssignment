// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/**
 * @title IMATToken
 * @notice Minimal interface for MATToken functions consumed by
 *         YieldDistributor and SecondaryMarket.
 */
interface IMATToken is IERC20 {
    function operator() external view returns (address);
    function approvedAddresses(address account) external view returns (bool);
    function getPastVotes(address account, uint256 timepoint) external view returns (uint256);
    function getPastCirculatingSupply(uint256 timepoint) external view returns (uint256);
}
