"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  errorMessageSchema,
  gameStateMessageSchema,
  lobbySnapshotSchema,
  roomResponseSchema,
  type GameStateMessage,
  type LobbySnapshot,
  type RoomReference,
} from "../lib/protocol";

const ACTIVE_ROOM_KEY = "game-hub-active-room";
const VISIBLE_POLL_MS = 2_500;
const BACKGROUND_POLL_MS = 8_000;

export type ConnectionStatus =
  "idle" | "connecting" | "connected" | "reconnecting" | "error";

export interface CreateRoomInput {
  readonly nickname: string;
  readonly gameId: string;
  readonly maxPlayers: number;
  readonly isPublic: boolean;
}

interface StoredRoom {
  readonly roomId: string;
  readonly code: string;
  readonly seatToken: string;
  readonly seat: number;
}

function getStoredRoom(): StoredRoom | null {
  try {
    const stored = window.localStorage.getItem(ACTIVE_ROOM_KEY);
    if (stored === null) {
      return null;
    }
    const parsed: unknown = JSON.parse(stored);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      "roomId" in parsed &&
      typeof parsed.roomId === "string" &&
      "code" in parsed &&
      typeof parsed.code === "string" &&
      "seatToken" in parsed &&
      typeof parsed.seatToken === "string" &&
      "seat" in parsed &&
      typeof parsed.seat === "number"
    ) {
      return {
        roomId: parsed.roomId,
        code: parsed.code,
        seatToken: parsed.seatToken,
        seat: parsed.seat,
      };
    }
  } catch (error) {
    console.warn("Could not read the saved seat token.", error);
    removeStoredRoom();
  }
  return null;
}

function removeStoredRoom(): void {
  try {
    window.localStorage.removeItem(ACTIVE_ROOM_KEY);
  } catch (error) {
    console.warn("Could not clear the saved seat token.", error);
  }
}

function storeRoom(
  room: GameStateMessage,
  seatToken: string,
  seat: number,
): void {
  window.localStorage.setItem(
    ACTIVE_ROOM_KEY,
    JSON.stringify({
      roomId: room.id,
      code: room.code,
      seatToken,
      seat,
    } satisfies StoredRoom),
  );
}

function makeReference(room: GameStateMessage): RoomReference {
  return {
    id: room.id,
    roomId: room.id,
    code: room.code,
    gameId: room.gameId,
    maxPlayers: room.maxPlayers,
  };
}

function isRoomCode(value: string): boolean {
  return /^[A-HJKMNP-Z2-9]{5}$/i.test(value);
}

async function responseError(response: Response): Promise<string> {
  try {
    const parsed = errorMessageSchema.safeParse(await response.json());
    if (parsed.success) {
      return parsed.data.error;
    }
  } catch (error) {
    console.warn("Could not parse an API error response.", error);
  }
  return `Request failed (${response.status}).`;
}

export function useGameConnection(mode: "lobby" | "room") {
  const [lobby, setLobby] = useState<LobbySnapshot>({
    rooms: [],
    onlinePlayers: 0,
    recentPlayers: [],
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
  const [pollNow, setPollNow] = useState(0);
  const roomStateRef = useRef<GameStateMessage | null>(null);
  const roomIdentifierRef = useRef<string | null>(null);
  const seatTokenRef = useRef<string | null>(null);
  const runningRequestRef = useRef(false);
  const operationRef = useRef(false);
  const mountedRef = useRef(true);
  const visibleRef = useRef(true);
  const onlineRef = useRef(true);

  const applyRoom = useCallback((room: GameStateMessage) => {
    roomStateRef.current = room;
    setGameState(room);
    setRoomReference(makeReference(room));
    setGameId(room.gameId);
    setWinner(room.winner);
    if (room.status === "finished") {
      setWinner(room.winner);
    }
  }, []);

  const createRoom = useCallback(
    async (input: CreateRoomInput): Promise<RoomReference> => {
      setError(null);
      setConnectionStatus("connecting");
      try {
        const response = await fetch("/api/rooms", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            nickname: input.nickname,
            gameId: input.gameId,
            maxPlayers: input.maxPlayers,
            config: {
              goalMode: input.maxPlayers === 2 ? "opposite-edge" : "center",
            },
            isPublic: input.isPublic,
          }),
        });
        if (!response.ok) {
          throw new Error(await responseError(response));
        }
        const parsed = roomResponseSchema.safeParse(await response.json());
        if (
          !parsed.success ||
          parsed.data.seatToken === undefined ||
          parsed.data.seat === undefined
        ) {
          throw new Error("The room creation response was invalid.");
        }
        seatTokenRef.current = parsed.data.seatToken;
        setSessionId(`seat-${parsed.data.seat}`);
        roomIdentifierRef.current = parsed.data.room.code;
        storeRoom(parsed.data.room, parsed.data.seatToken, parsed.data.seat);
        applyRoom(parsed.data.room);
        setConnectionStatus("connected");
        setPollNow(Date.now());
        return makeReference(parsed.data.room);
      } catch (createError) {
        setConnectionStatus("error");
        const reason =
          createError instanceof Error
            ? createError.message
            : String(createError);
        setError(reason);
        throw createError;
      }
    },
    [applyRoom],
  );

  const quickPlay = useCallback(
    async (
      input: Pick<CreateRoomInput, "nickname" | "gameId" | "maxPlayers">,
    ) => {
      setError(null);
      setConnectionStatus("connecting");
      try {
        const response = await fetch("/api/matchmake", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(input),
        });
        if (!response.ok) {
          throw new Error(await responseError(response));
        }
        const parsed = roomResponseSchema.safeParse(await response.json());
        if (
          !parsed.success ||
          parsed.data.seatToken === undefined ||
          parsed.data.seat === undefined
        ) {
          throw new Error("The matchmaking response was invalid.");
        }
        seatTokenRef.current = parsed.data.seatToken;
        setSessionId(`seat-${parsed.data.seat}`);
        roomIdentifierRef.current = parsed.data.room.code;
        storeRoom(parsed.data.room, parsed.data.seatToken, parsed.data.seat);
        applyRoom(parsed.data.room);
        setConnectionStatus("connected");
        setPollNow(Date.now());
        return makeReference(parsed.data.room);
      } catch (matchmakeError) {
        setConnectionStatus("error");
        const reason =
          matchmakeError instanceof Error
            ? matchmakeError.message
            : String(matchmakeError);
        setError(reason);
        throw matchmakeError;
      }
    },
    [applyRoom],
  );

  const joinRoom = useCallback(
    async (identifier: string, nickname: string): Promise<RoomReference> => {
      const codeOrId = identifier.trim();
      const stored = getStoredRoom();
      const seatToken =
        stored !== null &&
        (stored.code.toUpperCase() === codeOrId.toUpperCase() ||
          stored.roomId === codeOrId)
          ? stored.seatToken
          : null;
      if (seatToken !== null && stored !== null) {
        setSessionId(`seat-${stored.seat}`);
      }
      setConnectionStatus("connecting");
      setError(null);
      setGameState(null);
      setWinner(null);
      setReconnectFailed(false);

      const endpoint = isRoomCode(codeOrId) ? codeOrId.toUpperCase() : codeOrId;
      const headers = new Headers({ "content-type": "application/json" });
      if (seatToken !== null) {
        headers.set("x-seat-token", seatToken);
      }
      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(endpoint)}/join`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({ nickname }),
          },
        );
        if (!response.ok) {
          throw new Error(await responseError(response));
        }
        const parsed = roomResponseSchema.safeParse(await response.json());
        if (!parsed.success) {
          throw new Error("The room join response was invalid.");
        }
        const token = parsed.data.seatToken ?? seatToken;
        const seat = parsed.data.seat ?? stored?.seat;
        if (token === null || token === undefined || seat === undefined) {
          throw new Error("The server did not return a seat token.");
        }
        seatTokenRef.current = token;
        setSessionId(`seat-${seat}`);
        roomIdentifierRef.current = parsed.data.room.code;
        storeRoom(parsed.data.room, token, seat);
        applyRoom(parsed.data.room);
        setConnectionStatus("connected");
        setPollNow(Date.now());
        return makeReference(parsed.data.room);
      } catch (joinError) {
        setConnectionStatus("error");
        const reason =
          joinError instanceof Error ? joinError.message : String(joinError);
        setError(reason);
        throw joinError;
      }
    },
    [applyRoom],
  );

  const leaveRoom = useCallback(async () => {
    const room = roomStateRef.current;
    const token = seatTokenRef.current;
    if (room !== null && token !== null) {
      await fetch(`/api/rooms/${encodeURIComponent(room.code)}/leave`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-seat-token": token,
        },
        body: "{}",
      }).catch((leaveError: unknown) => {
        console.warn("Could not leave room cleanly.", leaveError);
      });
    }
    removeStoredRoom();
    roomStateRef.current = null;
    roomIdentifierRef.current = null;
    seatTokenRef.current = null;
    setGameState(null);
    setRoomReference(null);
    setGameId(null);
    setSessionId(null);
    setWinner(null);
    setConnectionStatus("idle");
  }, []);

  const sendMove = useCallback(
    (move: unknown) => {
      const room = roomStateRef.current;
      const token = seatTokenRef.current;
      if (room === null || token === null || operationRef.current) {
        return;
      }
      operationRef.current = true;
      void fetch(`/api/rooms/${encodeURIComponent(room.code)}/move`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-seat-token": token,
        },
        body: JSON.stringify({ version: room.version, move }),
      })
        .then(async (response) => {
          if (response.status === 409) {
            const body: unknown = await response.json();
            const parsed = errorMessageSchema.safeParse(body);
            if (parsed.success && parsed.data.latest !== undefined) {
              applyRoom(parsed.data.latest);
            }
            if (parsed.success) {
              setError(parsed.data.error);
            }
            return;
          }
          if (!response.ok) {
            setError(await responseError(response));
            return;
          }
          const parsed = gameStateMessageSchema.safeParse(
            await response.json(),
          );
          if (parsed.success) {
            applyRoom(parsed.data);
            setError(null);
          } else {
            setError("The server returned an invalid game state.");
          }
        })
        .catch((moveError: unknown) => {
          setError(
            moveError instanceof Error ? moveError.message : String(moveError),
          );
          setConnectionStatus("reconnecting");
        })
        .finally(() => {
          operationRef.current = false;
          setPollNow(Date.now());
        });
    },
    [applyRoom],
  );

  const startGame = useCallback(() => {
    const room = roomStateRef.current;
    const token = seatTokenRef.current;
    if (room === null || token === null || operationRef.current) {
      return;
    }
    operationRef.current = true;
    void fetch(`/api/rooms/${encodeURIComponent(room.code)}/start`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-seat-token": token,
      },
      body: JSON.stringify({ version: room.version }),
    })
      .then(async (response) => {
        if (response.status === 409) {
          const body: unknown = await response.json();
          const parsed = errorMessageSchema.safeParse(body);
          if (parsed.success && parsed.data.latest !== undefined) {
            applyRoom(parsed.data.latest);
          }
          if (parsed.success) {
            setError(parsed.data.error);
          }
          return;
        }
        if (!response.ok) {
          setError(await responseError(response));
          return;
        }
        const parsed = gameStateMessageSchema.safeParse(await response.json());
        if (parsed.success) {
          applyRoom(parsed.data);
        }
      })
      .catch((requestError: unknown) => {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      })
      .finally(() => {
        operationRef.current = false;
        setPollNow(Date.now());
      });
  }, [applyRoom]);

  const requestRematch = useCallback(() => {
    const room = roomStateRef.current;
    const token = seatTokenRef.current;
    if (room === null || token === null || operationRef.current) {
      return;
    }
    operationRef.current = true;
    void fetch(`/api/rooms/${encodeURIComponent(room.code)}/rematch`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-seat-token": token,
      },
      body: JSON.stringify({ version: room.version }),
    })
      .then(async (response) => {
        if (!response.ok) {
          setError(await responseError(response));
          return;
        }
        const parsed = gameStateMessageSchema.safeParse(await response.json());
        if (parsed.success) {
          applyRoom(parsed.data);
        }
      })
      .catch((requestError: unknown) => {
        setError(
          requestError instanceof Error
            ? requestError.message
            : String(requestError),
        );
      })
      .finally(() => {
        operationRef.current = false;
        setPollNow(Date.now());
      });
  }, [applyRoom]);

  useEffect(() => {
    mountedRef.current = true;
    const onVisibilityChange = () => {
      visibleRef.current = document.visibilityState === "visible";
      if (visibleRef.current) {
        setPollNow(Date.now());
      }
    };
    const onOnline = () => {
      onlineRef.current = true;
      setConnectionStatus((current) =>
        current === "reconnecting" ? "connected" : current,
      );
      setPollNow(Date.now());
    };
    const onOffline = () => {
      onlineRef.current = false;
      setConnectionStatus("reconnecting");
    };
    const onFocus = () => setPollNow(Date.now());
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", onFocus);
    onlineRef.current = navigator.onLine;
    visibleRef.current = document.visibilityState === "visible";

    return () => {
      mountedRef.current = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  useEffect(() => {
    if (mode === "lobby") {
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const poll = async () => {
        if (!active || !onlineRef.current) {
          return;
        }
        try {
          const response = await fetch("/api/lobby", {
            cache: "no-store",
          });
          if (!response.ok) {
            throw new Error(await responseError(response));
          }
          const parsed = lobbySnapshotSchema.safeParse(await response.json());
          if (!parsed.success) {
            throw new Error("The lobby response was invalid.");
          }
          if (active) {
            setLobby(parsed.data);
            setConnectionStatus("connected");
            setError(null);
          }
        } catch (pollError) {
          if (active) {
            setConnectionStatus("reconnecting");
            setError(
              pollError instanceof Error
                ? pollError.message
                : String(pollError),
            );
          }
        } finally {
          if (active) {
            timer = setTimeout(
              () => void poll(),
              visibleRef.current ? VISIBLE_POLL_MS : BACKGROUND_POLL_MS,
            );
          }
        }
      };
      void poll();
      const onResume = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        void poll();
      };
      window.addEventListener("focus", onResume);
      window.addEventListener("online", onResume);
      document.addEventListener("visibilitychange", onResume);
      return () => {
        active = false;
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        window.removeEventListener("focus", onResume);
        window.removeEventListener("online", onResume);
        document.removeEventListener("visibilitychange", onResume);
      };
    }

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let identifier = roomIdentifierRef.current;
    if (identifier === null) {
      const stored = getStoredRoom();
      if (stored !== null) {
        identifier = stored.code;
        roomIdentifierRef.current = stored.code;
        seatTokenRef.current = stored.seatToken;
      }
    }
    if (identifier === null || seatTokenRef.current === null) {
      return () => {
        active = false;
      };
    }

    const poll = async () => {
      if (!active || !onlineRef.current) {
        return;
      }
      if (runningRequestRef.current) {
        timer = setTimeout(() => void poll(), 250);
        return;
      }
      runningRequestRef.current = true;
      const current = roomStateRef.current;
      const since =
        current === null
          ? ""
          : `?since=${current.version}&presence=${current.presenceVersion}`;
      try {
        const response = await fetch(
          `/api/rooms/${encodeURIComponent(identifier as string)}${since}`,
          {
            headers: { "x-seat-token": seatTokenRef.current ?? "" },
            cache: "no-store",
          },
        );
        if (response.status === 401 || response.status === 404) {
          removeStoredRoom();
          seatTokenRef.current = null;
          if (active) {
            setReconnectFailed(true);
            setConnectionStatus("error");
            setError(await responseError(response));
          }
          return;
        }
        if (response.status === 304) {
          if (active) {
            setConnectionStatus("connected");
          }
        } else if (!response.ok) {
          throw new Error(await responseError(response));
        } else {
          const parsed = gameStateMessageSchema.safeParse(
            await response.json(),
          );
          if (!parsed.success) {
            throw new Error("The room response was invalid.");
          }
          if (active) {
            applyRoom(parsed.data);
            setConnectionStatus("connected");
            setError(null);
          }
        }
      } catch (pollError) {
        if (active) {
          setConnectionStatus("reconnecting");
          setError(
            pollError instanceof Error ? pollError.message : String(pollError),
          );
        }
      } finally {
        runningRequestRef.current = false;
        if (active) {
          const finished = roomStateRef.current?.status === "finished";
          timer = setTimeout(
            () => void poll(),
            visibleRef.current && !finished
              ? VISIBLE_POLL_MS
              : BACKGROUND_POLL_MS,
          );
        }
      }
    };
    void poll();
    const onResume = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      setPollNow(Date.now());
      void poll();
    };
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onResume);
    document.addEventListener("visibilitychange", onResume);
    return () => {
      active = false;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      window.removeEventListener("focus", onResume);
      window.removeEventListener("online", onResume);
      document.removeEventListener("visibilitychange", onResume);
    };
  }, [applyRoom, mode, pollNow]);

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
    quickPlay,
    joinRoom,
    leaveRoom,
    sendMove,
    startGame,
    requestRematch,
  };
}
