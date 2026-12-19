/**
 * Browser-generated, non-withdrawal Hyperliquid agent key.
 * - Private key: 32 bytes from crypto.getRandomValues (validated by viem as a secp256k1 scalar).
 * - Encrypted at rest with AES-GCM-256. The wrapping key is either a non-extractable WebCrypto key persisted
 *   in IndexedDB, or (optional passphrase lock) derived with PBKDF2-SHA256 (310k iterations) and never stored.
 * - Decrypted key lives only in memory for the session.
 */
import { bytesToHex, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

const DB = "orrery-hl";
const STORE = "agents";
const PBKDF2_ITERATIONS = 310_000;

export interface StoredAgent {
  user: string;
  agentAddress: Hex;
  iv: Uint8Array;
  ciphertext: ArrayBuffer;
  salt?: Uint8Array;
  wrapKey?: CryptoKey;
  passphrase: boolean;
  createdAt: number;
  agentApproved: boolean;
  builderApproved: boolean;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB is unavailable in this browser."));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "user" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
    t.oncomplete = () => db.close();
  });
}

export async function loadAgent(user: string): Promise<StoredAgent | undefined> {
  return tx<StoredAgent | undefined>("readonly", (s) => s.get(user.toLowerCase()) as IDBRequest<StoredAgent | undefined>);
}

export async function saveAgent(rec: StoredAgent): Promise<void> {
  await tx("readwrite", (s) => s.put({ ...rec, user: rec.user.toLowerCase() }));
}

export async function forgetAgent(user: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(user.toLowerCase()));
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function generatePrivateKey(): Hex {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const pk = bytesToHex(bytes);
    try {
      privateKeyToAccount(pk);
      return pk;
    } catch {
      // Astronomically unlikely out-of-range scalar: draw again.
    }
  }
}

/** Generates and encrypts a new agent key for `user`. Returns the stored record and the in-memory account. */
export async function createAgent(user: string, passphrase?: string): Promise<{ record: StoredAgent; account: PrivateKeyAccount }> {
  const pk = generatePrivateKey();
  const account = privateKeyToAccount(pk);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  let key: CryptoKey;
  let salt: Uint8Array | undefined;
  let wrapKey: CryptoKey | undefined;
  if (passphrase) {
    salt = crypto.getRandomValues(new Uint8Array(16));
    key = await deriveKey(passphrase, salt);
  } else {
    key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    wrapKey = key;
  }
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, new TextEncoder().encode(pk));
  const record: StoredAgent = {
    user: user.toLowerCase(),
    agentAddress: account.address,
    iv,
    ciphertext,
    salt,
    wrapKey,
    passphrase: !!passphrase,
    createdAt: Date.now(),
    agentApproved: false,
    builderApproved: false,
  };
  await saveAgent(record);
  return { record, account };
}

export async function unlockAgent(record: StoredAgent, passphrase?: string): Promise<PrivateKeyAccount> {
  let key: CryptoKey;
  if (record.passphrase) {
    if (!passphrase || !record.salt) throw new Error("Passphrase required to unlock the trading key.");
    key = await deriveKey(passphrase, record.salt);
  } else {
    if (!record.wrapKey) throw new Error("Stored trading key is missing its wrapping key.");
    key = record.wrapKey;
  }
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: record.iv as BufferSource }, key, record.ciphertext);
  } catch {
    throw new Error(record.passphrase ? "Wrong passphrase." : "Could not decrypt the stored trading key.");
  }
  const account = privateKeyToAccount(new TextDecoder().decode(plain) as Hex);
  if (account.address.toLowerCase() !== record.agentAddress.toLowerCase()) throw new Error("Decrypted key does not match the stored agent address.");
  return account;
}
