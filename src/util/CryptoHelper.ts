const HEX_RADIX = 16;
const ROOM_ID_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEY_BITS = 256;

/**
 * Converts raw bytes to a lowercase hexadecimal string.
 *
 * @param bytes byte buffer to encode
 * @returns lowercase hexadecimal representation
 */
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byteValue) =>
    byteValue.toString(HEX_RADIX).padStart(2, "0"),
  ).join("");
}

/**
 * Computes a SHA-256 digest using the standard Web Crypto API.
 *
 * @param input utf-8 text or raw byte array to hash
 * @returns lowercase hexadecimal SHA-256 digest
 */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const rawBytes =
    typeof input === "string" ? new TextEncoder().encode(input) : input;
  const copy = new Uint8Array(rawBytes.byteLength);
  copy.set(rawBytes);
  const digestBuffer = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return bytesToHex(new Uint8Array(digestBuffer));
}

/**
 * Computes the room password hash stored by the host and verified on join using PBKDF2-SHA256.
 *
 * @param roomId unique room identifier
 * @param password plaintext room password
 * @returns lowercase hexadecimal PBKDF2-SHA256 digest bound to roomId
 */
export async function hashRoomPassword(
  roomId: string,
  password: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: encoder.encode(`grade-deck:${roomId}`),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    keyMaterial,
    PBKDF2_KEY_BITS,
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

/**
 * Computes a challenge proof proving knowledge of the room password hash without sending plaintext.
 *
 * @param passwordHash stored SHA-256 password hash
 * @param challenge random server or host challenge nonce
 * @returns lowercase hexadecimal SHA-256 challenge response
 */
export async function computeChallengeProof(
  passwordHash: string,
  challenge: string,
): Promise<string> {
  return sha256Hex(`${passwordHash}:${challenge}`);
}

/**
 * Compares two strings in constant time to prevent timing side channels.
 *
 * @param left first string value
 * @param right second string value
 * @returns true when both strings have identical length and characters
 */
export function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

/**
 * Generates a cryptographically random URL-safe room identifier.
 *
 * @param length number of characters in the generated room identifier
 * @returns random lowercase alphanumeric identifier
 */
export function generateRoomId(length = 10): string {
  const randomBytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(randomBytes);
  let output = "";
  for (let index = 0; index < length; index += 1) {
    const byteValue = randomBytes[index] ?? 0;
    const charIndex = byteValue % ROOM_ID_ALPHABET.length;
    output += ROOM_ID_ALPHABET.charAt(charIndex);
  }
  return output;
}

/**
 * Generates a random hexadecimal nonce for authentication challenges.
 *
 * @param byteCount number of random bytes to generate
 * @returns lowercase hexadecimal nonce string
 */
export function generateNonce(byteCount = 16): string {
  const randomBytes = new Uint8Array(byteCount);
  globalThis.crypto.getRandomValues(randomBytes);
  return bytesToHex(randomBytes);
}
