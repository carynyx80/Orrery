// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/types/PoolId.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {StateLibrary} from "v4-core/libraries/StateLibrary.sol";
import {LiquidityAmounts} from "v4-periphery/libraries/LiquidityAmounts.sol";
import {Actions} from "v4-periphery/libraries/Actions.sol";

import {DeployBase} from "./DeployBase.s.sol";
import {OwnerTimelock} from "../src/governance/OwnerTimelock.sol";
import {FeeBurnRouter} from "../src/token/FeeBurnRouter.sol";
import {OrreryToken} from "../src/token/OrreryToken.sol";
import {OrreryVesting} from "../src/token/OrreryVesting.sol";
import {OrreryRewardsDistributor} from "../src/token/OrreryRewardsDistributor.sol";
import {OrreryLpLocker} from "../src/token/OrreryLpLocker.sol";
import {IPositionManagerMinimal} from "../src/interfaces/IPositionManagerMinimal.sol";
import {IAllowanceTransferMinimal} from "../src/interfaces/uniswap/IAllowanceTransferMinimal.sol";

/// @dev The PositionManager surface used by this script (`nextTokenId` is not in the src minimal interface).
interface IPositionManagerDeploy is IPositionManagerMinimal {
    function nextTokenId() external view returns (uint256);
}

/// @title DeployToken — Orrery Stage 3 (spec §7.1, §13.3 step 7)
/// @notice Deploys OrreryVesting, OrreryToken (75% deployer for the LP, 15% RewardsDistributor, 10% Vesting),
///         OrreryRewardsDistributor and OrreryLpLocker; initializes the ORRY/USDG v4 pool at
///         `ORRY_INITIAL_PRICE_USDG` and seeds it with a SINGLE-SIDED ORRY position (no USDG needed) whose NFT is
///         locked in the LpLocker. FeeBurnRouter is already owned by the OwnerTimelock, so the
///         `setOrryToken` + `enableBurn` calls are emitted as a Safe Transaction Builder batch
///         (`<chainId>.safe-batch.json` = timelock.scheduleBatch, `<chainId>.safe-batch-execute.json` =
///         timelock.executeBatch after the 24 h delay) instead of being called here.
contract DeployToken is DeployBase {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint256 internal constant SUPPLY = 100_000_000e18;
    uint256 internal constant LP_AMOUNT = 75_000_000e18;
    uint256 internal constant REWARDS_AMOUNT = 15_000_000e18;
    uint256 internal constant TEAM_AMOUNT = 10_000_000e18;
    uint64 internal constant TEAM_CLIFF = 90 days;
    uint64 internal constant TEAM_VEST = 365 days;
    /// @dev 15M / 52 weekly epochs, rounded down to whole ORRY (288,461 ORRY).
    uint256 internal constant DEFAULT_MAX_EPOCH_ALLOCATION = (REWARDS_AMOUNT / 52) / 1e18 * 1e18;
    bytes32 internal constant STAGE3_SALT = keccak256("orrery.stage3.enable-burn.v1");

    struct Pool {
        PoolKey key;
        uint160 sqrtPriceX96;
        int24 tick;
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
        uint256 tokenId;
        uint256 orrySpent;
    }

    OrreryToken public token;
    OrreryVesting public vesting;
    OrreryRewardsDistributor public rewards;
    OrreryLpLocker public locker;
    Pool internal _pool;

    address public deployer;
    Roles internal _r;
    address internal _timelock;
    address internal _feeBurnRouter;
    uint256 internal _priceWad;
    uint24 internal _fee;
    int24 internal _tickSpacing;

    function run() external {
        _r = _roles();
        string memory dir = _outDir();
        string memory outPath = _deploymentsPath(dir);
        _loadCore(outPath);

        // Never guess a launch price: it must be supplied explicitly (USDG per 1 ORRY, decimal string, e.g. "0.01").
        string memory priceRaw = vm.envOr("ORRY_INITIAL_PRICE_USDG", string(""));
        require(bytes(priceRaw).length != 0, "ORRY_INITIAL_PRICE_USDG is required (USDG per ORRY, e.g. 0.01)");
        _priceWad = _parseDecimalWad(priceRaw);
        require(_priceWad != 0, "ORRY_INITIAL_PRICE_USDG must be > 0");
        uint256 feeRaw = vm.envOr("ORRY_POOL_FEE", uint256(3000));
        uint256 spacingRaw = vm.envOr("ORRY_POOL_TICK_SPACING", uint256(60));
        // v4 static-fee pools: fee <= 100% (1e6 pips); TickMath.MAX_TICK_SPACING = 32767.
        require(feeRaw <= 1_000_000, "ORRY_POOL_FEE must be <= 1000000 (pips)");
        require(spacingRaw >= 1 && spacingRaw <= 32_767, "ORRY_POOL_TICK_SPACING must be in [1, 32767]");
        // casting is safe because both values were range-checked above
        // forge-lint: disable-next-line(unsafe-typecast)
        _fee = uint24(feeRaw);
        // forge-lint: disable-next-line(unsafe-typecast)
        _tickSpacing = int24(int256(spacingRaw));
        uint256 maxEpochAllocation = vm.envOr("REWARDS_MAX_EPOCH_ALLOCATION", DEFAULT_MAX_EPOCH_ALLOCATION);

        _logRoles(_r);
        console2.log("Initial price (USDG per ORRY, wad):", _priceWad);
        console2.log("ORRY/USDG pool fee:", uint256(_fee));
        console2.log("ORRY/USDG pool tickSpacing:");
        console2.logInt(_tickSpacing);

        deployer = _startBroadcast();
        console2.log("Deployer:", deployer);

        // Vesting first (token mints to it). RewardsDistributor needs the token address, so its address is
        // predicted from the deployer nonce and checked after deployment.
        vesting = new OrreryVesting(deployer);
        uint64 nonce = vm.getNonce(deployer);
        address predictedRewards = vm.computeCreateAddress(deployer, nonce + 1);
        address[] memory recipients = new address[](3);
        uint256[] memory amounts = new uint256[](3);
        (recipients[0], amounts[0]) = (deployer, LP_AMOUNT);
        (recipients[1], amounts[1]) = (predictedRewards, REWARDS_AMOUNT);
        (recipients[2], amounts[2]) = (address(vesting), TEAM_AMOUNT);
        token = new OrreryToken(recipients, amounts);
        rewards = new OrreryRewardsDistributor(token, _timelock, _r.rewardsPublisher, maxEpochAllocation);
        require(address(rewards) == predictedRewards, "RewardsDistributor address prediction failed");

        OrreryVesting.ScheduleInput[] memory schedules = new OrreryVesting.ScheduleInput[](1);
        schedules[0] = OrreryVesting.ScheduleInput({
            beneficiary: _r.teamBeneficiary,
            totalAmount: TEAM_AMOUNT,
            start: uint64(block.timestamp),
            cliffDuration: TEAM_CLIFF,
            vestingDuration: TEAM_VEST
        });
        vesting.initialize(token, schedules);

        locker = new OrreryLpLocker(
            IPositionManagerMinimal(POSITION_MANAGER), _r.safe, _r.lpFeeRecipient, block.timestamp + 365 days + 1 hours
        );

        _seedPool();
        vm.stopBroadcast();

        _verify();
        _write(outPath);
        _writeSafeBatches(dir);
        _log();
    }

    // ------------------------------------------------------------------ pool seeding

    function _seedPool() internal {
        address orry = address(token);
        bool orryIs0 = orry < USDG;
        Pool storage p = _pool;
        p.key = PoolKey({
            currency0: Currency.wrap(orryIs0 ? orry : USDG),
            currency1: Currency.wrap(orryIs0 ? USDG : orry),
            fee: _fee,
            tickSpacing: _tickSpacing,
            hooks: IHooks(address(0))
        });
        // price (currency1 raw per currency0 raw): ORRY has 18 decimals, USDG 6 -> raw USDG per raw ORRY = wad / 1e30.
        p.sqrtPriceX96 = orryIs0
            ? _toSqrtPrice(Math.sqrt(Math.mulDiv(_priceWad, 1 << 192, 1e30)))
            : _toSqrtPrice(Math.sqrt(Math.mulDiv(1 << 192, 1e30, _priceWad)));

        IPoolManager pm = IPoolManager(POOL_MANAGER);
        (uint160 existing,,,) = pm.getSlot0(p.key.toId());
        require(existing == 0, "ORRY/USDG pool already initialized");
        p.tick = pm.initialize(p.key, p.sqrtPriceX96);

        // Single-sided ORRY range strictly on the ORRY side of the current tick:
        //  - ORRY = currency0: [first usable tick ABOVE the current tick, max usable tick]  -> token0 only
        //  - ORRY = currency1: [min usable tick, last usable tick <= current tick]         -> token1 only
        int24 ts = _tickSpacing;
        int24 floorTick = _floorToSpacing(p.tick, ts);
        if (orryIs0) {
            p.tickLower = floorTick + ts;
            p.tickUpper = TickMath.maxUsableTick(ts);
            p.liquidity = LiquidityAmounts.getLiquidityForAmount0(
                TickMath.getSqrtPriceAtTick(p.tickLower), TickMath.getSqrtPriceAtTick(p.tickUpper), LP_AMOUNT
            );
        } else {
            p.tickLower = TickMath.minUsableTick(ts);
            p.tickUpper = floorTick;
            p.liquidity = LiquidityAmounts.getLiquidityForAmount1(
                TickMath.getSqrtPriceAtTick(p.tickLower), TickMath.getSqrtPriceAtTick(p.tickUpper), LP_AMOUNT
            );
        }
        require(p.tickLower < p.tickUpper && p.liquidity > 0, "empty LP range");

        // v4 PositionManager pulls tokens through Permit2. Only ORRY is approved: USDG max = 0, so if the pool were
        // somehow initialized at a different price that puts the range in-range, the mint reverts instead of
        // spending USDG.
        token.approve(PERMIT2, LP_AMOUNT);
        // casting to 'uint160' is safe because LP_AMOUNT (7.5e25) < 2**160
        // forge-lint: disable-next-line(unsafe-typecast)
        uint160 permitAmount = uint160(LP_AMOUNT);
        IAllowanceTransferMinimal(PERMIT2)
            .approve(orry, POSITION_MANAGER, permitAmount, uint48(block.timestamp + 1 hours));

        uint256 before = token.balanceOf(deployer);
        p.tokenId = IPositionManagerDeploy(POSITION_MANAGER).nextTokenId();
        bytes memory actions = abi.encodePacked(uint8(Actions.MINT_POSITION), uint8(Actions.SETTLE_PAIR));
        bytes[] memory params = new bytes[](2);
        // casting to 'uint128' is safe because LP_AMOUNT (7.5e25) < 2**128
        // forge-lint: disable-next-line(unsafe-typecast)
        uint128 lpMax = uint128(LP_AMOUNT);
        (uint128 max0, uint128 max1) = orryIs0 ? (lpMax, uint128(0)) : (uint128(0), lpMax);
        params[0] = abi.encode(p.key, p.tickLower, p.tickUpper, uint256(p.liquidity), max0, max1, deployer, bytes(""));
        params[1] = abi.encode(p.key.currency0, p.key.currency1);
        IPositionManagerMinimal(POSITION_MANAGER)
            .modifyLiquidities(abi.encode(actions, params), block.timestamp + 1 hours);
        p.orrySpent = before - token.balanceOf(deployer);

        // PositionManager mints with `_mint` (no receiver hook), so the NFT is minted to the deployer and then
        // safe-transferred: OrreryLpLocker.onERC721Received records the lock.
        IPositionManagerMinimal(POSITION_MANAGER).safeTransferFrom(deployer, address(locker), p.tokenId);
    }

    function _toSqrtPrice(uint256 s) internal pure returns (uint160) {
        require(s >= TickMath.MIN_SQRT_PRICE && s < TickMath.MAX_SQRT_PRICE, "initial price out of v4 range");
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint160(s);
    }

    function _floorToSpacing(int24 tick, int24 ts) internal pure returns (int24) {
        int24 q = tick / ts;
        if (tick < 0 && tick % ts != 0) q -= 1;
        return q * ts;
    }

    // ------------------------------------------------------------------ inputs / outputs

    function _loadCore(string memory outPath) internal {
        require(vm.exists(outPath), string.concat("Core deployments file not found: ", outPath));
        // forge-lint: disable-next-line(unsafe-cheatcode)
        string memory json = vm.readFile(outPath);
        _timelock = vm.parseJsonAddress(json, ".contracts.OwnerTimelock");
        _feeBurnRouter = vm.parseJsonAddress(json, ".contracts.FeeBurnRouter");
        require(!vm.keyExistsJson(json, ".contracts.OrreryToken"), "OrreryToken already recorded: refusing to redeploy");
        require(
            _timelock.code.length != 0 && _feeBurnRouter.code.length != 0, "core contracts have no code on this chain"
        );
        require(FeeBurnRouter(_feeBurnRouter).owner() == _timelock, "FeeBurnRouter not owned by the timelock");
        require(FeeBurnRouter(_feeBurnRouter).orry() == address(0), "FeeBurnRouter already has an ORRY token");
        require(OwnerTimelock(payable(_timelock)).hasRole(keccak256("PROPOSER_ROLE"), _r.safe), "safe is not proposer");
    }

    function _verify() internal view {
        require(token.totalSupply() == SUPPLY, "supply");
        require(token.balanceOf(address(rewards)) == REWARDS_AMOUNT, "rewards balance");
        require(token.balanceOf(address(vesting)) == TEAM_AMOUNT, "vesting balance");
        require(vesting.initialized() && vesting.totalAllocated() == TEAM_AMOUNT, "vesting init");
        require(rewards.owner() == _timelock, "rewards owner");
        require(IPositionManagerMinimal(POSITION_MANAGER).ownerOf(_pool.tokenId) == address(locker), "LP not in locker");
        require(locker.isLocked(_pool.tokenId), "LP lock not recorded");
        require(locker.unlockTimestamp() >= block.timestamp + 365 days, "lock too short");
    }

    function _write(string memory outPath) internal {
        // forge-lint: disable-next-line(unsafe-cheatcode)
        string memory json = vm.readFile(outPath);
        string memory c = "contracts";
        string[] memory keys = vm.parseJsonKeys(json, ".contracts");
        for (uint256 i = 0; i < keys.length; ++i) {
            vm.serializeAddress(c, keys[i], vm.parseJsonAddress(json, string.concat(".contracts.", keys[i])));
        }
        vm.serializeAddress(c, "OrreryToken", address(token));
        vm.serializeAddress(c, "OrreryVesting", address(vesting));
        vm.serializeAddress(c, "OrreryRewardsDistributor", address(rewards));
        string memory contractsJson = vm.serializeAddress(c, "OrreryLpLocker", address(locker));

        string memory o = "deployment";
        vm.serializeUint(o, "chainId", vm.parseJsonUint(json, ".chainId"));
        vm.serializeString(o, "deployedAt", vm.parseJsonString(json, ".deployedAt"));
        vm.serializeAddress(o, "deployer", vm.parseJsonAddress(json, ".deployer"));
        string memory out = vm.serializeString(o, "contracts", contractsJson);
        vm.writeJson(out, outPath);
        console2.log("Deployments updated:", outPath);
    }

    /// @dev Safe Transaction Builder files. One timelock batch operation binds ORRY and enables burns atomically.
    function _writeSafeBatches(string memory dir) internal {
        address[] memory targets = new address[](2);
        uint256[] memory values = new uint256[](2);
        bytes[] memory payloads = new bytes[](2);
        targets[0] = _feeBurnRouter;
        targets[1] = _feeBurnRouter;
        payloads[0] = abi.encodeCall(FeeBurnRouter.setOrryToken, (address(token)));
        payloads[1] = abi.encodeCall(FeeBurnRouter.enableBurn, (_fee, _tickSpacing, address(0)));

        bytes memory scheduleData = abi.encodeCall(
            OwnerTimelock(payable(_timelock)).scheduleBatch,
            (targets, values, payloads, bytes32(0), STAGE3_SALT, TIMELOCK_DELAY)
        );
        bytes memory executeData = abi.encodeCall(
            OwnerTimelock(payable(_timelock)).executeBatch, (targets, values, payloads, bytes32(0), STAGE3_SALT)
        );
        bytes32 opId =
            OwnerTimelock(payable(_timelock)).hashOperationBatch(targets, values, payloads, bytes32(0), STAGE3_SALT);

        string memory base = string.concat(dir, "/", vm.toString(block.chainid));
        // forge-lint: disable-next-line(unsafe-cheatcode)
        vm.writeFile(
            string.concat(base, ".safe-batch.json"),
            _txBuilderJson(
                "Orrery Stage 3 (1/2): schedule FeeBurnRouter.setOrryToken + enableBurn",
                string.concat(
                    "OwnerTimelock.scheduleBatch, delay 86400 s. Timelock operation id ",
                    vm.toString(opId),
                    ". Execute with the companion safe-batch-execute file after the delay."
                ),
                scheduleData
            )
        );
        // forge-lint: disable-next-line(unsafe-cheatcode)
        vm.writeFile(
            string.concat(base, ".safe-batch-execute.json"),
            _txBuilderJson(
                "Orrery Stage 3 (2/2): execute FeeBurnRouter.setOrryToken + enableBurn",
                string.concat(
                    "OwnerTimelock.executeBatch for operation id ",
                    vm.toString(opId),
                    ". Valid once timelock.isOperationReady(id) is true (>= 24 h after scheduling)."
                ),
                executeData
            )
        );
        console2.log("Timelock operation id:");
        console2.logBytes32(opId);
        console2.log("scheduleBatch calldata (to OwnerTimelock):");
        console2.logBytes(scheduleData);
        console2.log("executeBatch calldata (to OwnerTimelock, after 24h):");
        console2.logBytes(executeData);
    }

    function _txBuilderJson(string memory name, string memory description, bytes memory data)
        internal
        view
        returns (string memory)
    {
        return string.concat(
            '{"version":"1.0","chainId":"',
            vm.toString(block.chainid),
            '","createdAt":',
            vm.toString(block.timestamp * 1000),
            ',"meta":{"name":"',
            name,
            '","description":"',
            description,
            '","txBuilderVersion":"1.16.5","createdFromSafeAddress":"',
            vm.toString(_r.safe),
            '","createdFromOwnerAddress":"","checksum":""},"transactions":[{"to":"',
            vm.toString(_timelock),
            '","value":"0","data":"',
            vm.toString(data),
            '","contractMethod":null,"contractInputsValues":null}]}'
        );
    }

    /// @dev Parses a non-negative decimal string ("0.01", "1", "12.5") into an 18-decimal fixed-point value.
    function _parseDecimalWad(string memory s) internal pure returns (uint256 wad) {
        bytes memory b = bytes(s);
        uint256 intPart;
        uint256 frac;
        uint256 fracDigits;
        bool dot;
        for (uint256 i = 0; i < b.length; ++i) {
            bytes1 ch = b[i];
            if (ch == ".") {
                require(!dot, "ORRY_INITIAL_PRICE_USDG: more than one '.'");
                dot = true;
                continue;
            }
            require(ch >= "0" && ch <= "9", "ORRY_INITIAL_PRICE_USDG: not a decimal number");
            uint256 d = uint8(ch) - 48;
            if (dot) {
                require(fracDigits < 18, "ORRY_INITIAL_PRICE_USDG: more than 18 decimals");
                frac = frac * 10 + d;
                ++fracDigits;
            } else {
                intPart = intPart * 10 + d;
            }
        }
        wad = intPart * 1e18 + frac * 10 ** (18 - fracDigits);
    }

    function _log() internal view {
        Pool storage p = _pool;
        console2.log("=== Orrery Stage 3 (chain", block.chainid, ") ===");
        console2.log("OrreryToken              ", address(token));
        console2.log("OrreryVesting            ", address(vesting));
        console2.log("OrreryRewardsDistributor ", address(rewards));
        console2.log("OrreryLpLocker           ", address(locker));
        console2.log("ORRY/USDG PoolId:");
        console2.logBytes32(PoolId.unwrap(p.key.toId()));
        console2.log("  sqrtPriceX96:", uint256(p.sqrtPriceX96));
        console2.log("  tick / tickLower / tickUpper:");
        console2.logInt(p.tick);
        console2.logInt(p.tickLower);
        console2.logInt(p.tickUpper);
        console2.log("  liquidity:", uint256(p.liquidity));
        console2.log("  LP tokenId (locked):", p.tokenId);
        console2.log("  ORRY in LP / ORRY dust left with deployer:", p.orrySpent, LP_AMOUNT - p.orrySpent);
    }
}
