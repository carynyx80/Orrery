// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IFeeBurnRouter {
    enum FeeSource {
        PERPS_BUILDER,
        SWAP,
        CREDIT,
        FIXED_CREDIT,
        OTC
    }

    event ProtocolFeeReceived(address indexed token, uint256 amount, FeeSource indexed source, uint256 timestamp);
    event ExternalRevenueDeposited(address indexed depositor, uint256 usdgAmount, bytes32 indexed hlBatchRef, uint256 timestamp);
    event BuybackAndBurnExecuted(
        address indexed caller,
        uint256 usdgSpent,
        uint256 orryBurned,
        uint256 bountyUsdg,
        uint256 cumulativeOrryBurned,
        uint256 timestamp
    );

    /// @notice Push-model: caller (an authorized fee source) MUST have already transferred `amount` of `token`
    ///         to the router in the same transaction before calling. The router verifies its balance delta.
    function notifyProtocolFee(address token, uint256 amount, FeeSource source) external;
    function depositExternalRevenue(uint256 usdgAmount, bytes32 hlBatchRef) external;
}
