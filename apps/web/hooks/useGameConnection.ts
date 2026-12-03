"use client";

import { Client, type Room } from "@colyseus/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  errorMessageSchema,
  gameStateMessageSchema,
  lobbySnapshotSchema,
  roomReferenceSchema,
  type GameStateMessage,
  type LobbySnapshot,
  type RoomReference,
} from "../lib/protocol";

const SERVER_URL =
  process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:2567";
const ACTIVE_ROOM_KEY = "game-hub-active-room";
const RECONNECT_WINDOW_MS = 55_000;

export type ConnectionStatus =
  "idle" | "connecting" | "connected" | "reconnecting" | "error";

export interface CreateRoomInput {
  readonly gameId: string;
  readonly maxPlayers: number;
  readonly isPublic: boolean;
}

interface StoredRoom {
  readonly roomId: string;
  readonly token: string;
}

function removeStoredRoom(): void {
  try {
    sessionStorage.removeItem(ACTIVE_ROOM_KEY);
  } catch (error) {
    console.warn("Could not clear the saved room session.", error);
  }
}

function getStoredRoom(): StoredRoom | null {
  try {
    const stored = sessionStorage.getItem(ACTIVE_ROOM_KEY);
    if (stored === null) {
      return null;
    }
    const parsed: unknown = JSON.parse(stored);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      "roomId" in parsed &&
      typeof parsed.roomId === "string" &&
      "token" in parsed &&
      typeof parsed.token === "string"
    ) {
      return { roomId: parsed.roomId, token: parsed.token };
    }
  } catch (error) {
    console.warn("Could not read the saved room session.", error);
    removeStoredRoom();
  }
  return null;
}

function storeRoom(room: Room, roomId: string): void {
  sessionStorage.setItem(
    ACTIVE_ROOM_KEY,
    JSON.stringify({ roomId, token: room.reconnectionToken }),
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function useGameConnection(mode: "lobby" | "room") {
  const clientRef = useRef<Client | null>(null);
  if (clientRef.current === null) {
    clientRef.current = new Client(SERVER_URL);
  }
  const client = clientRef.current;
  const lobbyRoomRef = useRef<Room | null>(null);
  const gameRoomRef = useRef<Room | null>(null);
  const mountedRef = useRef(true);
  const leavingRef = useRef(false);
  const reconnectingRef = useRef(false);
  const recoverRef = useRef<
    ((token: string, reference: RoomReference) => Promise<void>) | null
  >(null);

  const [lobby, setLobby] = useState<LobbySnapshot>({
    rooms: [],
    onlinePlayers: 0,
  });
  const [gameState, setGameState] = useState<GameStateMessage | null>(null);
  const [winner, setWinner] = useState<number | null>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [roomReference, setRoomReference] = useState<RoomReference | null>(
    null,
  );
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [reconnectFailed, setReconnectFailed] = useState(false);

  const registerGameRoom = useCallback(
    (room: Room, reference: RoomReference) => {
      gameRoomRef.current = room;
      leavingRef.current = false;
      setRoomReference(reference);
      setGameId(reference.gameId);
      setSessionId(room.sessionId);
      setConnectionStatus("connected");
      setReconnectFailed(false);
      setError(null);
      storeRoom(room, reference.roomId);

      room.onMessage("state", (payload: unknown) => {
        const parsed = gameStateMessageSchema.safeParse(payload);
        if (!parsed.success) {
          setError("The server sent an invalid game state.");
          return;
        }
        setGameState(parsed.data);
        if (parsed.data.status === "waiting") {
          setWinner(null);
        }
      });
      room.onMessage("error", (payload: unknown) => {
        const parsed = errorMessageSchema.safeParse(payload);
        setError(
          parsed.success ? parsed.data.reason : "The server returned an error.",
        );
      });
      room.onMessage("gameOver", (payload: unknown) => {
        if (
          payload !== null &&
          typeof payload === "object" &&
          "winner" in payload &&
          typeof payload.winner === "number"
        ) {
          setWinner(payload.winner);
        }
      });
      room.onLeave(() => {
        if (leavingRef.current || !mountedRef.current) {
          return;
        }
        const token = room.reconnectionToken;
        setConnectionStatus("reconnecting");
        setError(null);
        void recoverRef.current?.(token, reference);
      });
      room.send("sync", {});
    },
    [],
  );

  const recoverConnection = useCallback(
    async (token: string, reference: RoomReference) => {
      if (reconnectingRef.current) {
        return;
      }
      reconnectingRef.current = true;
      const deadline = Date.now() + RECONNECT_WINDOW_MS;
      try {
        while (
          mountedRef.current &&
          !leavingRef.current &&
          Date.now() < deadline
        ) {
          try {
            const room = await client.reconnect(token);
            if (!mountedRef.current || leavingRef.current) {
              await room.leave();
              return;
            }
            registerGameRoom(room, reference);
            return;
          } catch {
            await wait(800);
          }
        }
        if (mountedRef.current && !leavingRef.current) {
          removeStoredRoom();
          setConnectionStatus("error");
          setReconnectFailed(true);
          setError("Reconnection timed out. Returning to the lobby.");
        }
      } finally {
        reconnectingRef.current = false;
      }
    },
    [client, registerGameRoom],
  );
  recoverRef.current = recoverConnection;

  const createRoom = useCallback(
    async (input: CreateRoomInput): Promise<RoomReference> => {
      setError(null);
      const response = await fetch(new URL("/rooms", SERVER_URL), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          gameId: input.gameId,
          maxPlayers: input.maxPlayers,
          config: {
            goalMode: input.maxPlayers === 2 ? "opposite-edge" : "center",
          },
          isPublic: input.isPublic,
        }),
      });
      const body: unknown = await response.json();
      const parsed = roomReferenceSchema.safeParse(body);
      if (!response.ok || !parsed.success) {
        const reason =
          body !== null &&
          typeof body === "object" &&
          "error" in body &&
          typeof body.error === "string"
            ? body.error
            : "Room could not be created.";
        throw new Error(reason);
      }
      return parsed.data;
    },
    [],
  );

  const joinRoom = useCallback(
    async (
      identifier: string,
      nickname: string,
      gameIdHint?: string,
      maxPlayersHint?: number,
    ): Promise<RoomReference> => {
      setConnectionStatus("connecting");
      setError(null);
      setGameState(null);
      setWinner(null);
      setReconnectFailed(false);

      let reference: RoomReference = {
        roomId: identifier,
        code: /^[A-HJKMNP-Z2-9]{5}$/i.test(identifier)
          ? identifier.toUpperCase()
          : "",
        gameId: gameIdHint ?? "",
        maxPlayers: maxPlayersHint ?? 4,
      };
      if (reference.code.length > 0) {
        try {
          const response = await fetch(
            new URL(
              `/rooms/code/${encodeURIComponent(reference.code)}`,
              SERVER_URL,
            ),
          );
          if (response.ok) {
            const parsed = roomReferenceSchema.safeParse(await response.json());
            if (!parsed.success) {
              throw new Error("The room lookup response was invalid.");
            }
            reference = parsed.data;
          } else if (response.status !== 404) {
            throw new Error(`Room lookup failed (${response.status}).`);
          }
        } catch (lookupError) {
          setConnectionStatus("error");
          const reason =
            lookupError instanceof Error
              ? lookupError.message
              : String(lookupError);
          setError(reason);
          throw lookupError;
        }
      }

      try {
        const stored = getStoredRoom();
        if (stored?.roomId === reference.roomId) {
          const reconnected = await client.reconnect(stored.token);
          registerGameRoom(reconnected, reference);
          return reference;
        }
      } catch {
        removeStoredRoom();
      }

      try {
        const room = await client.joinById(reference.roomId, { nickname });
        registerGameRoom(room, reference);
        return reference;
      } catch (joinError) {
        setConnectionStatus("error");
        const reason =
          joinError instanceof Error ? joinError.message : String(joinError);
        setError(reason);
        throw joinError;
      }
    },
    [client, registerGameRoom],
  );

  const leaveRoom = useCallback(async () => {
    leavingRef.current = true;
    removeStoredRoom();
    const room = gameRoomRef.current;
    gameRoomRef.current = null;
    if (room !== null) {
      room.send("leave", {});
      await room.leave();
    }
    setGameState(null);
    setRoomReference(null);
    setGameId(null);
    setSessionId(null);
    setWinner(null);
    setConnectionStatus("idle");
  }, []);

  const sendMove = useCallback((move: unknown) => {
    gameRoomRef.current?.send("move", { move });
  }, []);

  const startGame = useCallback(() => {
    gameRoomRef.current?.send("start", {});
  }, []);

  const requestRematch = useCallback(() => {
    gameRoomRef.current?.send("rematch", {});
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (mode !== "lobby") {
      return () => {
        mountedRef.current = false;
        leavingRef.current = true;
        const room = gameRoomRef.current;
        gameRoomRef.current = null;
        if (room !== null) {
          void room.leave();
        }
      };
    }

    let active = true;
    void client
      .joinOrCreate("lobby")
      .then((room) => {
        if (!active) {
          void room.leave();
          return;
        }
        lobbyRoomRef.current = room;
        setConnectionStatus("connected");
        room.onMessage("lobby", (payload: unknown) => {
          const parsed = lobbySnapshotSchema.safeParse(payload);
          if (parsed.success) {
            setLobby(parsed.data);
          } else {
            setError("The lobby sent an invalid room list.");
          }
        });
        room.onLeave(() => {
          if (active) {
            setConnectionStatus("error");
            setError("Lobby connection closed. Refresh to reconnect.");
          }
        });
      })
      .catch((joinError: unknown) => {
        if (active) {
          setConnectionStatus("error");
          setError(
            joinError instanceof Error ? joinError.message : String(joinError),
          );
        }
      });

    return () => {
      active = false;
      const room = lobbyRoomRef.current;
      lobbyRoomRef.current = null;
      if (room !== null) {
        void room.leave();
      }
    };
  }, [client, mode]);

  return {
    lobby,
    gameState,
    gameId,
    sessionId,
    roomReference,
    winner,
    error,
    connectionStatus,
    reconnectFailed,
    createRoom,
    joinRoom,
    leaveRoom,
    sendMove,
    startGame,
    requestRematch,
  };
}
