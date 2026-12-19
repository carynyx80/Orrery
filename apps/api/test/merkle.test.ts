import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { LEAF_ENCODING, buildEpochTree, processProof, solidityLeaf } from "../src/points/merkle.js";

const claims = [
  { account: "0x1111111111111111111111111111111111111111" as const, amount: 1_000n * 10n ** 18n },
  { account: "0x2222222222222222222222222222222222222222" as const, amount: 1n },
  { account: "0x3333333333333333333333333333333333333333" as const, amount: 123_456_789_012_345_678_901n },
  { account: getAddress("0x54d6a3c2ced47946cd7659c9adc28e6239370d16"), amount: 42n }, // checksummed input
  { account: "0x5555555555555555555555555555555555555555" as const, amount: 7n * 10n ** 17n },
];

describe("epoch Merkle tree", () => {
  it("produces proofs that verify against a leaf recomputed exactly like the Solidity distributor", () => {
    const epochId = 2971;
    const tree = buildEpochTree(epochId, claims);
    expect(tree.proofs.size).toBe(claims.length);
    for (const c of claims) {
      const rec = tree.proofs.get(c.account.toLowerCase())!;
      // keccak256(bytes.concat(keccak256(abi.encode(epochId, account, amount))))
      const leaf = solidityLeaf(BigInt(epochId), c.account, c.amount);
      expect(rec.leaf).toBe(leaf);
      expect(processProof(leaf, rec.proof)).toBe(tree.root);
      expect(StandardMerkleTree.verify(tree.root, [...LEAF_ENCODING], [epochId, c.account.toLowerCase(), c.amount], rec.proof)).toBe(true);
    }
  });

  it("rejects tampered amounts, accounts and epochs", () => {
    const tree = buildEpochTree(7, claims);
    const rec = tree.proofs.get(claims[0]!.account)!;
    expect(processProof(solidityLeaf(7n, claims[0]!.account, claims[0]!.amount + 1n), rec.proof)).not.toBe(tree.root);
    expect(processProof(solidityLeaf(8n, claims[0]!.account, claims[0]!.amount), rec.proof)).not.toBe(tree.root);
    expect(processProof(solidityLeaf(7n, claims[1]!.account, claims[0]!.amount), rec.proof)).not.toBe(tree.root);
  });

  it("is deterministic and handles a single-leaf tree", () => {
    expect(buildEpochTree(1, claims).root).toBe(buildEpochTree(1, [...claims]).root);
    const single = buildEpochTree(1, [claims[0]!]);
    const rec = single.proofs.get(claims[0]!.account)!;
    expect(rec.proof).toEqual([]);
    expect(processProof(solidityLeaf(1n, claims[0]!.account, claims[0]!.amount), rec.proof)).toBe(single.root);
  });

  it("refuses duplicate accounts and empty trees", () => {
    expect(() => buildEpochTree(1, [])).toThrow();
    expect(() => buildEpochTree(1, [claims[0]!, { ...claims[0]!, account: claims[0]!.account.toUpperCase().replace("0X", "0x") as `0x${string}` }])).toThrow(/Duplicate/);
  });
});
