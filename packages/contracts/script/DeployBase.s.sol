// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {console2} from "forge-std/console2.sol";
import {VmSafe} from "forge-std/Vm.sol";

/// @notice Shared constants, role resolution and output-path policy for the Orrery deploy scripts.
/// @dev Output policy (prevents a fork rehearsal from ever overwriting the committed mainnet address book):
///      - `DEPLOYMENTS_OUT=<dir>`           -> writes `<dir>/<chainId>.json` (+ Safe batch files). Must be a
///                                            directory Foundry may write (see `fs_permissions` in foundry.toml).
///      - `FORK_REHEARSAL=1` or chain 31337 -> writes to `broadcast-rehearsal/` (git-ignored).
///      - chain 4663 / 46630                -> writes `../shared/deployments/<chainId>.json` ONLY when
///                                            `ORRERY_DEPLOY_CONFIRM=<chainId>` is set; otherwise the script
///                                            reverts before broadcasting anything. An anvil fork of 4663 also
///                                            reports chainid 4663, so this explicit confirmation is what tells
///                                            a real deployment apart from a rehearsal.
abstract contract DeployBase is Script {
    // ------------------------------------------------------------------ Robinhood Chain 4663 (spec §2)
    address internal constant COMPANY_WALLET = 0x54d6A3C2cED47946CD7659C9adc28E6239370d16;

    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address internal constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address internal constant CBBTC = 0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4;
    address internal constant TSLA = 0x322F0929c4625eD5bAd873c95208D54E1c003b2d;
    address internal constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
    address internal constant AAPL = 0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9;
    address internal constant SPY = 0x117cc2133c37B721F49dE2A7a74833232B3B4C0C;
    address internal constant QQQ = 0xD5f3879160bc7c32ebb4dC785F8a4F505888de68;
    address internal constant COIN = 0x6330D8C3178a418788dF01a47479c0ce7CCF450b;
    address internal constant MSTR = 0xec262a75e413fAfD0dF80480274532C79D42da09;
    address internal constant SLV = 0x411eFb0E7f985935DAec3D4C3ebaEa0d0AD7D89f;
    address internal constant USO = 0xa30FA36Db767ad9eD3f7a60fC79526fB4d56D344;

    address internal constant FEED_ETH_USD = 0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9;
    address internal constant FEED_CBBTC_USD = 0x0009cD492adf8167f9eEBf1293556A673530a21a;
    address internal constant FEED_BTC_USD = 0xa2c5184bF03d373Dc9dE4876eb4Bce595B460251;
    address internal constant FEED_USDG_USD = 0x61B7e5650328764B076A108EFF5fa7282a1B9aD2;
    address internal constant FEED_TSLA = 0x4A1166a659A55625345e9515b32adECea5547C38;
    address internal constant FEED_NVDA = 0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15;
    address internal constant FEED_AAPL = 0x6B22A786bAa607d76728168703a39Ea9C99f2cD0;
    address internal constant FEED_SPY = 0x319724394D3A0e3669269846abE664Cd621f9f6A;
    address internal constant FEED_QQQ = 0x80901d846d5D7B030F26B480776EE3b29374C2ae;
    address internal constant FEED_COIN = 0xA3a468A452940B7D6b69991207B508c609a98Ef2;
    address internal constant FEED_MSTR = 0x396118bdFB181e6240E74D243F266B061c0edc3D;
    address internal constant FEED_SLV = 0x209b73908e92Ae021826eD79609845451Ecba2ce;
    address internal constant FEED_USO = 0x75a9c76Ef439e2C7c2E5a34Ab105EcFe3766431c;

    address internal constant POOL_MANAGER = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    address internal constant POSITION_MANAGER = 0x58daec3116aae6D93017bAAea7749052E8a04fA7;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    uint256 internal constant TIMELOCK_DELAY = 86_400;

    struct Roles {
        address safe; // sole OwnerTimelock proposer / executor / canceller, LP-locker beneficiary
        address guardian; // pause guardian of every GuardedPause contract
        address teamBeneficiary; // OrreryVesting beneficiary
        address lpFeeRecipient; // OrreryLpLocker fee recipient
        address rewardsPublisher; // OrreryRewardsDistributor epoch publisher
    }

    /// @dev Every role defaults to the company wallet (an EOA) when its env var is unset or empty.
    function _roles() internal view returns (Roles memory r) {
        r.safe = _envAddressOr("SAFE_MULTISIG_ADDRESS", COMPANY_WALLET);
        r.guardian = _envAddressOr("PAUSE_GUARDIAN_ADDRESS", COMPANY_WALLET);
        r.teamBeneficiary = _envAddressOr("TEAM_VESTING_BENEFICIARY", COMPANY_WALLET);
        r.lpFeeRecipient = _envAddressOr("LP_FEE_RECIPIENT", COMPANY_WALLET);
        r.rewardsPublisher = _envAddressOr("REWARDS_PUBLISHER_ADDRESS", COMPANY_WALLET);
    }

    function _logRoles(Roles memory r) internal pure {
        console2.log("Safe (timelock proposer/executor):", r.safe);
        console2.log("Pause guardian:                   ", r.guardian);
        console2.log("Team vesting beneficiary:         ", r.teamBeneficiary);
        console2.log("LP fee recipient:                 ", r.lpFeeRecipient);
        console2.log("Rewards publisher:                ", r.rewardsPublisher);
        if (r.safe == COMPANY_WALLET) {
            console2.log("NOTE: SAFE_MULTISIG_ADDRESS unset -> timelock is controlled by the company wallet EOA.");
        }
    }

    function _envAddressOr(string memory name, address fallbackAddr) internal view returns (address) {
        string memory raw = vm.envOr(name, string(""));
        if (bytes(raw).length == 0) return fallbackAddr;
        address a = vm.parseAddress(raw);
        require(a != address(0), string.concat(name, " is the zero address"));
        return a;
    }

    function _envFlag(string memory name) internal view returns (bool) {
        bytes32 h = keccak256(bytes(vm.envOr(name, string(""))));
        return h == keccak256("1") || h == keccak256("true");
    }

    /// @dev Starts broadcasting with DEPLOYER_PRIVATE_KEY when set, else with the CLI signer
    ///      (--account / --ledger / --private-key). Returns the broadcaster address.
    function _startBroadcast() internal returns (address deployer) {
        string memory pkRaw = vm.envOr("DEPLOYER_PRIVATE_KEY", string(""));
        if (bytes(pkRaw).length != 0) {
            vm.startBroadcast(vm.parseUint(pkRaw));
        } else {
            vm.startBroadcast();
        }
        (VmSafe.CallerMode mode, address sender,) = vm.readCallers();
        require(mode == VmSafe.CallerMode.RecurrentBroadcast, "broadcast not active");
        deployer = sender;
    }

    // ------------------------------------------------------------------ output paths

    function _isRehearsal() internal view returns (bool) {
        return _envFlag("FORK_REHEARSAL") || block.chainid == 31_337;
    }

    /// @notice Directory receiving `<chainId>.json` and the Safe batch files (relative to packages/contracts).
    function _outDir() internal view returns (string memory dir) {
        dir = vm.envOr("DEPLOYMENTS_OUT", string(""));
        if (bytes(dir).length != 0) return dir;
        if (_isRehearsal()) return "broadcast-rehearsal";
        if (block.chainid == 4663 || block.chainid == 46_630) {
            require(
                vm.envOr("ORRERY_DEPLOY_CONFIRM", uint256(0)) == block.chainid,
                "Refusing to write packages/shared/deployments: set ORRERY_DEPLOY_CONFIRM=<chainId> for a real deploy, or FORK_REHEARSAL=1 / DEPLOYMENTS_OUT=<dir> for a rehearsal"
            );
            return "../shared/deployments";
        }
        revert("Unsupported chain: set DEPLOYMENTS_OUT=<dir>");
    }

    function _deploymentsPath(string memory dir) internal view returns (string memory) {
        return string.concat(dir, "/", vm.toString(block.chainid), ".json");
    }

    // ------------------------------------------------------------------ ISO-8601 timestamp

    /// @dev UTC `YYYY-MM-DDTHH:MM:SSZ`.
    function _isoTimestamp(uint256 ts) internal pure returns (string memory) {
        uint256 secs = ts % 86_400;
        return string.concat(
            _isoDate(ts / 86_400), "T", _pad2(secs / 3600), ":", _pad2((secs % 3600) / 60), ":", _pad2(secs % 60), "Z"
        );
    }

    /// @dev Howard Hinnant's civil-from-days algorithm (days since 1970-01-01 -> YYYY-MM-DD).
    function _isoDate(uint256 daysSinceEpoch) private pure returns (string memory) {
        uint256 z = daysSinceEpoch + 719_468;
        uint256 era = z / 146_097;
        uint256 doe = z - era * 146_097;
        uint256 yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        uint256 doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        uint256 mp = (5 * doy + 2) / 153;
        uint256 d = doy - (153 * mp + 2) / 5 + 1;
        uint256 m = mp < 10 ? mp + 3 : mp - 9;
        uint256 y = yoe + era * 400 + (m <= 2 ? 1 : 0);
        return string.concat(vm.toString(y), "-", _pad2(m), "-", _pad2(d));
    }

    function _pad2(uint256 v) private pure returns (string memory) {
        return v < 10 ? string.concat("0", vm.toString(v)) : vm.toString(v);
    }
}
