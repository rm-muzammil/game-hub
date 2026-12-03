"use client";

import {
  type Position,
  type WallOrientation,
  type WallRushMove,
  type WallRushState,
} from "@game-hub/engine";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { GameRendererProps } from "../../lib/game-registry";
import {
  getLegalPawnMoves,
  selectWall,
  shortWallReason,
  wallPlacementResult,
  type SelectedWall,
} from "./selection";

const PLAYER_COLORS = ["#f3b84b", "#45a4d5", "#a57be8", "#24b8a5"] as const;
const DEFAULT_BOARD_SIZE = 9;
const CELL_SIZE = 100;

interface LooseWallRushState {
  config: { boardSize: number; goalMode: "opposite-edge" | "center" };
  players: { position: Position; wallsRemaining: number }[];
  walls: { row: number; col: number; orientation: WallOrientation }[];
  currentPlayer: number;
}

function isWallRushState(value: unknown): value is WallRushState {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const state = value as Partial<LooseWallRushState>;
  return (
    typeof state.currentPlayer === "number" &&
    state.config !== undefined &&
    typeof state.config.boardSize === "number" &&
    (state.config.goalMode === "center" ||
      state.config.goalMode === "opposite-edge") &&
    Array.isArray(state.players) &&
    state.players.every(
      (player) =>
        player !== null &&
        typeof player.position?.row === "number" &&
        typeof player.position.col === "number" &&
        typeof player.wallsRemaining === "number",
    ) &&
    Array.isArray(state.walls)
  );
}

function onActivation(
  event: KeyboardEvent<SVGGElement>,
  activate: () => void,
): void {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    activate();
  }
}

function playerColor(index: number): string {
  return PLAYER_COLORS[index] ?? PLAYER_COLORS[0];
}

function wallCoordinates(wall: {
  row: number;
  col: number;
  orientation: WallOrientation;
}): { x1: number; y1: number; x2: number; y2: number } {
  if (wall.orientation === "horizontal") {
    return {
      x1: wall.col * CELL_SIZE + CELL_SIZE / 2,
      y1: (wall.row + 1) * CELL_SIZE,
      x2: (wall.col + 2) * CELL_SIZE + CELL_SIZE / 2,
      y2: (wall.row + 1) * CELL_SIZE,
    };
  }
  return {
    x1: (wall.col + 1) * CELL_SIZE,
    y1: wall.row * CELL_SIZE + CELL_SIZE / 2,
    x2: (wall.col + 1) * CELL_SIZE,
    y2: (wall.row + 2) * CELL_SIZE + CELL_SIZE / 2,
  };
}

function wallHitCenter(
  row: number,
  col: number,
  orientation: WallOrientation,
): { x: number; y: number } {
  return orientation === "horizontal"
    ? { x: (col + 1) * CELL_SIZE + CELL_SIZE / 2, y: (row + 1) * CELL_SIZE }
    : { x: (col + 1) * CELL_SIZE, y: (row + 1) * CELL_SIZE + CELL_SIZE / 2 };
}

export function WallRushRenderer({
  state: rawState,
  mySeat,
  isMyTurn,
  onMove,
}: GameRendererProps) {
  const state = isWallRushState(rawState) ? rawState : null;
  const [mode, setMode] = useState<"move" | "wall">("move");
  const [orientation, setOrientation] = useState<WallOrientation>("horizontal");
  const [selectedWall, setSelectedWall] = useState<SelectedWall | null>(null);
  const [wallHint, setWallHint] = useState("");
  const previousPositions = useRef<readonly Position[]>([]);
  const [lastMove, setLastMove] = useState<Position | null>(null);

  useEffect(() => {
    if (state === null) {
      return;
    }
    const changed = state.players.find(
      (player, index) =>
        previousPositions.current[index] !== undefined &&
        (previousPositions.current[index]?.row !== player.position.row ||
          previousPositions.current[index]?.col !== player.position.col),
    );
    if (changed !== undefined) {
      setLastMove(changed.position);
    }
    previousPositions.current = state.players.map((player) => ({
      ...player.position,
    }));
  }, [state]);

  if (state === null) {
    return (
      <div className="rounded-2xl border border-white/10 bg-slate-900 p-6 text-center text-sm text-slate-300">
        Waiting for WallRush state from the server.
      </div>
    );
  }

  const gameState = state;
  const boardSize = gameState.config.boardSize || DEFAULT_BOARD_SIZE;
  const side = boardSize * CELL_SIZE;
  const legalMoves = isMyTurn ? getLegalPawnMoves(gameState, mySeat) : [];
  const selectedWallResult =
    selectedWall === null
      ? null
      : wallPlacementResult(gameState, mySeat, selectedWall);

  function chooseMode(nextMode: "move" | "wall"): void {
    setMode(nextMode);
    setSelectedWall(null);
    setWallHint("");
  }

  function chooseOrientation(nextOrientation: WallOrientation): void {
    setOrientation(nextOrientation);
    setSelectedWall((current) =>
      current === null ? null : { ...current, orientation: nextOrientation },
    );
    setWallHint("");
  }

  function chooseWall(row: number, col: number): void {
    const next = selectWall(selectedWall, row, col, orientation);
    setSelectedWall(next);
    setOrientation(next.orientation);
    const result = wallPlacementResult(gameState, mySeat, next);
    setWallHint(
      result.ok ? "Wall can be placed here." : shortWallReason(result.reason),
    );
  }

  function confirmWall(): void {
    if (selectedWall !== null && selectedWallResult?.ok === true && isMyTurn) {
      const move: WallRushMove = { type: "wall", ...selectedWall };
      onMove(move);
      setSelectedWall(null);
      setWallHint("");
      chooseMode("move");
    }
  }

  return (
    <section className="w-full" aria-label="WallRush game board">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-xl bg-slate-900 p-1"
          role="group"
          aria-label="WallRush action mode"
        >
          <button
            type="button"
            className={`rounded-lg px-4 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 ${
              mode === "move"
                ? "bg-cyan-300 text-slate-950"
                : "text-slate-300 hover:bg-slate-800"
            }`}
            aria-pressed={mode === "move"}
            disabled={!isMyTurn}
            onClick={() => chooseMode("move")}
          >
            Move
          </button>
          <button
            type="button"
            className={`rounded-lg px-4 py-2 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 ${
              mode === "wall"
                ? "bg-cyan-300 text-slate-950"
                : "text-slate-300 hover:bg-slate-800"
            }`}
            aria-pressed={mode === "wall"}
            disabled={
              !isMyTurn || gameState.players[mySeat]?.wallsRemaining === 0
            }
            onClick={() => chooseMode("wall")}
          >
            Wall
          </button>
        </div>
        {mode === "wall" && (
          <div
            className="inline-flex rounded-xl bg-slate-900 p-1"
            role="group"
            aria-label="Wall orientation"
          >
            {(["horizontal", "vertical"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`rounded-lg px-3 py-2 text-xs font-semibold capitalize focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 ${
                  orientation === value
                    ? "bg-indigo-300 text-slate-950"
                    : "text-slate-300 hover:bg-slate-800"
                }`}
                aria-pressed={orientation === value}
                onClick={() => chooseOrientation(value)}
              >
                {value}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="relative mx-auto w-full max-w-[620px] overflow-hidden rounded-2xl border border-white/10 bg-slate-900 p-2 shadow-2xl shadow-black/30">
        <svg
          className="block h-auto w-full touch-manipulation"
          viewBox={`0 0 ${side} ${side}`}
          role="group"
          aria-label={`${boardSize} by ${boardSize} WallRush board`}
        >
          {gameState.config.goalMode === "opposite-edge" ? (
            <>
              <rect
                x="0"
                y={0}
                width={side}
                height={CELL_SIZE}
                fill="#45a4d5"
                opacity="0.08"
              />
              <rect
                x="0"
                y={side - CELL_SIZE}
                width={side}
                height={CELL_SIZE}
                fill="#f3b84b"
                opacity="0.08"
              />
            </>
          ) : (
            <rect
              x={Math.floor(boardSize / 2) * CELL_SIZE}
              y={Math.floor(boardSize / 2) * CELL_SIZE}
              width={CELL_SIZE}
              height={CELL_SIZE}
              rx="12"
              fill="#a57be8"
              opacity="0.25"
            />
          )}

          {Array.from({ length: boardSize + 1 }, (_, index) => (
            <g key={`grid-${index}`} aria-hidden="true">
              <line
                x1={index * CELL_SIZE}
                y1="0"
                x2={index * CELL_SIZE}
                y2={side}
                stroke="#64748b"
                strokeWidth="2"
                opacity="0.42"
              />
              <line
                x1="0"
                y1={index * CELL_SIZE}
                x2={side}
                y2={index * CELL_SIZE}
                stroke="#64748b"
                strokeWidth="2"
                opacity="0.42"
              />
            </g>
          ))}

          {gameState.walls.map((wall, index) => {
            const coordinates = wallCoordinates(wall);
            return (
              <line
                key={`wall-${index}`}
                {...coordinates}
                stroke={
                  index === gameState.walls.length - 1 ? "#c4b5fd" : "#7c6db1"
                }
                strokeWidth="14"
                strokeLinecap="round"
              />
            );
          })}

          {selectedWall !== null && (
            <line
              {...wallCoordinates(selectedWall)}
              stroke={selectedWallResult?.ok === true ? "#67e8f9" : "#fb7185"}
              strokeWidth="18"
              strokeLinecap="round"
              opacity="0.85"
              pointerEvents="none"
            />
          )}

          {mode === "move" &&
            legalMoves.map(({ to }) => (
              <g
                key={`move-${to.row}-${to.col}`}
                role="button"
                tabIndex={0}
                aria-label={`Move pawn to row ${to.row + 1} column ${to.col + 1}`}
                className="cursor-pointer outline-none focus-visible:stroke-white"
                onClick={() => onMove({ type: "move", to })}
                onKeyDown={(event) =>
                  onActivation(event, () => onMove({ type: "move", to }))
                }
              >
                <circle
                  cx={to.col * CELL_SIZE + CELL_SIZE / 2}
                  cy={to.row * CELL_SIZE + CELL_SIZE / 2}
                  r="30"
                  fill="#67e8f9"
                  opacity="0.38"
                  stroke="#a5f3fc"
                  strokeWidth="3"
                  className="transition-opacity duration-200 hover:opacity-75"
                />
              </g>
            ))}

          {mode === "wall" &&
            isMyTurn &&
            Array.from({ length: boardSize - 1 }, (_, row) =>
              Array.from({ length: boardSize - 1 }, (_, col) => {
                const candidate = { row, col, orientation };
                const validation = wallPlacementResult(
                  gameState,
                  mySeat,
                  candidate,
                );
                const center = wallHitCenter(row, col, orientation);
                const chosen =
                  selectedWall?.row === row &&
                  selectedWall.col === col &&
                  selectedWall.orientation === orientation;
                const label = validation.ok
                  ? `Place ${orientation} wall at row ${row + 1} column ${col + 1}`
                  : `${shortWallReason(validation.reason)} at row ${row + 1} column ${col + 1}`;

                return (
                  <g
                    key={`wall-slot-${row}-${col}`}
                    role="button"
                    tabIndex={validation.ok ? 0 : -1}
                    aria-label={label}
                    aria-disabled={!validation.ok}
                    className={
                      validation.ok
                        ? "cursor-pointer outline-none focus-visible:stroke-white"
                        : "cursor-not-allowed"
                    }
                    onClick={() => {
                      if (validation.ok) {
                        chooseWall(row, col);
                      } else {
                        setWallHint(shortWallReason(validation.reason));
                      }
                    }}
                    onKeyDown={(event) => {
                      if (validation.ok) {
                        onActivation(event, () => chooseWall(row, col));
                      }
                    }}
                  >
                    <title>
                      {validation.ok
                        ? label
                        : shortWallReason(validation.reason)}
                    </title>
                    <circle
                      cx={center.x}
                      cy={center.y}
                      r="15"
                      fill={
                        chosen
                          ? "#67e8f9"
                          : validation.ok
                            ? "#94a3b8"
                            : "#475569"
                      }
                      opacity={chosen ? 0.9 : validation.ok ? 0.45 : 0.27}
                      stroke={chosen ? "#cffafe" : "none"}
                      strokeWidth="3"
                    />
                  </g>
                );
              }),
            )}

          {lastMove !== null && (
            <circle
              cx={lastMove.col * CELL_SIZE + CELL_SIZE / 2}
              cy={lastMove.row * CELL_SIZE + CELL_SIZE / 2}
              r="40"
              fill="none"
              stroke="#f8fafc"
              strokeWidth="3"
              strokeDasharray="5 6"
              opacity="0.8"
              pointerEvents="none"
            />
          )}

          {gameState.players.map((player, index) => (
            <g
              key={`pawn-${index}`}
              aria-label={`Player ${index + 1} pawn`}
              pointerEvents="none"
            >
              <circle
                cx={player.position.col * CELL_SIZE + CELL_SIZE / 2}
                cy={player.position.row * CELL_SIZE + CELL_SIZE / 2}
                r="29"
                fill={playerColor(index)}
                stroke="#0f172a"
                strokeWidth="6"
                className="transition-[cx,cy] duration-300 ease-out"
              />
              <text
                x={player.position.col * CELL_SIZE + CELL_SIZE / 2}
                y={player.position.row * CELL_SIZE + CELL_SIZE / 2 + 7}
                textAnchor="middle"
                fontSize="22"
                fontWeight="800"
                fill="#0f172a"
              >
                {index + 1}
              </text>
            </g>
          ))}
        </svg>
      </div>

      <div className="mt-3 flex min-h-12 flex-wrap items-center justify-between gap-2">
        <p className="min-h-6 text-sm text-slate-300" aria-live="polite">
          {!isMyTurn
            ? "Board input is disabled until your turn."
            : mode === "wall"
              ? wallHint || "Choose a wall slot, then confirm or cancel."
              : "Tap a highlighted cell to move your pawn."}
        </p>
        {mode === "wall" && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-lg border border-white/15 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-cyan-300"
              onClick={() => {
                setSelectedWall(null);
                setWallHint("");
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="rounded-lg bg-cyan-300 px-3 py-2 text-sm font-bold text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-100"
              disabled={!isMyTurn || selectedWallResult?.ok !== true}
              onClick={confirmWall}
            >
              Confirm wall
            </button>
          </div>
        )}
      </div>
      <p className="sr-only">
        {isMyTurn
          ? "It is your turn."
          : `It is player ${gameState.currentPlayer + 1}'s turn.`}
      </p>
    </section>
  );
}
