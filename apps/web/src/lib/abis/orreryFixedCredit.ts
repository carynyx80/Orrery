/** OrreryFixedCredit (§5.6). Replace with forge output when available. */
const offerTuple = [
  { name: "principalUsdg", type: "uint256" },
  { name: "aprBps", type: "uint16" },
  { name: "durationSeconds", type: "uint32" },
  { name: "collateralToken", type: "address" },
  { name: "collateralAmountRaw", type: "uint256" },
  { name: "expiry", type: "uint64" },
] as const;

export const orreryFixedCreditAbi = [
  { type: "function", name: "createLenderOffer", stateMutability: "nonpayable", inputs: [{ name: "offer", type: "tuple", components: offerTuple }], outputs: [{ name: "offerId", type: "uint256" }] },
  { type: "function", name: "createBorrowerRequest", stateMutability: "nonpayable", inputs: [{ name: "req", type: "tuple", components: offerTuple }], outputs: [{ name: "offerId", type: "uint256" }] },
  { type: "function", name: "acceptOffer", stateMutability: "nonpayable", inputs: [{ name: "offerId", type: "uint256" }], outputs: [{ name: "loanId", type: "uint256" }] },
  { type: "function", name: "repayFixedLoan", stateMutability: "nonpayable", inputs: [{ name: "loanId", type: "uint256" }], outputs: [] },
  { type: "function", name: "claimDefaultCollateral", stateMutability: "nonpayable", inputs: [{ name: "loanId", type: "uint256" }], outputs: [] },
  { type: "function", name: "offerCount", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "loanCount", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  {
    type: "function",
    name: "getOffer",
    stateMutability: "view",
    inputs: [{ name: "offerId", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "offerId", type: "uint256" },
          { name: "creator", type: "address" },
          { name: "isLenderOffer", type: "bool" },
          ...offerTuple,
          { name: "active", type: "bool" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getLoan",
    stateMutability: "view",
    inputs: [{ name: "loanId", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "loanId", type: "uint256" },
          { name: "lender", type: "address" },
          { name: "borrower", type: "address" },
          { name: "principalUsdg", type: "uint256" },
          { name: "aprBps", type: "uint16" },
          { name: "durationSeconds", type: "uint32" },
          { name: "collateralToken", type: "address" },
          { name: "collateralAmountRaw", type: "uint256" },
          { name: "maturity", type: "uint64" },
          { name: "repaid", type: "bool" },
          { name: "defaulted", type: "bool" },
        ],
      },
    ],
  },
] as const;
