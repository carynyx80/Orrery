import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { concat, encodeAbiParameters, keccak256, type Hex } from "viem";

/** Leaf encoding consumed by OrreryRewardsDistributor.claim(epochId, amount, proof). */
export const LEAF_ENCODING = ["uint256", "address", "uint256"] as const;

export interface EpochClaim {
  account: `0x${string}`;
  amount: bigint;
}

export interface MerkleProofRecord {
  epochId: number;
  account: `0x${string}`;
  amount: string;
  leaf: Hex;
  proof: Hex[];
  root: Hex;
}

export interface EpochTree {
  root: Hex;
  proofs: Map<string, MerkleProofRecord>;
}

/** Builds the OpenZeppelin StandardMerkleTree for an epoch; accounts are lowercased and must be unique. */
export function buildEpochTree(epochId: number, claims: EpochClaim[]): EpochTree {
  if (claims.length === 0) throw new Error("Cannot build a Merkle tree without claims");
  const values = claims.map((c) => [BigInt(epochId).toString(), c.account.toLowerCase(), c.amount.toString()]);
  const seen = new Set<string>();
  for (const v of values) {
    if (seen.has(v[1]!)) throw new Error(`Duplicate account ${v[1]} in epoch ${epochId}`);
    seen.add(v[1]!);
  }
  const tree = StandardMerkleTree.of(values, [...LEAF_ENCODING]);
  const root = tree.root as Hex;
  const proofs = new Map<string, MerkleProofRecord>();
  for (const [i, v] of tree.entries()) {
    proofs.set(v[1]!, {
      epochId,
      account: v[1] as `0x${string}`,
      amount: v[2]!,
      leaf: tree.leafHash(v) as Hex,
      proof: tree.getProof(i) as Hex[],
      root,
    });
  }
  return { root, proofs };
}

/** keccak256(bytes.concat(keccak256(abi.encode(epochId, account, amount)))) — exactly as the distributor computes it. */
export function solidityLeaf(epochId: bigint, account: `0x${string}`, amount: bigint): Hex {
  const inner = keccak256(encodeAbiParameters([{ type: "uint256" }, { type: "address" }, { type: "uint256" }], [epochId, account, amount]));
  return keccak256(concat([inner]));
}

/** OpenZeppelin MerkleProof.processProof with commutative (sorted-pair) keccak256 hashing. */
export function processProof(leaf: Hex, proof: Hex[]): Hex {
  let computed = leaf;
  for (const sibling of proof) {
    const [a, b] = BigInt(computed) < BigInt(sibling) ? [computed, sibling] : [sibling, computed];
    computed = keccak256(concat([a, b]));
  }
  return computed;
}
