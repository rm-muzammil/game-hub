"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { InstallAppButton } from "../components/InstallAppButton";
import { LobbyForm, type LobbyCreateOptions } from "../components/LobbyForm";
import { useGameConnection } from "../hooks/useGameConnection";

const NICKNAME_KEY = "game-hub-nickname";

export default function LobbyPage() {
  const router = useRouter();
  const connection = useGameConnection("lobby");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const message = new URLSearchParams(window.location.search).get("message");
    if (message === "connection-lost") {
      setNotice("Your connection expired. Join a room again from the lobby.");
    }
  }, []);

  async function createRoom(options: LobbyCreateOptions): Promise<void> {
    window.localStorage.setItem(NICKNAME_KEY, options.nickname);
    const reference = await connection.createRoom({
      nickname: options.nickname,
      gameId: options.gameId,
      maxPlayers: options.maxPlayers,
      isPublic: options.isPublic,
    });
    router.push(`/room/${encodeURIComponent(reference.code)}`);
  }

  async function quickPlay(
    options: Pick<LobbyCreateOptions, "nickname" | "gameId" | "maxPlayers">,
  ): Promise<void> {
    window.localStorage.setItem(NICKNAME_KEY, options.nickname);
    const reference = await connection.quickPlay(options);
    router.push(`/room/${encodeURIComponent(reference.code)}`);
  }

  function joinByCode(code: string, nickname: string): void {
    window.localStorage.setItem(NICKNAME_KEY, nickname);
    router.push(`/room/${encodeURIComponent(code)}`);
  }

  function joinPublicRoom(code: string, gameId: string, maxPlayers: number) {
    const query = new URLSearchParams({
      gameId,
      maxPlayers: String(maxPlayers),
    });
    router.push(`/room/${encodeURIComponent(code)}?${query.toString()}`);
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-6 px-3 py-5 sm:px-6 sm:py-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className="grid size-12 place-items-center rounded-2xl bg-cyan-300 font-black text-slate-950 shadow-lg shadow-cyan-900/20"
            aria-hidden="true"
          >
            GH
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-200">
              Game Hub
            </p>
            <h1 className="text-2xl font-black text-white sm:text-3xl">
              Play together.
            </h1>
          </div>
        </div>
        <InstallAppButton />
      </header>

      <p className="max-w-2xl text-sm leading-6 text-slate-300 sm:text-base">
        Create a room, invite friends, and take turns in WallRush. Your guest
        nickname stays on this device.
      </p>

      {notice && (
        <p
          className="rounded-xl border border-amber-200/20 bg-amber-200/10 px-4 py-3 text-sm text-amber-100"
          role="status"
        >
          {notice}
        </p>
      )}
      {connection.error && connection.connectionStatus === "error" && (
        <p
          className="rounded-xl border border-rose-200/20 bg-rose-200/10 px-4 py-3 text-sm text-rose-100"
          role="alert"
        >
          Server connection: {connection.error}
        </p>
      )}

      <LobbyForm
        disabled={connection.connectionStatus !== "connected"}
        onCreate={createRoom}
        onQuickPlay={quickPlay}
        onJoinCode={joinByCode}
      />

      <section
        className="rounded-2xl border border-white/10 bg-slate-900/60 p-4 sm:p-6"
        aria-label="Public rooms"
      >
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-black text-white">Public rooms</h2>
            <p className="mt-1 text-sm text-slate-400">
              Join a waiting game or watch one in progress.
            </p>
          </div>
          <p className="rounded-full bg-slate-950 px-3 py-1 text-sm text-slate-300">
            <span className="font-bold text-white">
              {connection.lobby.onlinePlayers}
            </span>{" "}
            online
          </p>
        </div>
        {connection.lobby.recentPlayers.length > 0 && (
          <p className="mt-2 text-xs text-slate-400">
            Recently active: {connection.lobby.recentPlayers.join(", ")}
          </p>
        )}
        {connection.lobby.rooms.length === 0 ? (
          <p className="mt-5 rounded-xl border border-dashed border-slate-700 px-4 py-6 text-center text-sm text-slate-400">
            No public rooms yet. Create one and invite your friends.
          </p>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {connection.lobby.rooms.map((room) => (
              <li
                key={room.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/5 bg-slate-950/70 p-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-bold text-white">
                    {room.hostName}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {room.gameId} · {room.players}/{room.maxPlayers} players ·{" "}
                    {room.status === "waiting" ? "Waiting" : "In progress"}
                  </p>
                </div>
                <button
                  type="button"
                  className="min-h-10 rounded-lg border border-cyan-200/30 px-4 text-sm font-bold text-cyan-100 hover:bg-cyan-200/10 focus-visible:outline-2 focus-visible:outline-cyan-300"
                  onClick={() =>
                    joinPublicRoom(room.code, room.gameId, room.maxPlayers)
                  }
                >
                  {room.status === "waiting" ? "Join" : "Watch"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4 text-xs text-slate-500">
        <span>Guest play · more games coming</span>
        <span>
          Lobby status:{" "}
          <span
            className={
              connection.connectionStatus === "connected"
                ? "text-emerald-200"
                : "text-amber-200"
            }
          >
            {connection.connectionStatus}
          </span>
        </span>
      </footer>
    </main>
  );
}
