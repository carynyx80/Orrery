// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Actions} from "v4-periphery/libraries/Actions.sol";

/// @notice Offline stand-in for the v4 PositionManager: decodes DECREASE_LIQUIDITY(0) + TAKE_PAIR exactly like the
///         real contract and pays out pre-funded "accrued fees". Live behaviour is covered by the fork suite.
contract MockPositionManager is ERC721 {
    struct Pos {
        PoolKey key;
        uint128 liquidity;
        uint256 fees0;
        uint256 fees1;
    }

    mapping(uint256 => Pos) internal _pos;
    uint256 public nextTokenId = 1;
    uint256 public lastDecreaseLiquidity;

    error BadActions();
    error NotApproved();
    error DeadlinePassed();

    constructor() ERC721("Uniswap v4 Positions NFT", "UNI-V4-POSM") {}

    function mint(address to, address c0, address c1, uint128 liquidity) external returns (uint256 tokenId) {
        tokenId = nextTokenId++;
        _pos[tokenId].key = PoolKey(Currency.wrap(c0), Currency.wrap(c1), 3000, 60, IHooks(address(0)));
        _pos[tokenId].liquidity = liquidity;
        _mint(to, tokenId);
    }

    function accrue(uint256 tokenId, uint256 f0, uint256 f1) external {
        _pos[tokenId].fees0 += f0;
        _pos[tokenId].fees1 += f1;
    }

    function getPoolAndPositionInfo(uint256 tokenId) external view returns (PoolKey memory, uint256) {
        return (_pos[tokenId].key, 0);
    }

    function getPositionLiquidity(uint256 tokenId) external view returns (uint128) {
        return _pos[tokenId].liquidity;
    }

    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable {
        if (block.timestamp > deadline) revert DeadlinePassed();
        (bytes memory actions, bytes[] memory params) = abi.decode(unlockData, (bytes, bytes[]));
        if (
            actions.length != 2 || uint8(actions[0]) != Actions.DECREASE_LIQUIDITY
                || uint8(actions[1]) != Actions.TAKE_PAIR
        ) {
            revert BadActions();
        }
        (uint256 tokenId, uint256 liquidity,,,) = abi.decode(params[0], (uint256, uint256, uint128, uint128, bytes));
        if (!_isAuthorized(ownerOf(tokenId), msg.sender, tokenId)) revert NotApproved();
        lastDecreaseLiquidity = liquidity;
        (Currency c0, Currency c1, address recipient) = abi.decode(params[1], (Currency, Currency, address));
        Pos storage p = _pos[tokenId];
        uint256 f0 = p.fees0;
        uint256 f1 = p.fees1;
        p.fees0 = 0;
        p.fees1 = 0;
        if (f0 > 0) require(IERC20(Currency.unwrap(c0)).transfer(recipient, f0), "transfer0");
        if (f1 > 0) require(IERC20(Currency.unwrap(c1)).transfer(recipient, f1), "transfer1");
    }
}
