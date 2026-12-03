import { getGame, type RegisteredGame } from "@game-hub/engine";
import { Client, CloseCode, Room } from "@colyseus/core";
import { logger } from "../logger.js";
import {
  emptyMessageSchema,
  joinOptionsSchema,
  moveMessageSchema,
  type JoinOptions,
} from "../protocol/messages.js";
import type {
  GameStateMessage,
  GameStatus,
  RoomPlayer,
} from "../protocol/types.js";
import { loadConfig } from "../config.js";
import { roomDirectory } from "./roomDirectory.js";

const MAX_SPECTATORS = 16;

interface GameRoomOptions {
  readonly gameId: string;
  readonly config?: Record<string, unknown>;
  readonly isPublic: boolean;
  readonly maxPlayers?: number;
  readonly turnTimeMs?: number;
}

interface Member extends Omit<RoomPlayer, "seat" | "connected" | "host"> {
  seat: number | null;
  connected: boolean;
  host: boolean;
  reconnectPending: boolean;
}

function isGameRoomOptions(value: unknown): value is GameRoomOptions {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const options = value as Record<string, unknown>;
  return (
    typeof options.gameId === "string" &&
    typeof options.isPublic === "boolean" &&
    (options.config === undefined ||
      (options.config !== null &&
        typeof options.config === "object" &&
        !Array.isArray(options.config))) &&
    (options.maxPlayers === undefined ||
      (Number.isSafeInteger(options.maxPlayers) &&
        Number(options.maxPlayers) >= 1 &&
        Number(options.maxPlayers) <= 64)) &&
    (options.turnTimeMs === undefined ||
      (Number.isSafeInteger(options.turnTimeMs) &&
        Number(options.turnTimeMs) >= 100 &&
        Number(options.turnTimeMs) <= 3_600_000))
  );
}

function toPlainJson(value: unknown): unknown {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) {
    throw new Error("Game state must be JSON serializable");
  }
  return JSON.parse(serialized) as unknown;
}

export class GameRoom extends Room {
  private game!: RegisteredGame;
  private gameId = "";
  private gameConfig: Record<string, unknown> | undefined;
  private isPublic = true;
  private maxPlayers = 0;
  private turnTimeMs = loadConfig().defaultTurnTimeMs;
  private roomCode = "";
  private gameState: unknown | null = null;
  private gameStatus: GameStatus = "waiting";
  private version = 0;
  private deadline: number | null = null;
  private turnTimer: ReturnType<typeof setTimeout> | undefined;
  private disposalTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly members: Member[] = [];
  private readonly messagesByClient = new Map<string, number[]>();
  private readonly rateLimitNotices = new Map<string, number>();

  async onCreate(options: unknown): Promise<void> {
    if (!isGameRoomOptions(options)) {
      throw new Error("Invalid game room options");
    }

    const game = getGame(options.gameId);
    if (game === undefined) {
      throw new Error(`Unknown game id "${options.gameId}"`);
    }
    const maxPlayers = options.maxPlayers ?? game.maxPlayers;
    if (maxPlayers < game.minPlayers || maxPlayers > game.maxPlayers) {
      throw new Error(
        `maxPlayers must be between ${game.minPlayers} and ${game.maxPlayers}`,
      );
    }

    this.game = game;
    this.gameId = options.gameId;
    this.gameConfig = options.config;
    this.isPublic = options.isPublic;
    this.maxPlayers = maxPlayers;
    this.turnTimeMs = options.turnTimeMs ?? loadConfig().defaultTurnTimeMs;
    this.roomCode = roomDirectory.createRoomCode();
    if (!this.isPublic) {
      await this.setPrivate();
    }
    this.autoDispose = false;
    this.maxClients = maxPlayers + MAX_SPECTATORS;
    this.setMetadata({ code: this.roomCode, gameId: this.gameId });
    this.registerMessageHandlers();
    this.publishDirectoryEntry();
    this.scheduleDisposal(loadConfig().roomDisposeSeconds);
    logger.info(
      { roomId: this.roomId, roomCode: this.roomCode, gameId: this.gameId },
      "room created",
    );
  }

  onAuth(_client: Client, options: unknown): JoinOptions {
    const result = joinOptionsSchema.safeParse(options);
    if (!result.success) {
      throw new Error("A nickname between 1 and 24 characters is required");
    }
    return result.data;
  }

  onJoin(client: Client, _options: unknown, auth: JoinOptions): void {
    this.clearDisposalTimer();
    const existing = this.members.find(
      (member) => member.sessionId === client.sessionId,
    );
    if (existing !== undefined) {
      existing.connected = true;
      existing.reconnectPending = false;
    } else {
      const occupiedSeats = this.members.filter(
        (member) => member.seat !== null,
      ).length;
      const seat =
        this.gameStatus === "waiting" && occupiedSeats < this.maxPlayers
          ? occupiedSeats
          : null;
      this.members.push({
        sessionId: client.sessionId,
        nickname: auth.nickname,
        seat,
        connected: true,
        host: seat === 0,
        reconnectPending: false,
      });
    }

    this.version += 1;
    const member = this.findMember(client.sessionId);
    logger.info(
      {
        roomId: this.roomId,
        sessionId: client.sessionId,
        nickname: member?.nickname,
        seat: member?.seat,
      },
      "player joined",
    );
    this.publishDirectoryEntry();
    this.broadcastState(client);
    this.sendStateAfterJoin(client);
  }

  async onDrop(client: Client): Promise<void> {
    const member = this.findMember(client.sessionId);
    if (member === undefined) {
      return;
    }

    member.connected = false;
    member.reconnectPending = true;
    this.version += 1;
    this.publishDirectoryEntry();
    this.broadcastState();

    try {
      await this.allowReconnection(client, loadConfig().reconnectSeconds);
    } catch (error) {
      member.reconnectPending = false;
      this.handleExpiredConnection(member, error);
    }
  }

  onReconnect(client: Client): void {
    const member = this.findMember(client.sessionId);
    if (member !== undefined) {
      member.connected = true;
      member.reconnectPending = false;
      this.version += 1;
      this.publishDirectoryEntry();
      this.broadcastState(client);
      this.sendStateAfterJoin(client);
    }
  }

  onLeave(client: Client, code: number): void {
    const member = this.findMember(client.sessionId);
    if (member === undefined) {
      if (this.members.every((player) => !player.connected)) {
        this.scheduleDisposal(loadConfig().roomDisposeSeconds);
      }
      return;
    }

    member.connected = false;
    member.reconnectPending = false;
    this.handleFinalDeparture(member);
    this.version += 1;
    this.publishDirectoryEntry();
    this.broadcastState();
    logger.info(
      {
        roomId: this.roomId,
        sessionId: client.sessionId,
        code,
        consented: code === CloseCode.CONSENTED,
      },
      "player left",
    );
    if (this.members.every((player) => !player.connected)) {
      this.scheduleDisposal(loadConfig().roomDisposeSeconds);
    }
  }

  onDispose(): void {
    this.clearTurnTimer();
    this.clearDisposalTimer();
    roomDirectory.unregister(this.roomCode);
  }

  private registerMessageHandlers(): void {
    this.onMessage("move", (client, payload: unknown) => {
      if (!this.allowMessage(client)) {
        return;
      }
      const parsed = moveMessageSchema.safeParse(payload);
      if (!parsed.success) {
        this.sendError(client, "Malformed move message");
        return;
      }
      this.handleMove(client, parsed.data.move);
    });

    this.onMessage("start", (client, payload: unknown) => {
      if (!this.allowMessage(client)) {
        return;
      }
      if (!emptyMessageSchema.safeParse(payload).success) {
        this.sendError(client, "Malformed start message");
        return;
      }
      this.startGame(client);
    });

    this.onMessage("rematch", (client, payload: unknown) => {
      if (!this.allowMessage(client)) {
        return;
      }
      if (!emptyMessageSchema.safeParse(payload).success) {
        this.sendError(client, "Malformed rematch message");
        return;
      }
      this.rematch(client);
    });

    this.onMessage("leave", (client, payload: unknown) => {
      if (!this.allowMessage(client)) {
        return;
      }
      if (!emptyMessageSchema.safeParse(payload).success) {
        this.sendError(client, "Malformed leave message");
        return;
      }
      const member = this.findMember(client.sessionId);
      if (member === undefined) {
        this.sendError(client, "You are not a room member");
        return;
      }
      this.handleFinalDeparture(member);
      this.publishDirectoryEntry();
      this.broadcastState();
      client.leave(CloseCode.CONSENTED);
    });

    this.onMessage("sync", (client, payload: unknown) => {
      if (!this.allowMessage(client)) {
        return;
      }
      if (!emptyMessageSchema.safeParse(payload).success) {
        this.sendError(client, "Malformed sync message");
        return;
      }
      if (this.findMember(client.sessionId) === undefined) {
        this.sendError(client, "You are not a room member");
        return;
      }
      this.sendState(client);
    });

    this.onMessage("*", (client, type) => {
      if (!this.allowMessage(client)) {
        return;
      }
      this.sendError(client, `Unknown message type "${String(type)}"`);
    });
  }

  private handleMove(client: Client, move: unknown): void {
    if (this.gameStatus !== "playing" || this.gameState === null) {
      this.sendError(client, "The game is not in progress");
      return;
    }
    const member = this.findMember(client.sessionId);
    if (member?.seat === null || member === undefined) {
      this.sendError(client, "Spectators cannot move");
      return;
    }

    let validation;
    try {
      validation = this.game.validateMove(this.gameState, member.seat, move);
    } catch (error) {
      logger.error(
        { err: error, roomId: this.roomId, gameId: this.gameId },
        "engine failed to validate a move",
      );
      this.sendError(client, "The move could not be validated");
      return;
    }
    if (!validation.ok) {
      this.sendError(client, validation.reason);
      return;
    }

    this.clearTurnTimer();
    try {
      this.gameState = toPlainJson(
        this.game.applyMove(this.gameState, member.seat, move),
      );
    } catch (error) {
      logger.error(
        { err: error, roomId: this.roomId, sessionId: client.sessionId },
        "engine failed to apply a validated move",
      );
      this.sendError(client, "The move could not be applied");
      this.scheduleTurn();
      return;
    }
    this.version += 1;
    this.publishDirectoryEntry();
    this.finishTurnOrContinue();
  }

  private startGame(client: Client): void {
    const member = this.findMember(client.sessionId);
    if (member?.seat !== 0) {
      this.sendError(client, "Only the host can start the game");
      return;
    }
    if (this.gameStatus !== "waiting") {
      this.sendError(client, "The game is not waiting to start");
      return;
    }

    const seatedPlayers = this.members.filter((player) => player.seat !== null);
    if (
      seatedPlayers.length < this.game.minPlayers ||
      seatedPlayers.length > this.game.maxPlayers
    ) {
      this.sendError(
        client,
        `Start requires ${this.game.minPlayers}-${this.game.maxPlayers} players`,
      );
      return;
    }

    try {
      this.gameState = toPlainJson(
        this.game.initState(seatedPlayers.length, this.gameConfig),
      );
    } catch (error) {
      logger.error(
        { err: error, roomId: this.roomId, gameId: this.gameId },
        "game initialization failed",
      );
      this.sendError(client, "The game could not be initialized");
      return;
    }

    this.gameStatus = "playing";
    this.version += 1;
    this.publishDirectoryEntry();
    this.scheduleTurn();
    logger.info(
      {
        roomId: this.roomId,
        gameId: this.gameId,
        playerCount: seatedPlayers.length,
      },
      "game started",
    );
  }

  private rematch(client: Client): void {
    const member = this.findMember(client.sessionId);
    if (member?.seat !== 0) {
      this.sendError(client, "Only the host can start a rematch");
      return;
    }
    if (this.gameStatus !== "finished") {
      this.sendError(client, "Rematch is only available after the game ends");
      return;
    }

    this.clearTurnTimer();
    this.clearDisposalTimer();
    this.gameState = null;
    this.gameStatus = "waiting";
    this.version += 1;
    this.compactSeats();
    this.publishDirectoryEntry();
    this.broadcastState();
  }

  private finishTurnOrContinue(): void {
    if (this.gameState === null) {
      return;
    }
    const winner = this.game.getWinner(this.gameState);
    if (winner !== null) {
      this.gameStatus = "finished";
      this.deadline = null;
      this.clearTurnTimer();
      this.publishDirectoryEntry();
      this.broadcastState();
      this.broadcast("gameOver", { winner });
      this.scheduleDisposal(loadConfig().finishedDisposeSeconds);
      logger.info(
        { roomId: this.roomId, gameId: this.gameId, winner },
        "game over",
      );
      return;
    }
    this.scheduleTurn();
  }

  private scheduleTurn(): void {
    this.clearTurnTimer();
    if (this.gameStatus !== "playing" || this.gameState === null) {
      return;
    }
    this.deadline = Date.now() + this.turnTimeMs;
    this.turnTimer = setTimeout(() => this.onTurnTimeout(), this.turnTimeMs);
    this.broadcastState();
  }

  private onTurnTimeout(): void {
    if (this.gameStatus !== "playing" || this.gameState === null) {
      return;
    }
    const currentPlayer = this.game.currentPlayer(this.gameState);
    try {
      this.gameState = toPlainJson(
        this.game.timeoutMove === undefined
          ? this.game.skipTurn(this.gameState, currentPlayer)
          : this.game.timeoutMove(this.gameState, currentPlayer),
      );
    } catch (error) {
      logger.error(
        { err: error, roomId: this.roomId, gameId: this.gameId },
        "turn timeout handler failed",
      );
      this.sendErrorToRoom("Turn timeout could not be processed");
      this.deadline = null;
      return;
    }
    this.version += 1;
    this.publishDirectoryEntry();
    this.finishTurnOrContinue();
  }

  private allowMessage(client: Client): boolean {
    const now = Date.now();
    const recent = (this.messagesByClient.get(client.sessionId) ?? []).filter(
      (timestamp) => now - timestamp < 1000,
    );
    if (recent.length >= loadConfig().maxMessagesPerSecond) {
      this.messagesByClient.set(client.sessionId, recent);
      const lastNotice = this.rateLimitNotices.get(client.sessionId) ?? 0;
      if (now - lastNotice >= 1000) {
        this.rateLimitNotices.set(client.sessionId, now);
        this.sendError(client, "Rate limit exceeded");
      }
      return false;
    }
    recent.push(now);
    this.messagesByClient.set(client.sessionId, recent);
    return true;
  }

  private broadcastState(except?: Client): void {
    if (except === undefined) {
      this.broadcast("state", this.stateMessage());
    } else {
      this.broadcast("state", this.stateMessage(), { except });
    }
  }

  private sendStateAfterJoin(client: Client): void {
    setTimeout(() => {
      if (this.clients.get(client.sessionId) === client) {
        this.sendState(client);
      }
    }, 25);
  }

  private sendState(client: Client): void {
    client.send("state", this.stateMessage());
  }

  private stateMessage(): GameStateMessage {
    const seats = this.members
      .filter((member) => member.seat !== null)
      .sort((left, right) => (left.seat ?? 0) - (right.seat ?? 0));
    const players = [
      ...seats,
      ...this.members.filter((member) => member.seat === null),
    ].map(({ sessionId, nickname, seat, connected, host }) => ({
      sessionId,
      nickname,
      seat,
      connected,
      host,
    }));

    return {
      version: this.version,
      state: this.gameState,
      currentPlayer:
        this.gameStatus === "playing" && this.gameState !== null
          ? this.game.currentPlayer(this.gameState)
          : null,
      players,
      status: this.gameStatus,
      deadline: this.deadline,
    };
  }

  private sendError(client: Client, reason: string): void {
    client.send("error", { reason });
  }

  private sendErrorToRoom(reason: string): void {
    this.broadcast("error", { reason });
  }

  private findMember(sessionId: string): Member | undefined {
    return this.members.find((member) => member.sessionId === sessionId);
  }

  private handleExpiredConnection(member: Member, error: unknown): void {
    logger.info(
      {
        roomId: this.roomId,
        sessionId: member.sessionId,
        error: error instanceof Error ? error.message : String(error),
      },
      "reconnection window expired",
    );
    member.connected = false;
    member.reconnectPending = false;
    this.version += 1;
    if (this.gameStatus === "waiting") {
      this.members.splice(this.members.indexOf(member), 1);
      this.compactSeats();
    }
    this.publishDirectoryEntry();
    this.broadcastState();
    if (this.members.every((player) => !player.connected)) {
      this.scheduleDisposal(loadConfig().roomDisposeSeconds);
    }
  }

  private handleFinalDeparture(member: Member): void {
    member.connected = false;
    member.reconnectPending = false;
    if (member.seat === null || this.gameStatus === "waiting") {
      const index = this.members.indexOf(member);
      if (index >= 0) {
        this.members.splice(index, 1);
      }
    }
    this.messagesByClient.delete(member.sessionId);
    this.rateLimitNotices.delete(member.sessionId);
    if (this.gameStatus === "waiting") {
      this.compactSeats();
    }
  }

  private compactSeats(): void {
    const seatedMembers = this.members
      .filter((member) => member.seat !== null)
      .sort((left, right) => (left.seat ?? 0) - (right.seat ?? 0));
    seatedMembers.forEach((member, seat) => {
      member.seat = seat;
      member.host = seat === 0;
    });
  }

  private publishDirectoryEntry(): void {
    const seatedPlayers = this.members.filter((member) => member.seat !== null);
    const connectedPlayers = this.members.filter(
      (member) => member.connected,
    ).length;
    const entry = {
      id: this.roomId,
      roomCode: this.roomCode,
      gameId: this.gameId,
      hostName: seatedPlayers[0]?.nickname ?? "Waiting for host",
      players: seatedPlayers.length,
      maxPlayers: this.maxPlayers,
      connectedPlayers,
      status: this.gameStatus,
      isPublic: this.isPublic,
    } as const;
    if (roomDirectory.findByCode(this.roomCode) === undefined) {
      roomDirectory.register(entry);
    } else {
      roomDirectory.update(this.roomCode, entry);
    }
  }

  private scheduleDisposal(seconds: number): void {
    this.clearDisposalTimer();
    this.disposalTimer = setTimeout(() => {
      void this.disconnect();
    }, seconds * 1000);
  }

  private clearTurnTimer(): void {
    if (this.turnTimer !== undefined) {
      clearTimeout(this.turnTimer);
      this.turnTimer = undefined;
    }
    this.deadline = null;
  }

  private clearDisposalTimer(): void {
    if (this.disposalTimer !== undefined) {
      clearTimeout(this.disposalTimer);
      this.disposalTimer = undefined;
    }
  }
}
