import type { GameStateMessage } from "./protocol";

export interface MoveApplier {
  applyMove(state: unknown, playerIndex: number, move: unknown): unknown;
  currentPlayer(state: unknown): number;
  getWinner(state: unknown): number | null;
  validateMove(
    state: unknown,
    playerIndex: number,
    move: unknown,
  ): { readonly ok: true } | { readonly ok: false; readonly reason: string };
}

export class OptimisticRoomStore {
  private authoritative: GameStateMessage | null = null;
  private visible: GameStateMessage | null = null;
  private movePending = false;

  get current(): GameStateMessage | null {
    return this.visible;
  }

  get pending(): boolean {
    return this.movePending;
  }

  applyServer(room: GameStateMessage): boolean {
    if (
      this.authoritative !== null &&
      room.version < this.authoritative.version
    ) {
      return false;
    }

    this.authoritative = room;
    if (!this.movePending) {
      this.visible = room;
    }
    return true;
  }

  beginMove(
    move: unknown,
    seat: number,
    game: MoveApplier,
  ): GameStateMessage | null {
    const room = this.authoritative;
    if (
      this.movePending ||
      room === null ||
      room.status !== "playing" ||
      room.state === null ||
      room.currentPlayer !== seat
    ) {
      return null;
    }
    const validation = game.validateMove(room.state, seat, move);
    if (!validation.ok) {
      return null;
    }

    const state = game.applyMove(room.state, seat, move);
    const winner = game.getWinner(state);
    const optimistic: GameStateMessage = {
      ...room,
      version: room.version + 1,
      state,
      currentPlayer: winner === null ? game.currentPlayer(state) : null,
      status: winner === null ? "playing" : "finished",
      winner,
    };
    this.movePending = true;
    this.visible = optimistic;
    return optimistic;
  }

  reconcileOwnMove(room: GameStateMessage): boolean {
    this.movePending = false;
    // Compare writes to the authoritative watermark, not the optimistic view version.
    // Polls still use applyServer and can never replace a newer visible version.
    if (
      this.authoritative !== null &&
      room.version < this.authoritative.version
    ) {
      this.visible = this.authoritative;
      return false;
    }
    this.authoritative = room;
    this.visible = room;
    return true;
  }

  rollback(latest?: GameStateMessage): void {
    if (
      latest !== undefined &&
      (this.authoritative === null ||
        latest.version >= this.authoritative.version)
    ) {
      this.authoritative = latest;
    }
    this.movePending = false;
    this.visible = this.authoritative;
  }

  reset(room: GameStateMessage | null = null): void {
    this.authoritative = room;
    this.visible = room;
    this.movePending = false;
  }
}
