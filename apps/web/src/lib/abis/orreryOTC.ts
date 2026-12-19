/** OrreryOTC (§6.2). Replace with forge output when available. */
const dealComponents = [
  { name: "dealId", type: "uint256" },
  { name: "maker", type: "address" },
  { name: "allowedTaker", type: "address" },
  { name: "sellToken", type: "address" },
  { name: "totalSellAmount", type: "uint256" },
  { name: "remainingSellAmount", type: "uint256" },
  { name: "minFillAmount", type: "uint256" },
  { name: "buyToken", type: "address" },
  { name: "totalBuyAmount", type: "uint256" },
  { name: "expiry", type: "uint64" },
  { name: "cliffDuration", type: "uint64" },
  { name: "vestingDuration", type: "uint64" },
  { name: "cancelled", type: "bool" },
] as const;

const vestingComponents = [
  { name: "vestingId", type: "uint256" },
  { name: "dealId", type: "uint256" },
  { name: "taker", type: "address" },
  { name: "sellToken", type: "address" },
  { name: "totalAmount", type: "uint256" },
  { name: "claimedAmount", type: "uint256" },
  { name: "startTime", type: "uint64" },
  { name: "cliffEnd", type: "uint64" },
  { name: "endTime", type: "uint64" },
] as const;

export const orreryOtcAbi = [
  {
    type: "function",
    name: "createDeal",
    stateMutability: "nonpayable",
    inputs: [
      { name: "sellToken", type: "address" },
      { name: "totalSellAmount", type: "uint256" },
      { name: "minFillAmount", type: "uint256" },
      { name: "buyToken", type: "address" },
      { name: "totalBuyAmount", type: "uint256" },
      { name: "expiry", type: "uint64" },
      { name: "cliffDuration", type: "uint64" },
      { name: "vestingDuration", type: "uint64" },
      { name: "allowedTaker", type: "address" },
    ],
    outputs: [{ name: "dealId", type: "uint256" }],
  },
  {
    type: "function",
    name: "fillDeal",
    stateMutability: "nonpayable",
    inputs: [
      { name: "dealId", type: "uint256" },
      { name: "fillSellAmount", type: "uint256" },
      { name: "referrer", type: "address" },
    ],
    outputs: [],
  },
  { type: "function", name: "claimVested", stateMutability: "nonpayable", inputs: [{ name: "vestingId", type: "uint256" }], outputs: [] },
  { type: "function", name: "cancelDeal", stateMutability: "nonpayable", inputs: [{ name: "dealId", type: "uint256" }], outputs: [] },
  { type: "function", name: "getDeal", stateMutability: "view", inputs: [{ name: "dealId", type: "uint256" }], outputs: [{ name: "", type: "tuple", components: dealComponents }] },
  { type: "function", name: "getVesting", stateMutability: "view", inputs: [{ name: "vestingId", type: "uint256" }], outputs: [{ name: "", type: "tuple", components: vestingComponents }] },
  { type: "function", name: "claimable", stateMutability: "view", inputs: [{ name: "vestingId", type: "uint256" }], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "dealCount", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "vestingIdsOf", stateMutability: "view", inputs: [{ name: "taker", type: "address" }], outputs: [{ name: "", type: "uint256[]" }] },
  { type: "function", name: "otcFeeBps", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint16" }] },
] as const;
