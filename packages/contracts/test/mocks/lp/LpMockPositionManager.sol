// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {SqrtPriceMath} from "@uniswap/v4-core/src/libraries/SqrtPriceMath.sol";
import {PositionInfo, PositionInfoLibrary} from "@uniswap/v4-periphery/src/libraries/PositionInfoLibrary.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";

/// @notice Test-only stand-in for the Uniswap v4 PositionManager. Supports the DECREASE_LIQUIDITY and TAKE_PAIR
///         actions used by OrreryLPCredit, with principal paid at a settable pool spot price plus settable fees.
///         The mock must be pre-funded with the underlying tokens it pays out.
contract LpMockPositionManager is ERC721 {
    using SafeERC20 for IERC20;
    using PoolIdLibrary for PoolKey;
    using PositionInfoLibrary for PositionInfo;

    struct Pos {
        PoolKey key;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        bool subscribed;
        uint256 fees0;
        uint256 fees1;
    }

    uint256 public nextTokenId = 1;
    mapping(uint256 => Pos) internal _pos;
    mapping(PoolId => uint160) public spotSqrtPriceX96;
    mapping(address => uint256) internal _owed;
    address[] internal _owedCurrencies;

    error NotApproved(address caller);
    error UnsupportedAction(uint256 action);
    error MinimumNotMet();
    error CurrencyNotSettled();
    error DeadlinePassed(uint256 deadline);

    constructor() ERC721("Mock v4 Positions", "MOCK-V4-POSM") {}

    function mint(address to, PoolKey memory key, int24 tickLower, int24 tickUpper, uint128 liquidity)
        external
        returns (uint256 tokenId)
    {
        tokenId = nextTokenId++;
        Pos storage p = _pos[tokenId];
        p.key = key;
        p.tickLower = tickLower;
        p.tickUpper = tickUpper;
        p.liquidity = liquidity;
        _mint(to, tokenId);
    }

    function setSpotSqrtPrice(PoolKey memory key, uint160 sqrtPriceX96) external {
        spotSqrtPriceX96[key.toId()] = sqrtPriceX96;
    }

    function setSubscribed(uint256 tokenId, bool s) external {
        _pos[tokenId].subscribed = s;
    }

    function accrueFees(uint256 tokenId, uint256 fees0, uint256 fees1) external {
        _pos[tokenId].fees0 += fees0;
        _pos[tokenId].fees1 += fees1;
    }

    function getPoolAndPositionInfo(uint256 tokenId) external view returns (PoolKey memory, PositionInfo info) {
        Pos storage p = _pos[tokenId];
        info = PositionInfoLibrary.initialize(p.key, p.tickLower, p.tickUpper);
        if (p.subscribed) info = info.setSubscribe();
        return (p.key, info);
    }

    function getPositionLiquidity(uint256 tokenId) external view returns (uint128) {
        return _pos[tokenId].liquidity;
    }

    function pendingFees(uint256 tokenId) external view returns (uint256, uint256) {
        return (_pos[tokenId].fees0, _pos[tokenId].fees1);
    }

    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable {
        if (block.timestamp > deadline) revert DeadlinePassed(deadline);
        (bytes memory actions, bytes[] memory params) = abi.decode(unlockData, (bytes, bytes[]));
        for (uint256 i; i < actions.length; ++i) {
            uint256 action = uint8(actions[i]);
            if (action == Actions.DECREASE_LIQUIDITY) {
                _decrease(params[i]);
            } else if (action == Actions.TAKE_PAIR) {
                (Currency c0, Currency c1, address recipient) = abi.decode(params[i], (Currency, Currency, address));
                _take(Currency.unwrap(c0), recipient);
                _take(Currency.unwrap(c1), recipient);
            } else {
                revert UnsupportedAction(action);
            }
        }
        for (uint256 i; i < _owedCurrencies.length; ++i) {
            if (_owed[_owedCurrencies[i]] != 0) revert CurrencyNotSettled();
        }
        delete _owedCurrencies;
    }

    /// @notice Principal amounts `liquidity` would pay at the current mock spot price (rounded down, as v4 does).
    function amountsAtSpot(uint256 tokenId, uint128 liquidity) public view returns (uint256 amount0, uint256 amount1) {
        Pos storage p = _pos[tokenId];
        uint160 sp = spotSqrtPriceX96[p.key.toId()];
        uint160 sa = TickMath.getSqrtPriceAtTick(p.tickLower);
        uint160 sb = TickMath.getSqrtPriceAtTick(p.tickUpper);
        if (sp <= sa) {
            amount0 = SqrtPriceMath.getAmount0Delta(sa, sb, liquidity, false);
        } else if (sp < sb) {
            amount0 = SqrtPriceMath.getAmount0Delta(sp, sb, liquidity, false);
            amount1 = SqrtPriceMath.getAmount1Delta(sa, sp, liquidity, false);
        } else {
            amount1 = SqrtPriceMath.getAmount1Delta(sa, sb, liquidity, false);
        }
    }

    function _decrease(bytes memory param) internal {
        (uint256 tokenId, uint256 liquidity, uint128 min0, uint128 min1,) =
            abi.decode(param, (uint256, uint256, uint128, uint128, bytes));
        if (!_isAuthorized(_ownerOf(tokenId), msg.sender, tokenId)) revert NotApproved(msg.sender);
        Pos storage p = _pos[tokenId];
        uint128 liq = SafeCast.toUint128(liquidity);
        (uint256 a0, uint256 a1) = amountsAtSpot(tokenId, liq);
        if (a0 < min0 || a1 < min1) revert MinimumNotMet();
        p.liquidity -= liq;
        _credit(Currency.unwrap(p.key.currency0), a0 + p.fees0);
        _credit(Currency.unwrap(p.key.currency1), a1 + p.fees1);
        p.fees0 = 0;
        p.fees1 = 0;
    }

    function _credit(address c, uint256 amount) internal {
        if (_owed[c] == 0) _owedCurrencies.push(c);
        _owed[c] += amount;
    }

    function _take(address c, address recipient) internal {
        uint256 amount = _owed[c];
        _owed[c] = 0;
        if (amount > 0) IERC20(c).safeTransfer(recipient, amount);
    }
}
