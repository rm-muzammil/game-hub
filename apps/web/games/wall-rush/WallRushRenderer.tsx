"use client";

import {
  type Position,
  type WallOrientation,
  type WallRushMove,
  type WallRushState,
} from "@game-hub/engine";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import type { GameRendererProps } from "../../lib/game-registry";
import {
  boardExtent,
  boardPadding,
  boardViewSize,
  cellCenter,
  cellRect,
  gutter,
  wallCenter,
  wallRect,
} from "./board-layout";
import {
  engineToView,
  engineWallToView,
  rotationForSeat,
  viewToEngine,
  viewWallToEngine,
} from "./coordinate-transform";
import {
  getLegalPawnMoves,
  selectWall,
  shortWallReason,
  wallPlacementResult,
  type SelectedWall,
} from "./selection";

const PLAYER_COLORS = ["#f3b84b", "#45a4d5", "#a57be8", "#24b8a5"] as const;
const DEFAULT_BOARD_SIZE = 9;
const SLOT_HIT_SIZE = 72;

interface LooseWallRushState {
  config: { boardSize: number; goalMode: "opposite-edge" | "center" };
  players: { position: Position; wallsRemaining: number }[];
  walls: { row: number; col: number; orientation: WallOrientation }[];
  currentPlayer: number;
}

interface WallPreview {
  readonly wall: SelectedWall;
  readonly ok: boolean;
  readonly reason: string | null;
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

function WallShape({
  wall,
  fill,
  opacity = 1,
}: {
  readonly wall: SelectedWall;
  readonly fill: string;
  readonly opacity?: number;
}) {
  const rect = wallRect(wall);
  return (
    <rect
      {...rect}
      rx={gutter / 2}
      fill={fill}
      opacity={opacity}
      pointerEvents="none"
    />
  );
}

function wallReason(result: ReturnType<typeof wallPlacementResult>): string {
  return result.ok ? "" : shortWallReason(result.reason);
}

function isPendingWall(value: unknown, wall: SelectedWall): boolean {
  if (value === null || typeof value !== "object" || !("type" in value)) {
    return false;
  }
  return (
    value.type === "wall" &&
    "row" in value &&
    value.row === wall.row &&
    "col" in value &&
    value.col === wall.col &&
    "orientation" in value &&
    value.orientation === wall.orientation
  );
}

export function WallRushRenderer({
  state: rawState,
  mySeat,
  isMyTurn,
  isMovePending = false,
  pendingMove,
  onMove,
}: GameRendererProps) {
  const state = isWallRushState(rawState) ? rawState : null;
  const [mode, setMode] = useState<"move" | "wall">("move");
  const [orientation, setOrientation] = useState<WallOrientation>("horizontal");
  const [selectedWall, setSelectedWall] = useState<SelectedWall | null>(null);
  const [dragPreview, setDragPreview] = useState<WallPreview | null>(null);
  const [wallHint, setWallHint] = useState("");
  const [confirmBeforePlace, setConfirmBeforePlace] = useState(false);
  const previousPositions = useRef<readonly Position[]>([]);
  const boardRef = useRef<SVGSVGElement>(null);
  const dragPointerId = useRef<number | null>(null);
  const [lastMove, setLastMove] = useState<Position | null>(null);

  useEffect(() => {
    setConfirmBeforePlace(window.matchMedia("(pointer: coarse)").matches);
  }, []);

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
  const viewSize = boardViewSize(boardSize);
  const extent = boardExtent(boardSize);
  const rotation = rotationForSeat(mySeat, gameState.players.length);
  const canAct = isMyTurn && !isMovePending;
  const legalMoves = canAct ? getLegalPawnMoves(gameState, mySeat) : [];
  const selectedWallResult =
    selectedWall === null
      ? null
      : wallPlacementResult(gameState, mySeat, selectedWall);
  const selectedViewWall =
    selectedWall === null
      ? null
      : engineWallToView(selectedWall, boardSize, rotation);
  const myWalls = gameState.players[mySeat]?.wallsRemaining ?? 0;

  function chooseMode(nextMode: "move" | "wall"): void {
    setMode(nextMode);
    setSelectedWall(null);
    setDragPreview(null);
    setWallHint("");
  }

  function setViewOrientation(nextOrientation: WallOrientation): void {
    setOrientation(nextOrientation);
    if (selectedViewWall !== null) {
      const next = viewWallToEngine(
        { ...selectedViewWall, orientation: nextOrientation },
        boardSize,
        rotation,
      );
      setSelectedWall(next);
      const result = wallPlacementResult(gameState, mySeat, next);
      setWallHint(result.ok ? "Wall can be placed here." : wallReason(result));
    }
  }

  function chooseWall(viewRow: number, viewCol: number): void {
    const candidateView = { row: viewRow, col: viewCol, orientation };
    const selectedView = selectedWall === null ? null : selectedViewWall;
    const nextView = selectWall(
      selectedView,
      viewRow,
      viewCol,
      candidateView.orientation,
    );
    setOrientation(nextView.orientation);
    const next = viewWallToEngine(nextView, boardSize, rotation);
    setSelectedWall(next);
    const result = wallPlacementResult(gameState, mySeat, next);
    setWallHint(result.ok ? "Wall can be placed here." : wallReason(result));
  }

  function confirmWall(): void {
    if (selectedWall !== null && selectedWallResult?.ok === true && canAct) {
      const move: WallRushMove = { type: "wall", ...selectedWall };
      onMove(move);
      setSelectedWall(null);
      setDragPreview(null);
      setWallHint("");
      setMode("move");
    }
  }

  function nearestWall(point: { readonly x: number; readonly y: number }) {
    if (
      point.x < boardPadding ||
      point.y < boardPadding ||
      point.x > boardPadding + extent ||
      point.y > boardPadding + extent
    ) {
      return null;
    }
    let nearest: {
      readonly wall: SelectedWall;
      readonly distance: number;
    } | null = null;
    for (let row = 0; row < boardSize - 1; row += 1) {
      for (let col = 0; col < boardSize - 1; col += 1) {
        const otherOrientation: WallOrientation =
          orientation === "horizontal" ? "vertical" : "horizontal";
        for (const viewOrientation of [orientation, otherOrientation]) {
          const wall = viewWallToEngine(
            { row, col, orientation: viewOrientation },
            boardSize,
            rotation,
          );
          const center = wallCenter({ row, col, orientation: viewOrientation });
          const distance = Math.hypot(point.x - center.x, point.y - center.y);
          if (nearest === null || distance < nearest.distance) {
            nearest = { wall, distance };
          }
        }
      }
    }
    if (nearest === null || nearest.distance > SLOT_HIT_SIZE * 1.8) {
      return null;
    }
    const result = wallPlacementResult(gameState, mySeat, nearest.wall);
    return {
      wall: nearest.wall,
      ok: result.ok,
      reason: result.ok ? null : shortWallReason(result.reason),
    } satisfies WallPreview;
  }

  function pointerBoardPoint(event: PointerEvent<HTMLButtonElement>) {
    const board = boardRef.current;
    if (board === null) {
      return null;
    }
    const bounds = board.getBoundingClientRect();
    if (bounds.width === 0) {
      return null;
    }
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * viewSize,
      y:
        ((event.clientY - bounds.top) / bounds.height) * viewSize -
        (event.pointerType === "touch" ? (48 / bounds.height) * viewSize : 0),
    };
  }

  function updateDrag(event: PointerEvent<HTMLButtonElement>): void {
    if (dragPointerId.current !== event.pointerId || !canAct) {
      return;
    }
    const point = pointerBoardPoint(event);
    const preview = point === null ? null : nearestWall(point);
    setDragPreview(preview);
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>): void {
    if (!canAct || myWalls < 1) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragPointerId.current = event.pointerId;
    setMode("wall");
    setSelectedWall(null);
    setWallHint("");
    updateDrag(event);
  }

  function finishDrag(
    event: PointerEvent<HTMLButtonElement>,
    cancelled = false,
  ): void {
    if (dragPointerId.current !== event.pointerId) {
      return;
    }
    dragPointerId.current = null;
    const point = cancelled ? null : pointerBoardPoint(event);
    const preview = point === null ? null : nearestWall(point);
    setDragPreview(null);
    if (preview === null) {
      setWallHint(cancelled ? "" : "Release over the board to place a wall.");
      return;
    }
    if (!preview.ok) {
      setWallHint(preview.reason ?? "That wall cannot be placed.");
      return;
    }
    if (confirmBeforePlace) {
      setSelectedWall(preview.wall);
      setWallHint("Wall previewed. Confirm or cancel placement.");
      return;
    }
    onMove({ type: "wall", ...preview.wall });
    setMode("move");
    setWallHint("");
  }

  function startPawnMove(to: Position): void {
    onMove({ type: "move", to });
    setSelectedWall(null);
    setDragPreview(null);
  }

  const dragViewWall =
    dragPreview === null
      ? null
      : engineWallToView(dragPreview.wall, boardSize, rotation);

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
            disabled={!canAct}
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
            disabled={!canAct || myWalls === 0}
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
                disabled={!canAct}
                onClick={() => setViewOrientation(value)}
              >
                {value}
              </button>
            ))}
          </div>
        )}
      </div>
      {isMovePending && (
        <p
          className="mb-2 text-right text-xs font-semibold text-cyan-100/70"
          role="status"
          aria-live="polite"
        >
          Sending move…
        </p>
      )}

      <div className="flex flex-col items-center gap-3 md:flex-row md:items-end md:justify-center md:gap-4">
        <div className="w-full max-w-[620px] overflow-hidden rounded-2xl border border-white/10 bg-slate-900 p-1 shadow-2xl shadow-black/30 sm:p-2">
          <svg
            ref={boardRef}
            className="block h-auto w-full touch-none"
            viewBox={`0 0 ${viewSize} ${viewSize}`}
            role="group"
            aria-label={`${boardSize} by ${boardSize} WallRush board`}
          >
            <rect
              x={0}
              y={0}
              width={viewSize}
              height={viewSize}
              rx="24"
              fill="#0b1220"
              aria-hidden="true"
            />

            {Array.from({ length: boardSize }, (_, row) =>
              Array.from({ length: boardSize }, (_, col) => {
                const engineCell = viewToEngine(
                  { row, col },
                  boardSize,
                  rotation,
                );
                const rect = cellRect(row, col);
                const centerMode = gameState.config.goalMode === "center";
                const isCenter =
                  centerMode &&
                  engineCell.row === Math.floor(boardSize / 2) &&
                  engineCell.col === Math.floor(boardSize / 2);
                const goalSeat =
                  !centerMode && engineCell.row === boardSize - 1
                    ? 0
                    : !centerMode && engineCell.row === 0
                      ? 1
                      : null;
                return (
                  <rect
                    key={`cell-${row}-${col}`}
                    {...rect}
                    rx="8"
                    fill={
                      isCenter
                        ? "#a57be8"
                        : goalSeat === null
                          ? "#172235"
                          : playerColor(goalSeat)
                    }
                    opacity={isCenter ? 0.3 : goalSeat === null ? 1 : 0.13}
                    pointerEvents="none"
                  />
                );
              }),
            )}

            {gameState.walls.map((wall, index) => {
              const viewWall = engineWallToView(wall, boardSize, rotation);
              return (
                <WallShape
                  key={`wall-${index}`}
                  wall={viewWall}
                  fill={
                    index === gameState.walls.length - 1 ? "#c4b5fd" : "#7c6db1"
                  }
                  opacity={
                    isMovePending && isPendingWall(pendingMove, wall) ? 0.55 : 1
                  }
                />
              );
            })}

            {selectedViewWall !== null && (
              <WallShape
                wall={selectedViewWall}
                fill={selectedWallResult?.ok === true ? "#67e8f9" : "#fb7185"}
                opacity={0.9}
              />
            )}

            {dragViewWall !== null && (
              <WallShape
                wall={dragViewWall}
                fill={dragPreview?.ok === true ? "#4ade80" : "#fb7185"}
                opacity={0.78}
              />
            )}

            {mode === "move" &&
              legalMoves.map(({ to }) => {
                const viewCell = engineToView(to, boardSize, rotation);
                const center = cellCenter(viewCell.row, viewCell.col);
                return (
                  <g
                    key={`move-${to.row}-${to.col}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`Move pawn to row ${to.row + 1} column ${to.col + 1}`}
                    className="cursor-pointer outline-none"
                    onClick={() => startPawnMove(to)}
                    onKeyDown={(event) =>
                      onActivation(event, () => startPawnMove(to))
                    }
                  >
                    <rect
                      x={center.x - SLOT_HIT_SIZE / 2}
                      y={center.y - SLOT_HIT_SIZE / 2}
                      width={SLOT_HIT_SIZE}
                      height={SLOT_HIT_SIZE}
                      fill="transparent"
                      className="focus-visible:stroke-white"
                      strokeWidth="4"
                    />
                    <circle
                      cx={center.x}
                      cy={center.y}
                      r="24"
                      fill="#67e8f9"
                      opacity="0.5"
                      stroke="#a5f3fc"
                      strokeWidth="3"
                      className="transition-opacity duration-200 hover:opacity-90"
                      pointerEvents="none"
                    />
                  </g>
                );
              })}

            {mode === "wall" &&
              canAct &&
              Array.from({ length: boardSize - 1 }, (_, row) =>
                Array.from({ length: boardSize - 1 }, (_, col) => {
                  const viewCandidate = { row, col, orientation };
                  const candidate = viewWallToEngine(
                    viewCandidate,
                    boardSize,
                    rotation,
                  );
                  const validation = wallPlacementResult(
                    gameState,
                    mySeat,
                    candidate,
                  );
                  const center = wallCenter(viewCandidate);
                  const chosen =
                    selectedViewWall?.row === row &&
                    selectedViewWall.col === col &&
                    selectedViewWall.orientation === orientation;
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
                          ? "cursor-pointer outline-none"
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
                      <title>{label}</title>
                      <rect
                        x={center.x - SLOT_HIT_SIZE / 2}
                        y={center.y - SLOT_HIT_SIZE / 2}
                        width={SLOT_HIT_SIZE}
                        height={SLOT_HIT_SIZE}
                        rx="10"
                        fill={chosen ? "#67e8f9" : "#94a3b8"}
                        opacity={chosen ? 0.16 : validation.ok ? 0.05 : 0.025}
                        stroke={chosen ? "#cffafe" : "none"}
                        strokeWidth="3"
                        className="focus-visible:opacity-30"
                      />
                      <circle
                        cx={center.x}
                        cy={center.y}
                        r="8"
                        fill={
                          chosen
                            ? "#67e8f9"
                            : validation.ok
                              ? "#cbd5e1"
                              : "#fb7185"
                        }
                        opacity={chosen ? 0.95 : validation.ok ? 0.55 : 0.4}
                        pointerEvents="none"
                      />
                    </g>
                  );
                }),
              )}

            {lastMove !== null &&
              (() => {
                const viewCell = engineToView(lastMove, boardSize, rotation);
                const center = cellCenter(viewCell.row, viewCell.col);
                return (
                  <circle
                    cx={center.x}
                    cy={center.y}
                    r="34"
                    fill="none"
                    stroke="#f8fafc"
                    strokeWidth="3"
                    strokeDasharray="5 6"
                    opacity={isMovePending ? 0.4 : 0.8}
                    pointerEvents="none"
                  />
                );
              })()}

            {gameState.players.map((player, index) => {
              const viewCell = engineToView(
                player.position,
                boardSize,
                rotation,
              );
              const center = cellCenter(viewCell.row, viewCell.col);
              return (
                <g
                  key={`pawn-${index}`}
                  aria-label={`Player ${index + 1} pawn${index === mySeat ? ", you" : ""}`}
                  pointerEvents="none"
                >
                  <circle
                    cx={center.x}
                    cy={center.y}
                    r="25"
                    fill={playerColor(index)}
                    stroke={index === mySeat ? "#ffffff" : "#0f172a"}
                    strokeWidth={index === mySeat ? 7 : 5}
                    className="transition-[cx,cy] duration-300 ease-out"
                  />
                  <text
                    x={center.x}
                    y={center.y + 7}
                    textAnchor="middle"
                    fontSize="22"
                    fontWeight="800"
                    fill="#0f172a"
                  >
                    {index + 1}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="flex w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-slate-900 px-3 py-2 md:w-24 md:flex-col md:justify-end md:py-3">
          <div className="text-sm font-bold text-white">
            Your walls
            <span className="ml-2 tabular-nums text-cyan-100">{myWalls}</span>
          </div>
          <button
            type="button"
            aria-label={`Drag a wall onto the board. ${myWalls} remaining`}
            title="Drag onto the board, or click for keyboard placement"
            disabled={!canAct || myWalls < 1}
            onClick={() => {
              if (canAct && myWalls > 0) {
                setMode("wall");
                setWallHint("Choose a wall slot, then confirm or cancel.");
              }
            }}
            onPointerDown={startDrag}
            onPointerMove={updateDrag}
            onPointerUp={(event) => finishDrag(event)}
            onPointerCancel={(event) => finishDrag(event, true)}
            className="touch-none select-none rounded-lg border border-violet-200/30 bg-violet-300/10 px-4 py-3 text-xl font-black text-violet-100 hover:bg-violet-300/20 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            <span aria-hidden="true">▰</span>
            <span className="sr-only"> wall stack</span>
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2" aria-label="Remaining walls">
        {gameState.players.map((player, index) => (
          <span
            key={`walls-${index}`}
            className="rounded-full border border-white/10 bg-slate-900 px-3 py-1 text-xs text-slate-200"
          >
            <span className="font-bold" style={{ color: playerColor(index) }}>
              Player {index + 1}
              {index === mySeat ? " (you)" : ""}
            </span>
            : {player.wallsRemaining} walls
          </span>
        ))}
      </div>

      <div className="mt-3 flex min-h-12 flex-wrap items-center justify-between gap-2">
        <p className="min-h-6 text-sm text-slate-300" aria-live="polite">
          {!isMyTurn
            ? "Board input is disabled until your turn."
            : mode === "wall"
              ? wallHint || "Drag a wall or choose a slot to place it."
              : "Tap a highlighted cell to move your pawn. Drag a wall stack to place a wall."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {mode === "wall" && (
            <label className="flex min-h-10 items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={confirmBeforePlace}
                onChange={(event) =>
                  setConfirmBeforePlace(event.target.checked)
                }
                className="size-4 accent-cyan-300"
              />
              Confirm before placing
            </label>
          )}
          {mode === "wall" && (
            <>
              <button
                type="button"
                className="min-h-10 rounded-lg border border-white/15 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-cyan-300"
                onClick={() => {
                  setSelectedWall(null);
                  setDragPreview(null);
                  setWallHint("");
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="min-h-10 rounded-lg bg-cyan-300 px-3 py-2 text-sm font-bold text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-100"
                disabled={!canAct || selectedWallResult?.ok !== true}
                onClick={confirmWall}
              >
                Confirm placement
              </button>
            </>
          )}
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {isMyTurn
          ? "It is your turn."
          : `It is player ${gameState.currentPlayer + 1}'s turn.`}
      </p>
    </section>
  );
}
