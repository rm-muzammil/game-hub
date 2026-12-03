"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { getClientGame, listClientGames } from "../lib/game-registry";

export interface LobbyCreateOptions {
  readonly nickname: string;
  readonly gameId: string;
  readonly maxPlayers: number;
  readonly isPublic: boolean;
}

interface LobbyFormProps {
  readonly initialMessage?: string;
  readonly disabled?: boolean;
  readonly onCreate: (options: LobbyCreateOptions) => Promise<void>;
  readonly onQuickPlay: (
    options: Pick<LobbyCreateOptions, "nickname" | "gameId" | "maxPlayers">,
  ) => Promise<void>;
  readonly onJoinCode: (code: string, nickname: string) => void;
}

const NICKNAME_KEY = "game-hub-nickname";
const ROOM_CODE_PATTERN = /^[A-HJKMNP-Z2-9]{5}$/;

export function getLobbyValidationError(
  nickname: string,
  roomCode: string,
): string | null {
  if (nickname.trim().length === 0 || nickname.trim().length > 24) {
    return "Nickname must be between 1 and 24 characters.";
  }
  if (roomCode.length > 0 && !ROOM_CODE_PATTERN.test(roomCode.toUpperCase())) {
    return "Enter a valid 5-character room code.";
  }
  return null;
}

export function LobbyForm({
  initialMessage,
  disabled = false,
  onCreate,
  onQuickPlay,
  onJoinCode,
}: LobbyFormProps) {
  const games = listClientGames();
  const [gameId, setGameId] = useState(games[0]?.id ?? "");
  const [nickname, setNickname] = useState("");
  const [playerCount, setPlayerCount] = useState(2);
  const [isPublic, setIsPublic] = useState(true);
  const [roomCode, setRoomCode] = useState("");
  const [busyAction, setBusyAction] = useState<"create" | "quick" | null>(null);
  const busy = busyAction !== null;
  const [message, setMessage] = useState(initialMessage ?? "");
  const selectedGame = useMemo(() => getClientGame(gameId), [gameId]);
  const validationError = getLobbyValidationError(nickname, roomCode);
  const codeError =
    roomCode.length > 0 && !ROOM_CODE_PATTERN.test(roomCode.toUpperCase())
      ? "Enter a valid 5-character room code."
      : null;

  useEffect(() => {
    const stored = window.localStorage.getItem(NICKNAME_KEY);
    if (stored !== null) {
      setNickname(stored);
    }
  }, []);

  useEffect(() => {
    if (nickname.trim().length > 0 && nickname.trim().length <= 24) {
      window.localStorage.setItem(NICKNAME_KEY, nickname.trim());
    }
  }, [nickname]);

  async function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const issue = getLobbyValidationError(nickname, "");
    if (issue !== null || selectedGame === undefined || disabled || busy) {
      setMessage(issue ?? "Select an available game.");
      return;
    }
    setBusyAction("create");
    setMessage("");
    try {
      await onCreate({
        nickname: nickname.trim(),
        gameId: selectedGame.id,
        maxPlayers: playerCount,
        isPublic,
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }

  async function submitQuickPlay() {
    const issue = getLobbyValidationError(nickname, "");
    if (issue !== null || selectedGame === undefined || disabled || busy) {
      setMessage(issue ?? "Select an available game.");
      return;
    }
    setBusyAction("quick");
    setMessage("");
    try {
      await onQuickPlay({
        nickname: nickname.trim(),
        gameId: selectedGame.id,
        maxPlayers: playerCount,
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyAction(null);
    }
  }

  function submitJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const issue = getLobbyValidationError(nickname, roomCode);
    if (issue !== null || disabled || busy) {
      setMessage(issue ?? "The server is unavailable.");
      return;
    }
    window.localStorage.setItem(NICKNAME_KEY, nickname.trim());
    onJoinCode(roomCode.toUpperCase(), nickname.trim());
  }

  return (
    <section className="grid gap-4 lg:grid-cols-2" aria-label="Room actions">
      <form
        className="rounded-2xl border border-white/10 bg-slate-900/80 p-4 shadow-xl shadow-black/10 sm:p-6"
        onSubmit={(event) => void submitCreate(event)}
      >
        <h2 className="text-xl font-black text-white">Create a room</h2>
        <p className="mt-1 text-sm text-slate-400">
          Set up a game and invite your friends.
        </p>
        <label
          className="mt-5 block text-sm font-semibold text-slate-200"
          htmlFor="nickname"
        >
          Guest nickname
        </label>
        <input
          id="nickname"
          className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white outline-none placeholder:text-slate-500 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-300/20"
          value={nickname}
          maxLength={24}
          autoComplete="nickname"
          placeholder="Your name"
          onChange={(event) => setNickname(event.target.value)}
        />
        <label
          className="mt-4 block text-sm font-semibold text-slate-200"
          htmlFor="game"
        >
          Game
        </label>
        <select
          id="game"
          className="mt-2 min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base text-white outline-none focus:border-cyan-300 focus:ring-2 focus:ring-cyan-300/20"
          value={gameId}
          onChange={(event) => {
            const nextGame = getClientGame(event.target.value);
            setGameId(event.target.value);
            setPlayerCount(nextGame?.supportedPlayerCounts[0] ?? 2);
          }}
        >
          {games.map((game) => (
            <option key={game.id} value={game.id}>
              {game.name}
            </option>
          ))}
        </select>
        <fieldset className="mt-4">
          <legend className="text-sm font-semibold text-slate-200">
            Player count
          </legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {selectedGame?.supportedPlayerCounts.map((count) => (
              <button
                key={count}
                type="button"
                aria-pressed={playerCount === count}
                className={`min-h-12 rounded-xl border px-4 font-bold focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                  playerCount === count
                    ? "border-cyan-300 bg-cyan-300/15 text-cyan-100"
                    : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
                }`}
                onClick={() => setPlayerCount(count)}
              >
                {count} players
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="mt-4">
          <legend className="text-sm font-semibold text-slate-200">
            Visibility
          </legend>
          <div className="mt-2 flex gap-2">
            {[
              { value: true, label: "Public" },
              { value: false, label: "Private" },
            ].map((option) => (
              <button
                key={option.label}
                type="button"
                aria-pressed={isPublic === option.value}
                className={`min-h-11 flex-1 rounded-xl border px-4 text-sm font-bold focus-visible:outline-2 focus-visible:outline-cyan-300 ${
                  isPublic === option.value
                    ? "border-indigo-300 bg-indigo-300/15 text-indigo-100"
                    : "border-slate-700 text-slate-300 hover:bg-slate-800"
                }`}
                onClick={() => setIsPublic(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </fieldset>
        <button
          type="submit"
          className="mt-5 min-h-12 w-full rounded-xl bg-cyan-300 px-5 font-black text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          disabled={
            disabled ||
            busy ||
            nickname.trim().length === 0 ||
            nickname.trim().length > 24 ||
            selectedGame === undefined
          }
        >
          {busyAction === "create" ? "Creating…" : "Create room"}
        </button>
        <button
          type="button"
          className="mt-2 min-h-12 w-full rounded-xl border border-violet-200/30 px-5 font-black text-violet-100 hover:bg-violet-200/10 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-cyan-300"
          disabled={
            disabled ||
            busy ||
            nickname.trim().length === 0 ||
            nickname.trim().length > 24 ||
            selectedGame === undefined
          }
          onClick={() => void submitQuickPlay()}
        >
          {busyAction === "quick" ? "Finding players…" : "Quick Play"}
        </button>
      </form>

      <form
        className="rounded-2xl border border-white/10 bg-slate-900/80 p-4 shadow-xl shadow-black/10 sm:p-6"
        onSubmit={submitJoin}
      >
        <h2 className="text-xl font-black text-white">Join a room</h2>
        <p className="mt-1 text-sm text-slate-400">
          Enter the 5-character invite code.
        </p>
        <label
          className="mt-5 block text-sm font-semibold text-slate-200"
          htmlFor="room-code"
        >
          Room code
        </label>
        <input
          id="room-code"
          className="mt-2 min-h-14 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 font-mono text-2xl uppercase tracking-[0.3em] text-white outline-none placeholder:text-slate-600 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-300/20"
          value={roomCode}
          maxLength={5}
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="ABCDE"
          aria-invalid={codeError !== null}
          aria-describedby={codeError === null ? undefined : "room-code-error"}
          onChange={(event) =>
            setRoomCode(event.target.value.replace(/\s/g, "").toUpperCase())
          }
        />
        {codeError !== null && (
          <p id="room-code-error" className="mt-2 text-sm text-amber-200">
            {codeError}
          </p>
        )}
        <button
          type="submit"
          className="mt-5 min-h-12 w-full rounded-xl border border-white/15 px-5 font-bold text-white hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-cyan-300"
          disabled={
            disabled ||
            busy ||
            codeError !== null ||
            roomCode.length !== 5 ||
            validationError !== null
          }
        >
          Join by code
        </button>
      </form>
      {message && (
        <p
          className="rounded-xl border border-amber-200/20 bg-amber-200/10 px-4 py-3 text-sm text-amber-100 lg:col-span-2"
          role="alert"
        >
          {message}
        </p>
      )}
    </section>
  );
}
