"use client";

import { useEffect, useState } from "react";
import { getClientGame, type GameRendererProps } from "../lib/game-registry";
import type { GameStateMessage, RoomPlayer } from "../lib/protocol";

const PLAYER_COLORS = [
  "border-amber-300 bg-amber-300 text-slate-950",
  "border-sky-300 bg-sky-300 text-slate-950",
  "border-violet-300 bg-violet-300 text-slate-950",
  "border-teal-300 bg-teal-300 text-slate-950",
] as const;

interface GameRoomShellProps {
  readonly message: GameStateMessage;
  readonly gameId: string;
  readonly maxPlayers: number;
  readonly mySessionId: string | null;
  readonly roomCode: string;
  readonly error: string | null;
  readonly moveNotice: string | null;
  readonly movePending: boolean;
  readonly pendingMove: unknown;
  readonly connectionStatus: string;
  readonly winner: number | null;
  readonly onMove: GameRendererProps["onMove"];
  readonly onStart: () => void;
  readonly onRematch: () => void;
  readonly onBackToLobby: () => void;
}

function playerName(players: readonly RoomPlayer[], seat: number): string {
  return players.find((player) => player.seat === seat)?.nickname ?? "Player";
}

function TurnCountdown({ deadline }: { readonly deadline: number | null }) {
  const [now, setNow] = useState(0);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  const remaining =
    deadline === null || now === 0
      ? null
      : Math.max(0, Math.ceil((deadline - now) / 1000));

  return (
    <span
      className="rounded-full border border-white/10 bg-slate-900 px-3 py-1 text-sm tabular-nums text-slate-200"
      aria-label={
        remaining === null
          ? "Turn timer unavailable"
          : `${remaining} seconds remaining in this turn`
      }
    >
      {remaining === null
        ? "—:—"
        : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`}
    </span>
  );
}

function PlayerList({
  players,
  maxPlayers,
  mySessionId,
}: {
  readonly players: readonly RoomPlayer[];
  readonly maxPlayers: number;
  readonly mySessionId: string | null;
}) {
  const [now, setNow] = useState(0);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 3_000);
    return () => clearInterval(timer);
  }, []);

  const seated = players
    .filter((player) => player.seat !== null)
    .sort((left, right) => (left.seat ?? 0) - (right.seat ?? 0));
  const spectators = players.filter((player) => player.seat === null);

  return (
    <section
      className="rounded-2xl border border-white/10 bg-slate-900/80 p-4"
      aria-label="Room players"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-bold text-white">Players</h2>
        <span className="text-xs text-slate-400">
          {seated.length}/{maxPlayers} seats
        </span>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {seated.map((player) => (
          <li
            key={player.sessionId}
            className="flex min-w-0 items-center gap-3 rounded-xl bg-slate-950/70 px-3 py-2"
          >
            <span
              className={`grid size-8 shrink-0 place-items-center rounded-full border-2 text-sm font-black ${PLAYER_COLORS[player.seat ?? 0] ?? PLAYER_COLORS[0]}`}
              aria-hidden="true"
            >
              {(player.seat ?? 0) + 1}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-100">
              {player.nickname}
            </span>
            {player.host && (
              <span className="rounded-full bg-indigo-400/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-indigo-200">
                Host
              </span>
            )}
            {player.sessionId === mySessionId && (
              <span className="rounded-full bg-cyan-300/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-cyan-100">
                You
              </span>
            )}
            {(() => {
              const connected =
                player.connected &&
                (now === 0 || now - player.lastSeen <= 15_000);
              return (
                <span
                  className={`size-2 shrink-0 rounded-full ${connected ? "bg-emerald-300" : "bg-amber-300"}`}
                  aria-label={connected ? "Connected" : "Disconnected"}
                  title={connected ? "Connected" : "Disconnected"}
                />
              );
            })()}
          </li>
        ))}
      </ul>
      {spectators.length > 0 && (
        <p className="mt-3 text-xs text-slate-400">
          Watching: {spectators.map((player) => player.nickname).join(", ")}
        </p>
      )}
    </section>
  );
}

async function shareInvite(): Promise<void> {
  const url = window.location.href;
  if (navigator.share !== undefined) {
    await navigator.share({ title: "Join my Game Hub room", url });
    return;
  }
  await navigator.clipboard.writeText(url);
}

export function GameRoomShell({
  message,
  gameId,
  maxPlayers,
  mySessionId,
  roomCode,
  error,
  moveNotice,
  movePending,
  pendingMove,
  connectionStatus,
  winner,
  onMove,
  onStart,
  onRematch,
  onBackToLobby,
}: GameRoomShellProps) {
  const game = getClientGame(gameId);
  const GameRenderer = game?.Renderer;
  const currentPlayer =
    message.currentPlayer === null
      ? undefined
      : playerName(message.players, message.currentPlayer);
  const myPlayer = message.players.find(
    (player) => player.sessionId === mySessionId,
  );
  const isMyTurn =
    message.status === "playing" &&
    myPlayer?.seat !== null &&
    myPlayer?.seat === message.currentPlayer;
  const startDisabledReason =
    game === undefined
      ? "This game is not available in this client."
      : game.startDisabledReason(
          message.players.filter((player) => player.seat !== null).length,
          maxPlayers,
        );
  const isHost = myPlayer?.host === true;
  const [inviteNotice, setInviteNotice] = useState("");

  async function copyInvite(): Promise<void> {
    try {
      await shareInvite();
      setInviteNotice("Invite link copied or shared.");
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name === "AbortError") {
        return;
      }
      setInviteNotice("Could not share the invite link.");
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-3 py-4 sm:px-6 sm:py-8">
      {connectionStatus === "reconnecting" && (
        <div
          className="rounded-xl border border-amber-300/30 bg-amber-300/10 px-4 py-3 text-sm text-amber-100"
          role="status"
        >
          Reconnecting to your seat…
        </div>
      )}
      {error !== null && connectionStatus !== "reconnecting" && (
        <div
          className="rounded-xl border border-rose-300/30 bg-rose-300/10 px-4 py-3 text-sm text-rose-100"
          role="alert"
        >
          {error}
        </div>
      )}
      {moveNotice !== null && (
        <div
          className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-cyan-200/30 bg-slate-950/95 px-4 py-3 text-sm font-semibold text-cyan-100 shadow-xl"
          role="status"
          aria-live="polite"
        >
          {moveNotice}
        </div>
      )}

      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-200">
            Game Hub · Room {roomCode}
          </p>
          <h1 className="mt-1 text-2xl font-black text-white">
            {game?.name ?? gameId}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="min-h-11 rounded-xl border border-white/15 px-3 text-sm font-semibold text-slate-100 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-cyan-300"
            onClick={() => void copyInvite()}
          >
            Share invite
          </button>
          <button
            type="button"
            className="min-h-11 rounded-xl px-3 text-sm font-semibold text-slate-300 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-cyan-300"
            onClick={onBackToLobby}
          >
            Lobby
          </button>
        </div>
      </header>
      <p className="sr-only" aria-live="polite">
        {message.status === "playing"
          ? isMyTurn
            ? "It is your turn."
            : `It is ${currentPlayer ?? "another player's"} turn.`
          : `Room status: ${message.status}.`}
      </p>

      <PlayerList
        players={message.players}
        maxPlayers={maxPlayers}
        mySessionId={mySessionId}
      />

      {message.status === "waiting" && (
        <section className="rounded-2xl border border-cyan-200/10 bg-slate-900/60 p-4 sm:p-6">
          <h2 className="text-lg font-bold text-white">
            {message.autoStart
              ? `Waiting for players (${message.players.filter((player) => player.seat !== null).length}/${maxPlayers})…`
              : "Waiting room"}
          </h2>
          <p className="mt-1 text-sm text-slate-300">
            {message.autoStart ? (
              "The game starts automatically when the room is full."
            ) : (
              <>
                Invite friends with room code{" "}
                <strong className="font-mono tracking-widest text-cyan-200">
                  {roomCode}
                </strong>
                .
              </>
            )}
          </p>
          <p className="mt-2 text-xs text-slate-400" aria-live="polite">
            {inviteNotice}
          </p>
          {isHost && !message.autoStart && (
            <div className="mt-5">
              <button
                type="button"
                className="min-h-12 w-full rounded-xl bg-cyan-300 px-5 font-black text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto"
                disabled={startDisabledReason !== null}
                onClick={onStart}
              >
                Start game
              </button>
              {startDisabledReason !== null && (
                <p className="mt-2 text-sm text-amber-200">
                  {startDisabledReason}
                </p>
              )}
            </div>
          )}
          <button
            type="button"
            className="mt-4 min-h-11 rounded-xl border border-white/15 px-4 text-sm font-bold text-slate-200 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-cyan-300"
            onClick={onBackToLobby}
          >
            {message.autoStart ? "Cancel matchmaking" : "Leave room"}
          </button>
        </section>
      )}

      {message.status === "playing" && (
        <section className="rounded-2xl border border-white/10 bg-slate-900/60 p-3 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-bold text-slate-100">
              {isMyTurn ? "Your turn" : `${currentPlayer ?? "Player"}'s turn`}
            </p>
            <TurnCountdown deadline={message.deadline} />
          </div>
          {GameRenderer !== undefined && message.state !== null ? (
            <GameRenderer
              state={message.state}
              mySeat={myPlayer?.seat ?? 0}
              isMyTurn={isMyTurn}
              isMovePending={movePending}
              pendingMove={pendingMove}
              onMove={onMove}
            />
          ) : (
            <p className="rounded-xl bg-slate-950 p-4 text-sm text-slate-300">
              Waiting for the game renderer or a player seat.
            </p>
          )}
        </section>
      )}

      {message.status === "finished" && (
        <section className="rounded-2xl border border-emerald-200/20 bg-emerald-300/10 p-5 text-center sm:p-8">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-200">
            Game over
          </p>
          <h2 className="mt-2 text-2xl font-black text-white">
            {winner === null
              ? "Match complete"
              : `${playerName(message.players, winner)} wins!`}
          </h2>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            {isHost && (
              <button
                type="button"
                className="min-h-12 rounded-xl bg-cyan-300 px-5 font-black text-slate-950 hover:bg-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                onClick={onRematch}
              >
                Rematch
              </button>
            )}
            <button
              type="button"
              className="min-h-12 rounded-xl border border-white/20 px-5 font-bold text-white hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-cyan-300"
              onClick={onBackToLobby}
            >
              Back to lobby
            </button>
          </div>
        </section>
      )}
    </main>
  );
}
