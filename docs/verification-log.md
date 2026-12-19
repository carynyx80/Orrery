# Orrery — Build-Time Verification Log (§2.6)

All probes below were executed from the build sandbox on **2026-12-19** (UTC) against the public Robinhood Chain
mainnet RPC `https://rpc.mainnet.chain.robinhood.com` with Foundry `cast` 1.5.1-stable (commit `b0a9dd9`), unless
stated otherwise. Mainnet head during the session: block `141,843,651` (10:18 UTC) → `141,850,358` (10:3x UTC).
Outputs are pasted verbatim (trimmed only where marked). Nothing in this log is estimated or copied from the spec:
every value is either a live read or explicitly marked **pending** with the exact command still to run.

Legend: **PASS** = matches the spec · **DRIFT** = live value differs from the spec snapshot for an expected reason
(supply / multiplier changes) · **FINDING** = contradicts or refines the spec and must be acted on ·
**PENDING** = could not be executed from this sandbox.

## Summary

| ID | Status | Result |
|---|---|---|
| V1 | PARTIAL | Mainnet chain id `4663` confirmed (RPC + ArbSys precompile, ArbOS `116`). `block.timestamp` is monotone, ~0.137 s blocks, several L2 blocks share one timestamp → time logic must use `block.timestamp` (never `block.number`). **Cancun:** PUSH0, TSTORE/TLOAD, MCOPY and BLOBHASH execute; **BLOBBASEFEE is rejected** (`BLOBBASEFEE is not supported on Arbitrum`) — FINDING, see below. **Testnet `46630` RPC and explorer could not be reached** from this sandbox (egress proxy `403`) — PENDING. |
| V2 | PARTIAL | Code size, `name/symbol/decimals/totalSupply` read for all 16 §2.2 tokens and all 6 hard-denied addresses; all decimals match the spec; stock tokens are 283-byte proxies exposing `uiMultiplier()`/`oraclePaused()` (all `false`). DRIFT in supplies and in SPY `uiMultiplier` (now `1.003984…`, spec `1.001718`). Transfer-delta (fee-on-transfer) fork test: PENDING (owned by the OrreryCredit fork suite). |
| V3 | NOT RUN HERE | Owned by the swap-router workstream (StateView pool-key script). |
| V4 | DONE (sampling) | All 14 feeds: `description()` matches `packages/shared/src/feeds.ts`, `decimals() = 8`. 200-round sampling: crypto feeds max gap 10,083–19,836 s; `USDG / USD` updates every ~86,400 s (24 h heartbeat, max 86,487 s); **equity/ETF feeds go silent over weekends for up to 209,902 s (58.3 h)**, resuming Monday 01:00 UTC — FINDING for `maxStaleSeconds`. |
| V5 | FINDING | Blockscout API is behind a Cloudflare challenge (HTTP 403) from this sandbox, so all contracts ever transferred to the Chainlink feed owner `0xeE27…9C52` were enumerated from on-chain logs instead: **no `RHGLD / USD` feed exists, but a `GLD / USD` feed does** — proxy `0x470a51258068043bd43dc0a56245625c9fe86eb0` (OCR2 aggregator, $334.24, 24 h heartbeat). Keep GLD disabled as collateral until governance explicitly accepts this feed. |
| V6 | PENDING | Requires `api.hyperliquid.xyz` (blocked by sandbox egress). Exact commands listed. |
| V7 | PENDING | Requires `api.hyperliquid.xyz` (blocked by sandbox egress). Exact commands listed. |
| V8 | DEPLOY-TIME | Needs testnet RPC + a deployed contract + `BLOCKSCOUT_API_KEY`. |
| V9 | PARTIAL | Both UniversalRouters have code (24,546 / 24,380 bytes, matching §2.5) and both report `poolManager() = 0x8366…0951`. Swap-execution fork test: owned by the swap-router workstream. |
| V10 | DEPLOY-TIME | Inputs to be provided by Carynyx (listed). |
| Extra | PASS | Every address in `packages/shared/src/{tokens,feeds,uniswap}.ts` has code on 4663 except the intentionally codeless hard-denied `0x3bde…674c`; all feed descriptions match. Company wallet `0x54d6…0d16` is an **EOA** (`eth_getCode = 0x`). Live v4 PositionManager action encoding (MINT_POSITION, SETTLE_PAIR, DECREASE_LIQUIDITY, TAKE_PAIR) proven by the OrreryLPCredit fork test. |

---

## V1 — Network, `block.timestamp`, EVM opcode level, testnet

### Chain id

```text
$ cast chain-id --rpc-url https://rpc.mainnet.chain.robinhood.com
4663
$ cast call 0x0000000000000000000000000000000000000064 "arbChainID()(uint256)" --rpc-url https://rpc.mainnet.chain.robinhood.com
4663
$ cast call 0x0000000000000000000000000000000000000064 "arbOSVersion()(uint256)" --rpc-url https://rpc.mainnet.chain.robinhood.com
116
$ cast call 0x0000000000000000000000000000000000000064 "arbBlockNumber()(uint256)" --rpc-url https://rpc.mainnet.chain.robinhood.com
141843666 [1.418e8]
```

The ArbSys precompile at `0x…64` answers, confirming an Arbitrum Nitro (Orbit) chain.

### Block timestamps (10:18 UTC)

```text
$ cast block-number --rpc-url https://rpc.mainnet.chain.robinhood.com
141843651
$ cast block <n> --rpc-url https://rpc.mainnet.chain.robinhood.com --field timestamp
141843651 -> 1797675511
141843650 -> 1797675510
141843649 -> 1797675510      (same second as the next block)
141843641 -> 1797675509
141843551 -> 1797675498      (100 blocks  = 13 s)
141842651 -> 1797675370      (1,000 blocks = 141 s)
141833651 -> 1797674143      (10,000 blocks = 1,368 s  -> ~0.137 s per block)
$ cast block latest --json   (selected fields)
{'number': '0x8745ccf', 'timestamp': '0x6b2659f8', 'l1BlockNumber': '0x196db52', 'baseFeePerGas': '0x13163b0',
 'gasLimit': '0x4000000000000', 'excessBlobGas': None, 'blobGasUsed': None, 'parentBeaconBlockRoot': None,
 'mixHash': '0x0000000000001100000000000196db52000000000000003d0001000000000000'}
```

What the EVM sees (`NUMBER` = 0x43, `TIMESTAMP` = 0x42, via creation `eth_call` at the same head):

```text
$ cast call --rpc-url https://rpc.mainnet.chain.robinhood.com --create 0x4360005260206000f3 | cast to-dec   # block.number
26663868
$ cast block latest --json | jq '[.number, .l1BlockNumber]'  (decoded)
141852880 26663868
$ cast call --rpc-url https://rpc.mainnet.chain.robinhood.com --create 0x4260005260206000f3 | cast to-dec   # block.timestamp
1797676791
```

Conclusion: `block.timestamp` is non-decreasing, ~7 L2 blocks per second and multiple blocks can share a timestamp;
**`block.number` inside the EVM returns the L1 block number (26,663,868), not the L2 height (141,852,880)** — it
advances in coarse L1 steps. All interest,
cliff, vesting, staleness and timelock logic must use `block.timestamp` — as the spec already mandates. **PASS.**

### EVM opcode level (contract-creation `eth_call`, no deployment)

Each init code computes a value and returns 32 bytes; a successful `0x…2a` proves the opcode executed.

```text
$ cast call --rpc-url https://rpc.mainnet.chain.robinhood.com --create 0x602a5f5260205ff3              # PUSH0 (Shanghai)
0x000000000000000000000000000000000000000000000000000000000000002a
$ cast call --rpc-url https://rpc.mainnet.chain.robinhood.com --create 0x602a60005d60005c60005260206000f3   # TSTORE/TLOAD (EIP-1153)
0x000000000000000000000000000000000000000000000000000000000000002a
$ cast call --rpc-url https://rpc.mainnet.chain.robinhood.com --create 0x602a6000526020600060205e60206020f3 # MCOPY (EIP-5656)
0x000000000000000000000000000000000000000000000000000000000000002a
$ cast call --rpc-url https://rpc.mainnet.chain.robinhood.com --create 0x60004960005260206000f3           # BLOBHASH(0) (EIP-4844)
0x0000000000000000000000000000000000000000000000000000000000000000
$ cast call --rpc-url https://rpc.mainnet.chain.robinhood.com --create 0x4a60005260206000f3               # BLOBBASEFEE (EIP-7516)
Error: server returned an error response: error code -32000: BLOBBASEFEE is not supported on Arbitrum
$ cast call --rpc-url https://rpc.mainnet.chain.robinhood.com --create 0xfe                               # control: INVALID
Error: server returned an error response: error code -32000: invalid opcode: INVALID
```

**FINDING (refines the spec):** the chain is Cancun-level for everything Orrery uses (PUSH0, transient storage, MCOPY),
so `evm_version = "cancun"` in `foundry.toml` is correct, **but `BLOBBASEFEE` (Solidity `block.blobbasefee`) reverts**.
No Orrery contract may read `block.blobbasefee`; the compiler only emits the opcode when that global is used.

### Testnet `46630`

```text
$ timeout 30 cast chain-id --rpc-url https://rpc.testnet.chain.robinhood.com
Error: error sending request for url (https://rpc.testnet.chain.robinhood.com/)
Context:
- Error #0: client error (Connect)
- Error #1: tunnel error: unsuccessful
$ curl -sS -m 20 -o /dev/null -w '%{http_code}' https://explorer.testnet.chain.robinhood.com
curl: (56) CONNECT tunnel failed, response 403
000
[agent-proxy] rpc.testnet.chain.robinhood.com:443 / explorer.testnet.chain.robinhood.com:443 —
connect_rejected, HTTP 403 (this session's network settings don't allow this host)
```

**PENDING:** the sandbox egress proxy blocks both testnet hosts, so nothing is known about the testnet from here (this
is *not* evidence that the testnet is down). Run from an unrestricted machine:

```bash
cast chain-id --rpc-url https://rpc.testnet.chain.robinhood.com          # expect 46630
cast block latest --rpc-url https://rpc.testnet.chain.robinhood.com --field timestamp
cast call --rpc-url https://rpc.testnet.chain.robinhood.com --create 0x602a60005d60005c60005260206000f3   # TSTORE/TLOAD
curl -s -o /dev/null -w '%{http_code}\n' https://explorer.testnet.chain.robinhood.com
```

---

## V2 — Tokens and hard-denied addresses (static reads)

Command per address (block `141,843,965`, 10:19 UTC):

```bash
R=https://rpc.mainnet.chain.robinhood.com
cast codesize $ADDR --rpc-url $R
cast call $ADDR "name()(string)" --rpc-url $R;  cast call $ADDR "symbol()(string)" --rpc-url $R
cast call $ADDR "decimals()(uint8)" --rpc-url $R;  cast call $ADDR "totalSupply()(uint256)" --rpc-url $R
cast call $ADDR "uiMultiplier()(uint256)" --rpc-url $R;  cast call $ADDR "oraclePaused()(bool)" --rpc-url $R   # stock tokens
```

| Symbol | Address | codesize | name() | symbol() | decimals() | totalSupply() raw | uiMultiplier() | oraclePaused() |
|---|---|---|---|---|---|---|---|---|
| USDG | 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168 | 170 | "Global Dollar" | "USDG" | 6 | 655951319204533 [6.559e14] | - | - |
| WETH | 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73 | 2202 | "WETH" | "WETH" | 18 | 33112300716475551089153 [3.311e22] | - | - |
| cbBTC | 0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4 | 1182 | "Coinbase Wrapped BTC" | "cbBTC" | 8 | 5652141564 [5.652e9] | - | - |
| TSLA | 0x322F0929c4625eD5bAd873c95208D54E1c003b2d | 283 | "Tesla • Robinhood Token" | "TSLA" | 18 | 11662093820000000000000 [1.166e22] | 1000000000000000000 [1e18] | false |
| NVDA | 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC | 283 | "NVIDIA • Robinhood Token" | "NVDA" | 18 | 145078406411210000000000 [1.45e23] | 1001881931119260730 [1.001e18] | false |
| AAPL | 0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9 | 283 | "Apple • Robinhood Token" | "AAPL" | 18 | 10361819794610000000000 [1.036e22] | 1001090616965388660 [1.001e18] | false |
| SPY | 0x117cc2133c37B721F49dE2A7a74833232B3B4C0C | 283 | "SPDR S&P 500 ETF Trust • Robinhood Token" | "SPY" | 18 | 27026585271170000000000 [2.702e22] | 1003984856563594557 [1.003e18] | false |
| QQQ | 0xD5f3879160bc7c32ebb4dC785F8a4F505888de68 | 283 | "Invesco QQQ • Robinhood Token" | "QQQ" | 18 | 12212090179760000000000 [1.221e22] | 1000700791241405425 [1e18] | false |
| COIN | 0x6330D8C3178a418788dF01a47479c0ce7CCF450b | 283 | "Coinbase • Robinhood Token" | "COIN" | 18 | 27813865650000000000000 [2.781e22] | 1000000000000000000 [1e18] | false |
| MSTR | 0xec262a75e413fAfD0dF80480274532C79D42da09 | 283 | "Strategy Inc. • Robinhood Token" | "MSTR" | 18 | 106868513690000000000000 [1.068e23] | 1000000000000000000 [1e18] | false |
| SLV | 0x411eFb0E7f985935DAec3D4C3ebaEa0d0AD7D89f | 283 | "iShares Silver Trust • Robinhood Token" | "SLV" | 18 | 44291149040000000000000 [4.429e22] | 1000000000000000000 [1e18] | false |
| USO | 0xa30FA36Db767ad9eD3f7a60fC79526fB4d56D344 | 283 | "United States Oil Fund • Robinhood Token" | "USO" | 18 | 12384386570000000000000 [1.238e22] | 1000000000000000000 [1e18] | false |
| GLD | 0xC9a981FEE1F9DEc688bb123ccDeCc63D0deBFC4e | 283 | "SPDR Gold Trust • Robinhood Token" | "GLD" | 18 | 14734510140000000000000 [1.473e22] | 1000000000000000000 [1e18] | false |
| WBTC | 0x6bac06600D220Ac5Ac281AD1f504D2Cf0F90F6e6 | 835 | "Wrapped BTC" | "WBTC" | 8 | 866944 [8.669e5] | - | - |
| USDC | 0x80e0e24718dbFcad49ECAA6F1e6C89A190586cA8 | 835 | "USD Coin" | "USDC" | 6 | 385396319 [3.853e8] | - | - |
| USDT | 0xe246bc49b0598d7cd9f0ead48b885034f1254380 | 835 | "Tether USD" | "USDT" | 6 | 2599241238 [2.599e9] | - | - |
| DENY_fakeWBTC | 0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101 | 44 | "Wrapped BTC" | "WBTC" | 18 | 1000000000000000000000000000 [1e27] | - | - |
| DENY_emptycbBTC | 0xd3FCec4E6C6bF5D7369A912Dd52AB810F9b266d1 | 835 | "Coinbase Wrapped BTC" | "cbBTC" | 8 | 1 | - | - |
| DENY_USDT0 | 0x3bde42a1da8f1d95564f2c4a51a0cf73a725674c | 0 | `contract ... does not have any code` | `contract ... does not have any code` | `contract ... does not have any code` | `contract ... does not have any code` | - | - |
| DENY_lookalike1 | 0x1c8a973a8788C4A57371BEd1611830a83FD580F4 | 44 | "GameStop • Robinhood Token" | "GME" | 18 | 1000000000000000000000000000 [1e27] | - | - |
| DENY_lookalike2 | 0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e | 3248 | "Trump Media" | "DJT" | 18 | 1000000000000000000000000000 [1e27] | - | - |
| DENY_lookalike3 | 0xC7C2a1DbA2d58354F4DE66869D607BEC64Cfdff7 | 1864 | "Trump Media" | "DJT" | 18 | 1000000000000000000000000000 [1e27] | - | - |

Observations:

- **Decimals: PASS** for every §2.2 token (USDG 6, WETH 18, cbBTC 8, all stock/ETF tokens 18, WBTC 8, USDC 6, USDT 6).
- **Stock tokens: PASS** — all 10 credit stock/ETF tokens and GLD are 283-byte proxies; `uiMultiplier()` and
  `oraclePaused()` answer; `oraclePaused() = false` for all at read time.
- **DRIFT — `uiMultiplier`:** SPY now `1.003984856563594557` (spec snapshot `1.001718`), i.e. a corporate-action
  update landed between 2026-12-17 and 2026-12-19. NVDA `1.001881…`, AAPL `1.001090…`, QQQ `1.000700…` match the spec;
  TSLA/COIN/MSTR/SLV/USO/GLD are exactly `1e18`. This confirms the multiplier must always be read live (never cached).
- **DRIFT — supplies** (expected for live tokens): USDG ≈ 655,951,319 (spec ≈ 659,204,333); WETH ≈ 33,112.30 (spec
  ≈ 34,401.36); cbBTC ≈ 56.52 (spec ≈ 50.884); WBTC 0.00866944 (spec ≈ 0.00567); USDC 385.396319 and USDT 2,599.241238
  match the spec.
- **Hard-deny list: PASS, and the identities are now explicit:**
  - `0x6a45…D101`: 44-byte code, name "Wrapped BTC", symbol WBTC, **18 decimals**, supply 1e27 raw (1,000,000,000) — impostor WBTC, as described.
  - `0xd3FC…66d1`: 835-byte code, "Coinbase Wrapped BTC"/cbBTC, 8 decimals, **totalSupply = 1 raw unit** — empty bridge artifact, as described.
  - `0x3bde…674c`: **0 bytes of code** — as described.
  - `0x1c8a…80F4`: 44-byte code, "GameStop • Robinhood Token"/**GME**, 18 dec, supply 1e9 — a look-alike using the Robinhood naming pattern (GME is not in the verified §2.2 set).
  - `0xFED5…918e`: 3,248-byte code, "Trump Media"/**DJT**, 18 dec, supply 1e9.
  - `0xC7C2…dff7`: 1,864-byte code, "Trump Media"/**DJT**, 18 dec, supply 1e9.
- **PENDING — transfer deltas / pause behaviour:** proving "no hidden fee-on-transfer" needs a fork test that moves
  real balances (`deal` + `transfer` + balance-delta asserts) for USDG, WETH, cbBTC and the 10 stock tokens. That test
  belongs to the OrreryCredit fork suite (`test/fork/`), run with
  `FORK_TESTS=1 forge test --match-path 'test/fork/*' --fork-url $RBH_MAINNET_RPC_URL`.
  Orrery contracts that escrow tokens (`OrreryFixedCredit`) additionally enforce exact received amounts on-chain
  (`TransferAmountMismatch`), so a fee-on-transfer token cannot be escrowed even if one were enabled.

---

## V3 — Uniswap v4 pool keys

Not executed in this workstream (owned by the swap-router / StateView script). The OrreryLPCredit fork test below
does show that a fresh `fee = 3000, tickSpacing = 60, hooks = 0x0` pool can be initialized on the live PoolManager.

---

## V4 — Chainlink feeds: description, age, heartbeat / weekend cadence

### Latest round per feed (block `141,844,426`, timestamp `1797675617` = 2026-12-19 10:20:17 UTC, a **Saturday**)

Commands: `cast call $FEED "description()(string)"`, `"decimals()(uint8)"`,
`"latestRoundData()(uint80,int256,uint256,uint256,uint80)"`, then `"getRoundData(uint80)(…)" <roundId-k>` for
k = 1..6. Age = block timestamp − `updatedAt`.

| Asset | Proxy | description() | expected | match | decimals | answer | updatedAt (UTC) | age s | last 6 update intervals (s, newest first) |
|---|---|---|---|---|---|---|---|---|---|
| WETH | 0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9 | ETH / USD | ETH / USD | yes | 8 | 1567.60000000 | 2026-12-19 08:53:35 | 5202 | [1560, 631, 1530, 7562, 2041, 5432] |
| cbBTC | 0x0009cD492adf8167f9eEBf1293556A673530a21a | CBBTC / USD | CBBTC / USD | yes | 8 | 46981.60657385 | 2026-12-19 08:53:39 | 5198 | [4502, 12814, 4321, 4621, 360, 3301] |
| BTC | 0xa2c5184bF03d373Dc9dE4876eb4Bce595B460251 | BTC / USD | BTC / USD | yes | 8 | 46895.70184010 | 2026-12-19 08:53:42 | 5195 | [4712, 12664, 3721, 4411, 451, 330] |
| USDG | 0x61B7e5650328764B076A108EFF5fa7282a1B9aD2 | USDG / USD | USDG / USD | yes | 8 | 1.00002700 | 2026-12-18 16:03:39 | 65798 | [86426, 86426, 86427, 86401, 86426, 86414] |
| LINK | 0xe86e3422Aa9B5e8ee9f3E41a63975bC387A8bce9 | LINK / USD | LINK / USD | yes | 8 | 8.01784100 | 2026-12-19 09:52:24 | 1673 | [3529, 1621, 7382, 2251, 1650, 330] |
| TSLA | 0x4A1166a659A55625345e9515b32adECea5547C38 | RHTSLA / USD | RHTSLA / USD | yes | 8 | 393.24750000 | 2026-12-18 20:55:37 | 48280 | [30, 7862, 3782, 1230, 2731, 1321] |
| NVDA | 0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15 | RHNVDA / USD | RHNVDA / USD | yes | 8 | 141.75877913 | 2026-12-18 23:08:53 | 40284 | [6182, 1830, 2731, 1291, 6782, 2190] |
| AAPL | 0x6B22A786bAa607d76728168703a39Ea9C99f2cD0 | Robinhood AAPL / USD | Robinhood AAPL / USD | yes | 8 | 338.46373214 | 2026-12-18 21:54:52 | 44725 | [3872, 15544, 810, 3061, 391, 1050] |
| SPY | 0x319724394D3A0e3669269846abE664Cd621f9f6A | RHSPY / USD | RHSPY / USD | yes | 8 | 728.85887038 | 2026-12-18 16:13:37 | 65200 | [2582, 2610, 78085, 6782, 1530, 10263] |
| QQQ | 0x80901d846d5D7B030F26B480776EE3b29374C2ae | Robinhood QQQ / USD | Robinhood QQQ / USD | yes | 8 | 677.89773210 | 2026-12-18 20:59:14 | 48063 | [17136, 1680, 3752, 19475, 24037, 17796] |
| COIN | 0xA3a468A452940B7D6b69991207B508c609a98Ef2 | Robinhood COIN / USD | Robinhood COIN / USD | yes | 8 | 94.97500000 | 2026-12-19 00:35:07 | 35110 | [6482, 810, 2311, 3421, 1050, 211] |
| MSTR | 0x396118bdFB181e6240E74D243F266B061c0edc3D | Robinhood MSTR / USD | Robinhood MSTR / USD | yes | 8 | 60.68995000 | 2026-12-19 00:35:04 | 35113 | [60, 3391, 841, 2341, 450, 180] |
| SLV | 0x209b73908e92Ae021826eD79609845451Ecba2ce | Robinhood SLV / USD | Robinhood SLV / USD | yes | 8 | 38.60500000 | 2026-12-18 19:20:52 | 53965 | [4771, 4322, 1950, 9753, 16265, 23257] |
| USO | 0x75a9c76Ef439e2C7c2E5a34Ab105EcFe3766431c | RHUSO / USD | RHUSO / USD | yes | 8 | 136.64124999 | 2026-12-18 16:23:11 | 64626 | [3961, 4532, 1861, 9033, 3240, 3871] |

### 200-round sampling (heartbeat / weekend estimate)

Method: JSON-RPC batch `eth_call` of `getRoundData(latestRoundId − k)` for k = 0..199 on each proxy
(script reproduced below), then the distribution of consecutive `updatedAt` gaps.

| Asset | rounds sampled | oldest sampled updatedAt (UTC) | median interval s | p95 interval s | max interval s | max interval ended at (UTC) |
|---|---|---|---|---|---|---|
| WETH | 200 | 2026-12-15 03:01 | 1051 | 7443 | 10984 | 2026-12-17 06:45 |
| cbBTC | 200 | 2026-12-13 23:02 | 1290 | 7713 | 19836 | 2026-12-17 09:11 |
| BTC | 200 | 2026-12-14 07:37 | 1290 | 7052 | 15215 | 2026-12-14 13:50 |
| USDG | 197 | 2026-06-05 15:02 | 86422 | 86429 | 86487 | 2026-08-20 15:25 |
| LINK | 200 | 2026-12-15 04:17 | 1260 | 5553 | 10083 | 2026-12-17 08:42 |
| TSLA | 200 | 2026-12-08 15:39 | 1321 | 16012 | 180368 | 2026-12-14 01:00 |
| NVDA | 200 | 2026-12-14 14:31 | 870 | 5912 | 50991 | 2026-12-15 12:43 |
| AAPL | 200 | 2026-11-12 20:52 | 3721 | 65990 | 207791 | 2026-11-30 01:00 |
| SPY | 200 | 2026-11-04 09:30 | 5672 | 86413 | 209902 | 2026-11-09 01:00 |
| QQQ | 200 | 2026-11-24 17:30 | 3121 | 38142 | 197978 | 2026-11-30 01:00 |
| COIN | 200 | 2026-12-14 22:33 | 871 | 6829 | 12304 | 2026-12-18 13:17 |
| MSTR | 200 | 2026-12-15 23:19 | 600 | 5102 | 10594 | 2026-12-17 06:37 |
| SLV | 200 | 2026-12-09 19:40 | 1980 | 11673 | 185511 | 2026-12-14 01:00 |
| USO | 200 | 2026-11-30 03:31 | 3961 | 22357 | 192473 | 2026-12-14 01:00 |

```python
# selectors: latestRoundData() = 0xfeaf968c, getRoundData(uint80) = 0x9a6fc8f5
rid = int(eth_call(feed, "0xfeaf968c")[2:66], 16)
ts  = [int(eth_call(feed, "0x9a6fc8f5" + format(rid - k, "064x"))[2+64*3:2+64*4], 16) for k in range(200)]
gaps = [ts[i] - ts[i+1] for i in range(len(ts) - 1)]
```

Findings:

- **Crypto (ETH, CBBTC, BTC, LINK):** median gap 1,051–1,290 s, max 10,083–19,836 s over 4–5 days. The heartbeat is
  not observable directly (deviation updates dominate); the largest observed silence is **19,836 s (5.5 h) for
  CBBTC / USD**. The spec's "5 h age" note for cbBTC is consistent with this. Recommend `maxStaleSeconds` for
  WETH/cbBTC ≥ 21,600 s (6 h) plus the secondary BTC/USD cross-check; 3,600 s would brick borrows several times a day.
- **USDG / USD:** gaps 86,401–86,487 s → **24 h heartbeat** (confirmed). `maxStaleSeconds` must be > 86,487 s
  (e.g. 90,000 s); a 1 h bound would make USDG pricing (and therefore every USDG-denominated health factor and every
  USDG/x LP valuation) stale ~23 h a day.
- **Equity / ETF (TSLA, NVDA, AAPL, SPY, QQQ, COIN, MSTR, SLV, USO):** intraday median gaps 600–5,672 s, but the
  weekend silence reaches **180,368–209,902 s (50.1–58.3 h)**; every maximum ends on a **Monday 01:00 UTC** (Sunday
  20:00 ET, start of the 24/5 session) — e.g. AAPL/QQQ gap ending 2026-11-30 01:00 (Thanksgiving weekend 207,791 s /
  197,978 s), SPY ending 2026-11-09 01:00 (209,902 s). At the time of this read (Saturday) the equity feeds were
  already 35,110–65,200 s old. **FINDING:** a "48 h" weekend bound is too tight; stock `maxStaleSeconds` must be
  ≥ ~216,000 s (60 h) to avoid weekend reverts in `getBorrowPriceWad`, which is within the registry's 259,200 s cap.
  (Liquidations are unaffected by design only if the oracle's liquidation path tolerates this window.)
- All 14 `description()` strings and `decimals() = 8` match `packages/shared/src/feeds.ts` exactly.
- Side result of the V5 enumeration: the same Chainlink owner also operates `Robinhood TSLA (24/7)`,
  `Robinhood NVDA (24/7)`, `Robinhood GOOGL (24/7)` and `Robinhood SNDK (24/7)` feeds (addresses in the V5 data).
  Their cadence was **not** sampled here (the TSLA 24/7 feed's last update at read time was 2026-12-18 21:01 UTC, i.e.
  it was also silent on Saturday morning), so they are not a verified weekend fallback; sample them before using any
  as a secondary source.

---

## V5 — Does a Chainlink GLD feed exist on 4663?

### Blockscout (attempted)

```text
$ curl -sS -m 30 -i "https://robinhoodchain.blockscout.com/api/v2/search?q=RHGLD"
HTTP/2 403
cf-mitigated: challenge
server: cloudflare
<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title> ...
```

The Blockscout HTML root answers `200`, but every API path returns a Cloudflare bot challenge to non-browser clients
from this sandbox, so the explorer search could not be used.

### On-chain enumeration (executed instead)

Every Chainlink proxy in §2.4 has the same owner:

```text
$ cast call 0x4A1166a659A55625345e9515b32adECea5547C38 "owner()(address)" --rpc-url $R    # RHTSLA / USD
0xeE27D5Ae494300902D90454e8630A3F1C68c9C52
(same owner for ETH/USD 0x78F3…d3A9, Robinhood SLV/USD 0x209b…a2ce, USDG/USD 0x61B7…9aD2; owner code size 171)
```

The public RPC is not an archive node (`historical state … is not available`), but `eth_getLogs` works over 30,000-block
windows. Every `OwnershipTransferred(address indexed from, address indexed to)` log
(`topic0 = 0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0`) with
`to = 0xeE27D5Ae494300902D90454e8630A3F1C68c9C52` was collected from block 0 to `141,849,390`
(4,729 windows, JSON-RPC batches), and
`description()` / `decimals()` / `latestRoundData()` were then read from every contract found.

Result: **194 contracts** transferred to the feed owner, 189 of which expose `description()`, covering **63 distinct
feed descriptions** (a proxy + aggregator(s) per feed). No description contains `RHGLD`; exactly one feed is a gold
feed:

| Contract | Role | `description()` | code size | Details |
|---|---|---|---|---|
| `0x470a51258068043bd43dc0a56245625c9fe86eb0` | **EACAggregatorProxy** (`aggregator()` = `0xeA3F…cCcDB8`, `phaseId()` = 1, same owner `0xeE27…9C52`, 9,571 bytes — identical size to the verified §2.4 proxies) | `GLD / USD` | 9571 | `decimals() = 8`; `latestRoundData()` → answer `33424389649` (**$334.24389649**), `updatedAt = 1797611120` (2026-12-18 16:25:20 UTC) |
| `0xea3f8e77a98d7877b6f8164569a8e82454cccdb8` | aggregator, `typeAndVersion()` = `AccessControlledOCR2Aggregator 1.0.0` | `GLD / USD` | 22337 | first seen in the owner-transfer logs at block 69,006,008 |

```text
$ cast call 0x470a51258068043bd43dc0a56245625c9fe86eb0 "description()(string)" --rpc-url $R
"GLD / USD"
$ cast call 0x470a51258068043bd43dc0a56245625c9fe86eb0 "aggregator()(address)" --rpc-url $R
0xeA3F8E77a98d7877b6F8164569a8e82454cCcDB8
$ cast call 0x470a51258068043bd43dc0a56245625c9fe86eb0 "latestRoundData()(uint80,int256,uint256,uint256,uint80)" --rpc-url $R
18446744073709552021 [1.844e19]
33424389649 [3.342e10]
1797611108 [1.797e9]
1797611120 [1.797e9]
18446744073709552021 [1.844e19]
$ cast call 0xea3f8e77a98d7877b6f8164569a8e82454cccdb8 "typeAndVersion()(string)" --rpc-url $R
"AccessControlledOCR2Aggregator 1.0.0"
```

200-round sampling of `0x470a…6eb0` (same method as V4): oldest sampled round 2026-11-20 05:54 UTC, median gap
6,182 s, p95 47,774 s, **max 86,427 s** (24 h heartbeat pattern; no ~58 h weekend gap like the Robinhood `RH*`
equity feeds, which use `DualAggregator 1.0.0` aggregators).

**FINDING / decision input:** a Chainlink `GLD / USD` feed **does exist** on 4663 at proxy
`0x470a51258068043bd43dc0a56245625c9fe86eb0`, but it is **not** an `RHGLD / USD` / `Robinhood GLD / USD` feed: its
naming and aggregator type (OCR2, not the `DualAggregator` used by every `RH*`/`Robinhood *` stock feed) indicate a
reference price for the GLD ETF share rather than a Robinhood-token feed. Because the GLD token's `uiMultiplier()` is
exactly `1e18` today, `GLD / USD × uiMultiplier` would price one GLD token, but whether to accept this feed is a
governance call. Until it is explicitly approved, **keep GLD disabled as Credit collateral** (as the spec requires) and
do not add this address to `packages/shared/src/feeds.ts`.

All 63 feed descriptions found under the feed owner (for the record; only the §2.4 subset is used by Orrery):
`ANT / USD`, `BTC / USD`, `BTC.B / USD`, `CBBTC / USD`, `ENA / USD`, `ETH / USD`, `EURC / USD`, `GLD / USD`, `LBTC / USD`, `LINK / USD`, `RHAMD / USD`, `RHINTC / USD`, `RHMSFT / USD`, `RHMU / USD`, `RHNVDA / USD`, `RHSNDK / USD`, `RHSPY / USD`, `RHTSLA / USD`, `RHUSO / USD`, `Robinhood AAPL / USD`, `Robinhood AMZN / USD`, `Robinhood ASML / USD`, `Robinhood BABA / USD`, `Robinhood CLSK / USD`, `Robinhood COIN / USD`, `Robinhood CRCL / USD`, `Robinhood CRWV / USD`, `Robinhood DELL-USD`, `Robinhood EWY / USD`, `Robinhood GME / USD`, `Robinhood GOOGL (24/7)`, `Robinhood GOOGL / USD`, `Robinhood IONQ / USD`, `Robinhood META / USD`, `Robinhood MSTR / USD`, `Robinhood NBIS / USD`, `Robinhood NVDA (24/7)`, `Robinhood ORCL / USD`, `Robinhood PLTR / USD`, `Robinhood QQQ / USD`, `Robinhood RGTI / USD`, `Robinhood RKLB / USD`, `Robinhood SGOV-USD`, `Robinhood SLV / USD`, `Robinhood SNDK (24/7)`, `Robinhood SPCX / USD`, `Robinhood TSLA (24/7)`, `Robinhood TSM / USD`, `Robinhood USAR-USD`, `SYRUPUSDC / USD`, `SYRUPUSDC / USDC Exchange Rate`, `SYRUPUSDT / USDT Exchange Rate`, `USDC / USD`, `USDE / USD`, `USDG / USD`, `USDS / USD`, `USDT / USD`, `WBTC / USD`, `WEETH / EETH Exchange Rate`, `WEETH / USD`, `WSTETH / STETH Exchange Rate`, `WSTETH / USD`, `syrupUSDG / USDG Exchange Rate`

Coverage: the first full scan hit 2 rate-limited windows; a second full scan (block 0 → `141,854,165`) completed with
**0 errored windows** and returned the identical set of 194 contracts, so the enumeration of contracts handed to this
owner is complete.

---

## V6 — Hyperliquid builder fee — **PENDING: requires Hyperliquid API access**

`api.hyperliquid.xyz` is not reachable from this sandbox (egress proxy). Run from an unrestricted machine:

```bash
# Max builder fee a user has approved for the Orrery builder address (returns tenths of a bps, expect 15 = 0.015%)
curl -s https://api.hyperliquid.xyz/info -H 'content-type: application/json' \
  -d '{"type":"maxBuilderFee","user":"<USER_ADDRESS>","builder":"0x54d6a3c2ced47946cd7659c9adc28e6239370d16"}'

# Builder fields in fills (expect "builderFee" on fills routed with {"b": builder, "f": 15})
curl -s https://api.hyperliquid.xyz/info -H 'content-type: application/json' \
  -d '{"type":"userFills","user":"<USER_ADDRESS>"}' | jq '.[0]'
```

The `approveBuilderFee` action (`{"type":"approveBuilderFee","hyperliquidChain":"Mainnet","maxFeeRate":"0.015%",
"builder":"0x54d6…0d16","nonce":<ms>}`) must be signed by a real user wallet (EIP-712, chain `0x66eee`) and submitted to
`POST https://api.hyperliquid.xyz/exchange`; then place one order with `"builder":{"b":"0x54d6…0d16","f":15}` and
confirm the fill carries the builder fee. Record the exact rate string accepted and the `f` integer.

## V7 — Hyperliquid equity perps list — **PENDING: requires Hyperliquid API access**

```bash
curl -s https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d '{"type":"meta"}' | jq '.universe[].name'
curl -s https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d '{"type":"perpDexs"}'
# for each HIP-3 dex name returned above:
curl -s https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d '{"type":"meta","dex":"<DEX>"}' | jq '.universe[].name'
```

Map only tickers that literally exist (TSLA, NVDA, AAPL, COIN, MSTR, SPY, QQQ, …) to the 1-Click Hedge; tokens without a
live perp must show the hedge as unavailable.

## V8 — Blockscout verification — **DEPLOY-TIME**

Needs: testnet RPC access (blocked here, see V1), a funded deployer key in `DEPLOYER_PRIVATE_KEY`, one deployed
contract, and `BLOCKSCOUT_API_KEY`. Command to run after the first testnet deployment:

```bash
forge verify-contract <ADDR> src/core/OrreryFixedCredit.sol:OrreryFixedCredit \
  --verifier blockscout --verifier-url https://explorer.testnet.chain.robinhood.com/api/ \
  --chain 46630 --constructor-args $(cast abi-encode "constructor(address,address,address,address,address)" ...) --watch
```

Note: the mainnet Blockscout API (`https://robinhoodchain.blockscout.com/api`) answered `HTTP 403` with
`cf-mitigated: challenge` (Cloudflare bot challenge) to non-browser requests from this sandbox on 2026-12-19; the
verifier may need an API key or an allow-listed IP.

## V9 — UniversalRouter

```text
$ cast codesize 0x8876789976dEcBfCbBbe364623C63652db8C0904 --rpc-url $R      # "modified"
24546
$ cast codesize 0x204FAca1764B154221e35c0d20aBb3c525710498 --rpc-url $R      # 2.1.2 official
24380
$ cast call 0x8876789976dEcBfCbBbe364623C63652db8C0904 "poolManager()(address)" --rpc-url $R
0x8366a39CC670B4001A1121B8F6A443A643e40951
$ cast call 0x204FAca1764B154221e35c0d20aBb3c525710498 "poolManager()(address)" --rpc-url $R
0x8366a39CC670B4001A1121B8F6A443A643e40951
$ cast call 0x58daec3116aae6D93017bAAea7749052E8a04fA7 "poolManager()(address)" --rpc-url $R
0x8366a39CC670B4001A1121B8F6A443A643e40951
$ cast call 0x58daec3116aae6D93017bAAea7749052E8a04fA7 "permit2()(address)" --rpc-url $R
0x000000000022D473030F116dDEE9F6B43aC78BA3
$ cast call 0xf3334192d15450cdd385c8b70e03f9a6bd9e673b "poolManager()(address)" --rpc-url $R   # StateView
0x8366a39CC670B4001A1121B8F6A443A643e40951
$ cast call 0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94 "poolManager()(address)" --rpc-url $R   # V4Quoter
0x8366a39CC670B4001A1121B8F6A443A643e40951
```

Code sizes match §2.5 and both routers (and PositionManager, StateView, V4Quoter) are wired to the same PoolManager.
Which router executes v4 swaps cleanly still needs the swap-execution fork test (swap-router workstream).

## V10 — Operator-provided inputs — **DEPLOY-TIME**

To be provided by Carynyx before deployment: Reown/WalletConnect Project ID (`NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`),
Railway Postgres URL (`DATABASE_URL`), Vercel domain + DNS records, the 3-of-5 Safe multisig signer addresses
(`SAFE_MULTISIG_ADDRESS`) and the Pause Guardian address (`PAUSE_GUARDIAN_ADDRESS`; defaults to the company wallet
below unless overridden). Deployer key and `BLOCKSCOUT_API_KEY` are also required at deploy time.

---

## Shared-package address re-verification (`packages/shared/src/{tokens,feeds,uniswap}.ts`)

- `tokens.ts`: all 16 addresses have code on 4663 (table in V2), with name/symbol/decimals matching the file.
- `feeds.ts`: all 14 proxies have code and `description()` matches the `description` field exactly (table in V4).
- `uniswap.ts` (+ `chains.ts` Multicall3 / L2 gateway router):

| Contract | Address | `cast codesize` (bytes) |
|---|---|---|
| PoolManager | 0x8366a39CC670B4001A1121B8F6A443A643e40951 | 24009 |
| PositionManager | 0x58daec3116aae6D93017bAAea7749052E8a04fA7 | 23877 |
| V4Quoter | 0x8Dc178eFB8111BB0973Dd9d722ebeFF267c98F94 | 6118 |
| StateView | 0xf3334192d15450cdd385c8b70e03f9a6bd9e673b | 3531 |
| UniversalRouter_modified | 0x8876789976dEcBfCbBbe364623C63652db8C0904 | 24546 |
| UniversalRouter_2.1.2 | 0x204FAca1764B154221e35c0d20aBb3c525710498 | 24380 |
| Permit2 | 0x000000000022D473030F116dDEE9F6B43aC78BA3 | 9152 |
| PositionDescriptor | 0x9639443158e8c5efa35bd45287bf2effd3d8dc06 | 752 |
| Multicall3 | 0xcA11bde05977b3631167028862bE2a173976CA11 | 3808 |
| L2GatewayRouter | 0x1E324B9316138CA9a73F960213621AD1aaf01B89 | 2202 |

All match §2.5 / §2.1 sizes. **PASS.**

## Company wallet `0x54d6a3c2ced47946cd7659c9adc28e6239370d16`

```text
$ cast code 0x54d6a3c2ced47946cd7659c9adc28e6239370d16 --rpc-url https://rpc.mainnet.chain.robinhood.com
0x
$ cast balance 0x54d6a3c2ced47946cd7659c9adc28e6239370d16 --ether --rpc-url https://rpc.mainnet.chain.robinhood.com
0.001934356263117482
$ cast nonce 0x54d6a3c2ced47946cd7659c9adc28e6239370d16 --rpc-url https://rpc.mainnet.chain.robinhood.com
50
$ cast call 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168 "balanceOf(address)(uint256)" 0x54d6…0d16 --rpc-url …
0
```

The wallet is an **EOA** (no bytecode, nonce 50) holding 0.001934 ETH and 0 USDG at 2026-12-19 10:19 UTC. Because it is
an EOA, it is **not** a multisig: it is acceptable as a default pause guardian / fee recipient, but `OwnerTimelock`
proposer/executor should be the 3-of-5 Safe from V10, not this key.

## Live Uniswap v4 PositionManager integration (OrreryLPCredit fork test)

```text
$ FORK_TESTS=1 forge test --match-path test/fork/OrreryLPCredit.fork.t.sol     # forked at mainnet head ~141,850,358
[PASS] test_fork_lockClaimFeesLiquidateUnlock() (gas: 2535919)
[PASS] test_fork_rejectsSpotManipulationInValuation() (gas: 987256)
Suite result: ok. 2 passed; 0 failed; 0 skipped
```

This initializes a fresh pool on the live PoolManager `0x8366…0951`, mints a real LP NFT through the live
PositionManager `0x58da…4fA7` via Permit2 `0x0000…8BA3` (`MINT_POSITION` + `SETTLE_PAIR`), locks it in
OrreryLPCredit, generates real swap fees, claims them (`DECREASE_LIQUIDITY(0)` + `TAKE_PAIR`), partially liquidates
(50 % close factor, 7.5 % bonus) and unlocks — confirming the deployed PositionManager uses the v4-periphery action
codes and parameter encodings Orrery relies on. Note: the public RPC is **not an archive node** (`historical state …
is not available` for old blocks), so fork tests must fork at (or very near) the head block.
