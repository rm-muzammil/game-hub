import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function createSeatToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSeatToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function matchesSeatToken(token: string, expectedHash: string): boolean {
  const actualHash = Buffer.from(hashSeatToken(token), "hex");
  const savedHash = Buffer.from(expectedHash, "hex");
  return (
    actualHash.length === savedHash.length &&
    timingSafeEqual(actualHash, savedHash)
  );
}

export function createRoomCode(): string {
  return Array.from(
    { length: 5 },
    () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)],
  ).join("");
}
