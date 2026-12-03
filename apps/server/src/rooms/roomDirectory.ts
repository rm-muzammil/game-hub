import { randomInt } from "node:crypto";
import type { LobbySnapshot, PublicRoomListing } from "../protocol/types.js";

const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 5;

export interface DirectoryEntry extends PublicRoomListing {
  readonly roomCode: string;
  readonly connectedPlayers: number;
  readonly isPublic: boolean;
}

export class RoomDirectory {
  private readonly entries = new Map<string, DirectoryEntry>();
  private readonly listeners = new Set<() => void>();

  register(entry: DirectoryEntry): void {
    this.entries.set(entry.roomCode, entry);
    this.notify();
  }

  update(roomCode: string, entry: DirectoryEntry): void {
    if (!this.entries.has(roomCode)) {
      return;
    }
    this.entries.set(roomCode, entry);
    this.notify();
  }

  unregister(roomCode: string): void {
    if (this.entries.delete(roomCode)) {
      this.notify();
    }
  }

  findByCode(code: string): DirectoryEntry | undefined {
    return this.entries.get(code.toUpperCase());
  }

  findById(roomId: string): DirectoryEntry | undefined {
    return [...this.entries.values()].find((entry) => entry.id === roomId);
  }

  createRoomCode(): string {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      let code = "";
      for (let character = 0; character < ROOM_CODE_LENGTH; character += 1) {
        code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      }
      if (!this.entries.has(code)) {
        return code;
      }
    }
    throw new Error("Unable to allocate a unique room code");
  }

  snapshot(lobbyConnections: number): LobbySnapshot {
    const publicEntries = [...this.entries.values()].filter(
      (entry) => entry.isPublic && entry.status !== "finished",
    );
    const rooms: PublicRoomListing[] = publicEntries.map(
      ({ id, gameId, hostName, players, maxPlayers, status }) => ({
        id,
        gameId,
        hostName,
        players,
        maxPlayers,
        status,
      }),
    );
    const connectedGamePlayers = [...this.entries.values()].reduce(
      (total, entry) => total + entry.connectedPlayers,
      0,
    );
    return {
      rooms,
      onlinePlayers: lobbyConnections + connectedGamePlayers,
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const roomDirectory = new RoomDirectory();
