// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAssetRegistry} from "../../../src/interfaces/IAssetRegistry.sol";

/// @notice Test double for OrreryAssetRegistry with the immutable §2.3 hard-deny list.
contract MockRegistry is IAssetRegistry {
    address internal constant DENY_FAKE_WBTC = 0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101;
    address internal constant DENY_EMPTY_CBBTC = 0xd3FCec4E6C6bF5D7369A912Dd52AB810F9b266d1;
    address internal constant DENY_USDT0 = 0x3BdE42a1dA8F1D95564f2c4a51a0cF73a725674C;
    address internal constant DENY_LOOKALIKE_1 = 0x1c8a973a8788C4A57371BEd1611830a83FD580F4;
    address internal constant DENY_LOOKALIKE_2 = 0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e;
    address internal constant DENY_LOOKALIKE_3 = 0xC7C2a1DbA2d58354F4DE66869D607BEC64Cfdff7;

    mapping(address => AssetConfig) internal _configs;
    address[] internal _listed;

    function hardDeniedList() external pure returns (address[6] memory list) {
        list = [DENY_FAKE_WBTC, DENY_EMPTY_CBBTC, DENY_USDT0, DENY_LOOKALIKE_1, DENY_LOOKALIKE_2, DENY_LOOKALIKE_3];
    }

    function isHardDenied(address token) public pure returns (bool) {
        return token == DENY_FAKE_WBTC || token == DENY_EMPTY_CBBTC || token == DENY_USDT0 || token == DENY_LOOKALIKE_1
            || token == DENY_LOOKALIKE_2 || token == DENY_LOOKALIKE_3;
    }

    function setConfig(address token, AssetConfig calldata cfg) external {
        if (isHardDenied(token)) revert TokenHardDenied(token);
        if (!_configs[token].enabled && cfg.enabled) _listed.push(token);
        _configs[token] = cfg;
        emit AssetConfigured(token, cfg);
    }

    function getAssetConfig(address token) external view returns (AssetConfig memory) {
        return _configs[token];
    }

    function isEnabled(address token) external view returns (bool) {
        return _configs[token].enabled;
    }

    function listedAssets() external view returns (address[] memory) {
        return _listed;
    }
}
