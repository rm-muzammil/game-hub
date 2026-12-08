"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { GameRoomShell } from "../../../components/GameRoomShell";
import { useGameConnection } from "../../../hooks/useGameConnection";

const NICKNAME_KEY = "game-hub-nickname";

interface RouteHints {
  readonly gameId: string | undefined;
  readonly maxPlayers: number | undefined;
}

export default function RoomPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const identifier = decodeURIComponent(params.code);
  const connection = useGameConnection("room");
  const [nickname, setNickname] = useState<string | null>(null);
  const [nicknameInput, setNicknameInput] = useState("");
  const [routeHints, setRouteHints] = useState<RouteHints>({
    gameId: undefined,
    maxPlayers: undefined,
  });
  const [joining, setJoining] = useState(false);
  const joinStarted = useRef(false);

  useEffect(() => {
    const storedNickname = window.localStorage.getItem(NICKNAME_KEY) ?? "";
    setNickname(storedNickname);
    setNicknameInput(storedNickname);
    const query = new URLSearchParams(window.location.search);
    const maxPlayers = Number(query.get("maxPlayers"));
    setRouteHints({
      gameId: query.get("gameId") ?? undefined,
      maxPlayers:
        Number.isInteger(maxPlayers) && maxPlayers >= 2 && maxPlayers <= 4
          ? maxPlayers
          : undefined,
    });
  }, []);

  const join = useCallback(
    async (name: string) => {
      if (joinStarted.current) {
        return;
      }
      joinStarted.current = true;
      setJoining(true);
      window.localStorage.setItem(NICKNAME_KEY, name.trim());
      setNickname(name.trim());
      try {
        await connection.joinRoom(identifier, name.trim());
      } catch {
        joinStarted.current = false;
      } finally {
        setJoining(false);
      }
    },
    [connection.joinRoom, identifier, routeHints.gameId, routeHints.maxPlayers],
  );

  useEffect(() => {
    if (nickname !== null && nickname.trim().length > 0) {
      void join(nickname);
    }
  }, [join, nickname]);

  useEffect(() => {
    if (connection.reconnectFailed) {
      window.sessionStorage.setItem(
        "game-hub-lobby-message",
        "Your connection expired. Join a room again from the lobby.",
      );
      router.replace("/?message=connection-lost");
    }
  }, [connection.reconnectFailed, router]);

  const backToLobby = useCallback(async () => {
    await connection.leaveRoom();
    router.push("/");
  }, [connection.leaveRoom, router]);

  if (nickname === null) {
    return (
      <main className="mx-auto grid min-h-screen max-w-lg place-items-center px-4">
        <p className="text-sm text-slate-300" role="status">
          Preparing your room…
        </p>
      </main>
    );
  }

  if (connection.gameState === null) {
    const wantsNickname = nickname.trim().length === 0;
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-8">
        <div className="rounded-2xl border border-white/10 bg-slate-900 p-5 sm:p-7">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-200">
            Game Hub · Room {identifier}
          </p>
          <h1 className="mt-2 text-2xl font-black text-white">
            {wantsNickname ? "Join your friends" : "Connecting to room…"}
          </h1>
          {wantsNickname ? (
            <form
              className="mt-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  nicknameInput.trim().length > 0 &&
                  nicknameInput.trim().length <= 24
                ) {
                  void join(nicknameInput);
                }
              }}
            >
              <label
                className="block text-sm font-semibold text-slate-200"
                htmlFor="invite-nickname"
              >
                Choose a guest nickname
              </label>
              <input
                id="invite-nickname"
                autoComplete="nickname"
                maxLength={24}
                required
                className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-white outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-300/20"
                value={nicknameInput}
                onChange={(event) => setNicknameInput(event.target.value)}
              />
              <button
                type="submit"
                className="mt-4 min-h-12 w-full rounded-xl bg-cyan-300 px-5 font-black text-slate-950 hover:bg-cyan-200 disabled:opacity-40"
                disabled={
                  joining ||
                  nicknameInput.trim().length === 0 ||
                  nicknameInput.trim().length > 24
                }
              >
                {joining ? "Joining…" : "Join room"}
              </button>
            </form>
          ) : (
            <p className="mt-3 text-sm text-slate-300" role="status">
              {connection.connectionStatus === "reconnecting"
                ? "Reconnecting to your seat…"
                : joining
                  ? "Joining with your saved guest nickname…"
                  : (connection.error ?? "Waiting for the latest room state…")}
            </p>
          )}
          {connection.error && (
            <p className="mt-3 text-sm text-rose-200" role="alert">
              {connection.error}
            </p>
          )}
          {connection.connectionStatus === "error" && (
            <button
              type="button"
              className="mt-4 min-h-11 rounded-xl border border-white/15 px-4 text-sm font-bold text-white hover:bg-white/10"
              onClick={() => router.push("/")}
            >
              Back to lobby
            </button>
          )}
        </div>
      </main>
    );
  }

  const gameId = connection.gameId ?? routeHints.gameId ?? "wall-rush";
  const roomCode =
    connection.roomReference?.code ||
    connection.roomReference?.roomId ||
    identifier;

  return (
    <GameRoomShell
      message={connection.gameState}
      gameId={gameId}
      maxPlayers={
        connection.roomReference?.maxPlayers ?? routeHints.maxPlayers ?? 4
      }
      mySessionId={connection.sessionId}
      roomCode={roomCode}
      error={connection.error}
      moveNotice={connection.moveNotice}
      movePending={connection.movePending}
      pendingMove={connection.pendingMove}
      connectionStatus={connection.connectionStatus}
      winner={connection.winner}
      onMove={connection.sendMove}
      onStart={connection.startGame}
      onRematch={connection.requestRematch}
      onBackToLobby={() => void backToLobby()}
    />
  );
}
