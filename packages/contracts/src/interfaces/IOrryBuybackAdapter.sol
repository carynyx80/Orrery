// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Pluggable USDG -> $ORRY route for `FeeBurnRouter.executeBuybackAndBurn`.
///         Lets governance point buybacks at wherever $ORRY trades (e.g. a launchpad-graduated pool quoted in ETH,
///         behind a hook) without redeploying the router. The router approves exactly `usdgIn`, calls
///         `buyOrry`, then measures its own $ORRY balance increase and enforces the minimum-out guard itself, so an
///         adapter can never make the router accept a worse fill than the caller and reference price allow.
interface IOrryBuybackAdapter {
    /// @notice Pull `usdgIn` USDG from msg.sender, buy $ORRY, and transfer all of it to msg.sender.
    /// @return orryOut $ORRY sent to msg.sender (informational; the router measures balances).
    function buyOrry(uint256 usdgIn) external returns (uint256 orryOut);
}
