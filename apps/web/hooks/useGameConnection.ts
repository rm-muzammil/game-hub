"use client";

import { getGame } from "@game-hub/engine";
import Pusher from "pusher-js";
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
import { OptimisticRoomStore } from "../lib/optimistic-room-store";

const ACTIVE_ROOM_KEY = "game-hub-active-room";
const LOBBY_POLL_MS = 4_000;
const WAITING_POLL_MS = 2_000;
const MY_TURN_POLL_MS = 3_000;
const OTHER_TURN_POLL_MS = 1_000;
const BACKGROUND_POLL_MS = 8_000;
const PUSH_FALLBACK_POLL_MS = 5_000;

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
  const [movePending, setMovePending] = useState(false);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<unknown>(null);
  const [reconnectFailed, setReconnectFailed] = useState(false);
  const [pollNow, setPollNow] = useState(0);
  const roomStateRef = useRef<GameStateMessage | null>(null);
  const roomStoreRef = useRef(new OptimisticRoomStore());
  const roomIdentifierRef = useRef<string | null>(null);
  const seatTokenRef = useRef<string | null>(null);
  const runningRequestRef = useRef(false);
  const operationRef = useRef(false);
  const mountedRef = useRef(true);
  const visibleRef = useRef(true);
  const onlineRef = useRef(true);
  const roomPollRef = useRef<() => void>(() => undefined);
  const rerunPollRef = useRef(false);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushConnectedRef = useRef(false);

  useEffect(() => {
    if (moveNotice === null) {
      return;
    }
    const timer = setTimeout(() => setMoveNotice(null), 2_500);
    return () => clearTimeout(timer);
  }, [moveNotice]);

  const publishVisibleRoom = useCallback((room: GameStateMessage | null) => {
    roomStateRef.current = room;
    setGameState(room);
    if (room !== null) {
      setRoomReference(makeReference(room));
      setGameId(room.gameId);
      setWinner(room.winner);
    }
    setMovePending(roomStoreRef.current.pending);
  }, []);

  const applyRoom = useCallback(
    (room: GameStateMessage): boolean => {
      const applied = roomStoreRef.current.applyServer(room);
      if (applied) {
        publishVisibleRoom(roomStoreRef.current.current);
      }
      return applied;
    },
    [publishVisibleRoom],
  );

  const replaceRoom = useCallback(
    (room: GameStateMessage) => {
      roomStoreRef.current.reset(room);
      publishVisibleRoom(room);
    },
    [publishVisibleRoom],
  );

  const triggerImmediateRoomPoll = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    roomPollRef.current();
  }, []);

  const roomCode = roomReference?.code ?? null;

  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_PUSHER_KEY;
    const cluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER;
    if (mode !== "room" || roomCode === null || !key || !cluster) {
      pushConnectedRef.current = false;
      return;
    }

    let active = true;
    const pusher = new Pusher(key, { cluster, forceTLS: true });
    const channelName = `room-${roomCode}`;
    const channel = pusher.subscribe(channelName);
    const onSubscribed = () => {
      if (active) {
        pushConnectedRef.current = true;
      }
    };
    const onSubscriptionError = () => {
      if (active) {
        pushConnectedRef.current = false;
      }
    };
    const onRoomUpdated = (payload: unknown) => {
      if (
        payload !== null &&
        typeof payload === "object" &&
        "version" in payload &&
        typeof payload.version === "number" &&
        payload.version > (roomStoreRef.current.current?.version ?? -1)
      ) {
        triggerImmediateRoomPoll();
      }
    };
    channel.bind("pusher:subscription_succeeded", onSubscribed);
    channel.bind("pusher:subscription_error", onSubscriptionError);
    channel.bind("room-updated", onRoomUpdated);

    return () => {
      active = false;
      pushConnectedRef.current = false;
      channel.unbind("pusher:subscription_succeeded", onSubscribed);
      channel.unbind("pusher:subscription_error", onSubscriptionError);
      channel.unbind("room-updated", onRoomUpdated);
      pusher.unsubscribe(channelName);
      pusher.disconnect();
    };
  }, [mode, roomCode, triggerImmediateRoomPoll]);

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
        replaceRoom(parsed.data.room);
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
    [replaceRoom],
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
        replaceRoom(parsed.data.room);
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
    [replaceRoom],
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
      setMovePending(false);
      setMoveNotice(null);
      setPendingMove(null);
      roomStoreRef.current.reset();
      roomStateRef.current = null;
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
        replaceRoom(parsed.data.room);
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
    [replaceRoom],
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
    roomStoreRef.current.reset();
    roomIdentifierRef.current = null;
    seatTokenRef.current = null;
    setGameState(null);
    setRoomReference(null);
    setGameId(null);
    setSessionId(null);
    setWinner(null);
    setMovePending(false);
    setMoveNotice(null);
    setPendingMove(null);
    setConnectionStatus("idle");
  }, []);

  const sendMove = useCallback(
    (move: unknown) => {
      const room = roomStateRef.current;
      const token = seatTokenRef.current;
      const seat = Number(sessionId?.replace("seat-", ""));
      const game = room === null ? undefined : getGame(room.gameId);
      if (
        room === null ||
        token === null ||
        operationRef.current ||
        !Number.isInteger(seat) ||
        game === undefined
      ) {
        return;
      }
      const optimistic = roomStoreRef.current.beginMove(move, seat, game);
      if (optimistic === null) {
        return;
      }
      operationRef.current = true;
      publishVisibleRoom(optimistic);
      setPendingMove(move);
      setMoveNotice(null);
      setError(null);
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
            roomStoreRef.current.rollback(
              parsed.success ? parsed.data.latest : undefined,
            );
            publishVisibleRoom(roomStoreRef.current.current);
            setPendingMove(null);
            setMoveNotice("Out of sync, refreshed");
            return;
          }
          if (!response.ok) {
            const reason = await responseError(response);
            roomStoreRef.current.rollback();
            publishVisibleRoom(roomStoreRef.current.current);
            setPendingMove(null);
            setMoveNotice(`Move rejected: ${reason}`);
            return;
          }
          const parsed = gameStateMessageSchema.safeParse(
            await response.json(),
          );
          if (parsed.success) {
            roomStoreRef.current.reconcileOwnMove(parsed.data);
            publishVisibleRoom(roomStoreRef.current.current);
            setPendingMove(null);
            setError(null);
          } else {
            roomStoreRef.current.rollback();
            publishVisibleRoom(roomStoreRef.current.current);
            setPendingMove(null);
            setMoveNotice("Move rejected: the server response was invalid.");
          }
        })
        .catch((moveError: unknown) => {
          roomStoreRef.current.rollback();
          publishVisibleRoom(roomStoreRef.current.current);
          setPendingMove(null);
          const reason =
            moveError instanceof Error ? moveError.message : String(moveError);
          setMoveNotice(`Move rejected: ${reason}`);
          setConnectionStatus("reconnecting");
        })
        .finally(() => {
          operationRef.current = false;
          triggerImmediateRoomPoll();
        });
    },
    [publishVisibleRoom, sessionId, triggerImmediateRoomPoll],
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
    };
    const onOnline = () => {
      onlineRef.current = true;
      setConnectionStatus((current) =>
        current === "reconnecting" ? "connected" : current,
      );
    };
    const onOffline = () => {
      onlineRef.current = false;
      setConnectionStatus("reconnecting");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    onlineRef.current = navigator.onLine;
    visibleRef.current = document.visibilityState === "visible";

    return () => {
      mountedRef.current = false;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (mode === "lobby") {
      let active = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let running = false;
      let rerun = false;
      const poll = async () => {
        if (!active || !onlineRef.current) {
          return;
        }
        if (running) {
          rerun = true;
          return;
        }
        running = true;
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
          running = false;
          if (active) {
            if (rerun) {
              rerun = false;
              queueMicrotask(() => void poll());
            } else {
              timer = setTimeout(
                () => void poll(),
                visibleRef.current ? LOBBY_POLL_MS : BACKGROUND_POLL_MS,
              );
            }
          }
        }
      };
      void poll();
      const onResume = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        rerun = true;
        if (!running) {
          rerun = false;
        }
        void poll();
      };
      const onVisibilityChange = () => {
        if (document.visibilityState === "visible") {
          onResume();
        } else {
          if (timer !== undefined) {
            clearTimeout(timer);
          }
          if (!running) {
            timer = setTimeout(() => void poll(), BACKGROUND_POLL_MS);
          }
        }
      };
      window.addEventListener("focus", onResume);
      window.addEventListener("online", onResume);
      document.addEventListener("visibilitychange", onVisibilityChange);
      return () => {
        active = false;
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        window.removeEventListener("focus", onResume);
        window.removeEventListener("online", onResume);
        document.removeEventListener("visibilitychange", onVisibilityChange);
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
        rerunPollRef.current = true;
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
            if (!movePending) {
              setError(null);
            }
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
        if (rerunPollRef.current) {
          rerunPollRef.current = false;
          queueMicrotask(() => roomPollRef.current());
        } else if (active) {
          const latest = roomStoreRef.current.current;
          const mySeat = Number(sessionId?.replace("seat-", ""));
          const delay =
            !visibleRef.current || latest?.status === "finished"
              ? BACKGROUND_POLL_MS
              : pushConnectedRef.current
                ? PUSH_FALLBACK_POLL_MS
                : latest?.status === "waiting"
                  ? WAITING_POLL_MS
                  : latest?.currentPlayer === mySeat
                    ? MY_TURN_POLL_MS
                    : OTHER_TURN_POLL_MS;
          timer = setTimeout(() => void poll(), delay);
          pollTimerRef.current = timer;
        }
      }
    };
    roomPollRef.current = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (runningRequestRef.current) {
        rerunPollRef.current = true;
        return;
      }
      void poll();
    };
    void poll();
    const onResume = () => {
      roomPollRef.current();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        onResume();
      } else {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        if (!runningRequestRef.current) {
          timer = setTimeout(() => void poll(), BACKGROUND_POLL_MS);
          pollTimerRef.current = timer;
        }
      }
    };
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onResume);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      active = false;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      roomPollRef.current = () => undefined;
      window.removeEventListener("focus", onResume);
      window.removeEventListener("online", onResume);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [applyRoom, mode, movePending, pollNow, sessionId]);

  return {
    lobby,
    gameState,
    gameId,
    sessionId,
    roomReference,
    winner,
    error,
    movePending,
    moveNotice,
    pendingMove,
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
