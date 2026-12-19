/**
 * ABI parameter layout of an Orrery `v4Path` argument: `abi.encode(IOrrerySwapRouter.Hop[])`
 * (packages/contracts/src/interfaces/IOrrerySwapRouter.sol). Empty bytes = the governance default
 * single-hop pool for the pair. This is an encoding helper, not a contract ABI, so it is not part of
 * the generated `@orrery/shared` ABIs.
 */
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
