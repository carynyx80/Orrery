/** OrrerySwapRouter — mirrors packages/contracts/src/interfaces/IOrrerySwapRouter.sol. Replace with forge output when available. */
export const orrerySwapRouterAbi = [
  {
    type: "function",
    name: "swapExactInput",
    stateMutability: "nonpayable",
    inputs: [
      { name: "tokenIn", type: "address" },
      { name: "amountIn", type: "uint256" },
      { name: "tokenOut", type: "address" },
      { name: "minAmountOut", type: "uint256" },
      { name: "recipient", type: "address" },
      { name: "deadline", type: "uint256" },
      { name: "referrer", type: "address" },
      { name: "v4Path", type: "bytes" },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
  { type: "function", name: "swapFeeBps", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint16" }] },
  {
    type: "event",
    name: "OrrerySwap",
    inputs: [
      { name: "trader", type: "address", indexed: true },
      { name: "tokenIn", type: "address", indexed: true },
      { name: "tokenOut", type: "address", indexed: true },
      { name: "amountIn", type: "uint256", indexed: false },
      { name: "amountOut", type: "uint256", indexed: false },
      { name: "feeAmount", type: "uint256", indexed: false },
      { name: "referrer", type: "address", indexed: false },
    ],
  },
] as const;

/** ABI parameter layout of `v4Path` (abi.encode(Hop[])). Empty bytes = default single-hop pool for the pair. */
export const v4HopTupleAbi = [
  {
    type: "tuple[]",
    components: [
      { name: "intermediateCurrency", type: "address" },
      { name: "fee", type: "uint24" },
      { name: "tickSpacing", type: "int24" },
      { name: "hooks", type: "address" },
      { name: "hookData", type: "bytes" },
    ],
  },
] as const;
