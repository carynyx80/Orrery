// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IAssetRegistry} from "../../../src/interfaces/IAssetRegistry.sol";

/// @notice Test-only asset registry: per-token enabled flag and decimals, with the immutable §2.3 hard-deny list.
contract LpMockRegistry is IAssetRegistry {
    mapping(address => AssetConfig) internal _cfg;
    address[] internal _listed;

    function setAsset(address token, bool enabled, uint8 decimals_) external {
        if (isHardDenied(token)) revert TokenHardDenied(token);
        if (_cfg[token].decimals == 0) _listed.push(token);
        AssetConfig storage c = _cfg[token];
        c.enabled = enabled;
        c.decimals = decimals_;
        emit AssetConfigured(token, c);
    }

    function isHardDenied(address token) public pure returns (bool) {
        return token == 0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101
            || token == 0xd3FCec4E6C6bF5D7369A912Dd52AB810F9b266d1
            || token == 0x3BdE42a1dA8F1D95564f2c4a51a0cF73a725674C
            || token == 0x1c8a973a8788C4A57371BEd1611830a83FD580F4
            || token == 0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e
            || token == 0xC7C2a1DbA2d58354F4DE66869D607BEC64Cfdff7;
    }

    function getAssetConfig(address token) external view returns (AssetConfig memory) {
        return _cfg[token];
    }

    function isEnabled(address token) external view returns (bool) {
        return _cfg[token].enabled;
    }

    function listedAssets() external view returns (address[] memory) {
        return _listed;
    }
}
