import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Route } from "@playwright/test";

interface MockPlayer {
  readonly sessionId: string;
  readonly seat: number;
  readonly nickname: string;
  readonly host: boolean;
  lastSeen: number;
}

interface MockWallRushState {
  readonly config: {
    readonly boardSize: number;
    readonly wallCount: number;
    readonly goalMode: "opposite-edge";
  };
  players: { position: { row: number; col: number }; wallsRemaining: number }[];
  readonly walls: [];
  currentPlayer: number;
}

function createRoomApiMock() {
  const tokens = new Map<string, number>();
  const players: MockPlayer[] = [];
  let version = 0;
  let status: "waiting" | "playing" | "finished" = "waiting";
  let currentPlayer: number | null = null;
  const winner: number | null = null;
  let deadline: number | null = null;
  let state: MockWallRushState | null = null;
  const code = "ABCDE";
  const id = "test-room-id";

  return async function handleRoomApi(route: Route): Promise<void> {
    function snapshot() {
      const presenceVersion = players.reduce(
        (latest, player) => Math.max(latest, player.lastSeen),
        0,
      );
      return {
        id,
        code,
        gameId: "wall-rush",
        config: { goalMode: "opposite-edge" },
        maxPlayers: 2,
        version,
        presenceVersion,
        autoStart: false,
        status,
        state,
        currentPlayer,
        deadline,
        hostSeat: 0,
        winner,
        players: players.map((player) => ({
          ...player,
          connected: Date.now() - player.lastSeen <= 15_000,
        })),
      };
    }

    async function respond(
      statusCode: number,
      payload?: unknown,
    ): Promise<void> {
      await route.fulfill({
        status: statusCode,
        contentType: "application/json",
        body: payload === undefined ? "" : JSON.stringify(payload),
      });
    }

    const request = route.request();
    const url = new URL(request.url());
    const segments = url.pathname.split("/").filter(Boolean);

    if (url.pathname === "/api/lobby" && request.method() === "GET") {
      await respond(200, {
        rooms:
          status === "waiting"
            ? [
                {
                  id,
                  code,
                  gameId: "wall-rush",
                  hostName: players[0]?.nickname ?? "Host",
                  players: players.length,
                  maxPlayers: 2,
                  status,
                },
              ]
            : [],
        onlinePlayers: players.length,
        recentPlayers: players.map((player) => player.nickname),
      });
      return;
    }

    if (url.pathname === "/api/rooms" && request.method() === "POST") {
      const body = request.postDataJSON() as { nickname: string };
      const token = "host-seat-token-for-playwright-test";
      tokens.set(token, 0);
      players.push({
        sessionId: "seat-0",
        seat: 0,
        nickname: body.nickname,
        host: true,
        lastSeen: Date.now(),
      });
      await respond(201, {
        room: snapshot(),
        seatToken: token,
        seat: 0,
      });
      return;
    }

    if (
      segments[0] !== "api" ||
      segments[1] !== "rooms" ||
      segments[2] !== code
    ) {
      await respond(404, { error: "Not found." });
      return;
    }

    const token = request.headers()["x-seat-token"];
    const seat = token === undefined ? undefined : tokens.get(token);
    if (segments[3] === "join" && request.method() === "POST") {
      if (seat !== undefined) {
        players[seat]!.lastSeen = Date.now();
        await respond(200, { room: snapshot(), seat });
        return;
      }
      if (players.length >= 2 || status !== "waiting") {
        await respond(409, { error: "This room is full." });
        return;
      }
      const body = request.postDataJSON() as { nickname: string };
      const guestToken = "guest-seat-token-for-playwright-test";
      tokens.set(guestToken, 1);
      players.push({
        sessionId: "seat-1",
        seat: 1,
        nickname: body.nickname,
        host: false,
        lastSeen: Date.now(),
      });
      version += 1;
      await respond(201, { room: snapshot(), seatToken: guestToken, seat: 1 });
      return;
    }

    if (seat === undefined) {
      await respond(401, { error: "A valid seat token is required." });
      return;
    }
    players[seat]!.lastSeen = Date.now();

    if (request.method() === "GET") {
      if (
        Number(url.searchParams.get("since")) === version &&
        Number(url.searchParams.get("presence")) === snapshot().presenceVersion
      ) {
        await respond(304);
      } else {
        await respond(200, snapshot());
      }
      return;
    }

    const body = request.postDataJSON() as {
      version: number;
      move?: { type: "move"; to: { row: number; col: number } };
    };
    if (body.version !== version) {
      await respond(409, {
        error: "Room state changed.",
        latest: snapshot(),
      });
      return;
    }

    if (segments[3] === "start" && request.method() === "POST") {
      if (seat !== 0) {
        await respond(403, { error: "Only the host can start the game." });
        return;
      }
      status = "playing";
      state = {
        config: {
          boardSize: 9,
          wallCount: 10,
          goalMode: "opposite-edge",
        },
        players: [
          { position: { row: 0, col: 4 }, wallsRemaining: 10 },
          { position: { row: 8, col: 4 }, wallsRemaining: 10 },
        ],
        walls: [],
        currentPlayer: 0,
      };
      currentPlayer = 0;
      deadline = Date.now() + 60_000;
      version += 1;
      await respond(200, snapshot());
      return;
    }

    if (segments[3] === "move" && request.method() === "POST") {
      if (status !== "playing" || currentPlayer !== seat || state === null) {
        await respond(400, { error: "It is not this player's turn." });
        return;
      }
      if (body.move?.type !== "move") {
        await respond(400, { error: "Invalid move." });
        return;
      }
      state.players[seat] = {
        ...state.players[seat]!,
        position: body.move.to,
      };
      state.currentPlayer = (seat + 1) % state.players.length;
      currentPlayer = state.currentPlayer;
      deadline = Date.now() + 60_000;
      version += 1;
      await respond(200, snapshot());
      return;
    }

    if (segments[3] === "leave" && request.method() === "POST") {
      players[seat]!.lastSeen = Date.now() - 3_600_000;
      await respond(200, { status: "left" });
      return;
    }

    await respond(404, { error: "Not found." });
  };
}

test("two players create, join, start, and make a WallRush move", async ({
  browser,
}) => {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  const hostPage = await hostContext.newPage();
  const guestPage = await guestContext.newPage();
  const roomApiMock = createRoomApiMock();
  await hostContext.route("**/api/**", roomApiMock);
  await guestContext.route("**/api/**", roomApiMock);

  try {
    await hostPage.goto("/");
    await hostPage.getByLabel("Guest nickname").fill("Host");
    await hostPage.getByRole("button", { name: "Create room" }).click();
    await expect(
      hostPage.getByRole("heading", { name: "Waiting room" }),
    ).toBeVisible({ timeout: 20_000 });

    const roomCode = new URL(hostPage.url()).pathname.split("/").at(-1);
    expect(roomCode).toMatch(/^[A-HJKMNP-Z2-9]{5}$/);

    await guestPage.goto("/");
    await guestPage.getByLabel("Guest nickname").fill("Guest");
    await guestPage.getByLabel("Room code").fill(roomCode ?? "");
    await guestPage.getByRole("button", { name: "Join by code" }).click();
    await expect(
      guestPage.getByRole("heading", { name: "Waiting room" }),
    ).toBeVisible({ timeout: 20_000 });

    const startButton = hostPage.getByRole("button", { name: "Start game" });
    await expect(startButton).toBeEnabled({ timeout: 10_000 });
    await startButton.click();
    const moveButton = hostPage.getByRole("button", {
      name: "Move pawn to row 2 column 5",
    });
    await expect(moveButton).toBeVisible({ timeout: 10_000 });
    await moveButton.click();

    await expect(hostPage.getByText("Guest's turn")).toBeVisible();
    await expect(
      guestPage.getByRole("button", {
        name: "Move pawn to row 8 column 5",
      }),
    ).toBeVisible({ timeout: 10_000 });
  } finally {
    await Promise.all([hostContext.close(), guestContext.close()]);
  }
});

test("captures responsive WallRush boards at mobile and desktop sizes", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 360, height: 640 },
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.localStorage.setItem("game-hub-nickname", "Screenshot guest");
  });

  const now = Date.now();
  const snapshot = {
    id: "screenshot-room",
    code: "SHADE",
    gameId: "wall-rush",
    config: { goalMode: "center" },
    maxPlayers: 4,
    version: 1,
    presenceVersion: now,
    autoStart: false,
    status: "playing",
    state: {
      config: { boardSize: 9, wallCount: 5, goalMode: "center" },
      players: [
        { position: { row: 1, col: 1 }, wallsRemaining: 3 },
        { position: { row: 1, col: 7 }, wallsRemaining: 4 },
        { position: { row: 7, col: 7 }, wallsRemaining: 2 },
        { position: { row: 7, col: 1 }, wallsRemaining: 5 },
      ],
      walls: [
        { row: 2, col: 2, orientation: "horizontal" },
        { row: 4, col: 5, orientation: "vertical" },
        { row: 6, col: 3, orientation: "horizontal" },
      ],
      currentPlayer: 0,
    },
    currentPlayer: 0,
    deadline: now + 60_000,
    hostSeat: 0,
    winner: null,
    players: [0, 1, 2, 3].map((seat) => ({
      sessionId: `seat-${seat}`,
      seat,
      nickname: `Player ${seat + 1}`,
      host: seat === 0,
      connected: true,
      lastSeen: now,
    })),
  };
  let submittedMove: unknown = null;

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      url.pathname === "/api/rooms/SHADE/join" &&
      request.method() === "POST"
    ) {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          room: snapshot,
          seatToken: "screenshot-seat-token",
          seat: 0,
        }),
      });
      return;
    }
    if (url.pathname === "/api/rooms/SHADE" && request.method() === "GET") {
      await route.fulfill({ status: 304, body: "" });
      return;
    }
    if (
      url.pathname === "/api/rooms/SHADE/move" &&
      request.method() === "POST"
    ) {
      submittedMove = request.postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(snapshot),
      });
      return;
    }
    await route.fulfill({
      status: 404,
      contentType: "application/json",
      body: JSON.stringify({ error: "Not found." }),
    });
  });

  const screenshotDirectory = join(
    process.cwd(),
    "test-results",
    "screenshots",
  );
  mkdirSync(screenshotDirectory, { recursive: true });

  try {
    await page.goto("/room/SHADE");
    await expect(
      page.getByRole("group", { name: "9 by 9 WallRush board" }),
    ).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Wall", exact: true }).click();
    const wallSlot = page.getByRole("button", {
      name: "Place horizontal wall at row 1 column 1",
    });
    const hitArea = await wallSlot.boundingBox();
    expect(hitArea?.width).toBeGreaterThanOrEqual(24);
    expect(hitArea?.height).toBeGreaterThanOrEqual(24);
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await page.addStyleTag({
      content: "nextjs-portal { display: none !important; }",
    });
    const board = page.getByRole("group", {
      name: "9 by 9 WallRush board",
    });
    await board.scrollIntoViewIfNeeded();

    const mobileCapture = await page.screenshot({
      path: join(screenshotDirectory, "wallrush-360x640.png"),
    });
    expect(mobileCapture.readUInt32BE(16)).toBe(360);
    expect(mobileCapture.readUInt32BE(20)).toBe(640);
    await page.getByRole("button", { name: "Wall", exact: true }).click();
    const stack = page.getByRole("button", {
      name: /Drag a wall onto the board/,
    });
    const dropSlot = page.getByRole("button", {
      name: "Place horizontal wall at row 4 column 4",
    });
    const moveRequest = page.waitForRequest(
      (request) =>
        request.url().endsWith("/api/rooms/SHADE/move") &&
        request.method() === "POST",
    );
    await stack.dragTo(dropSlot);
    await moveRequest;
    expect(submittedMove).toMatchObject({
      move: { type: "wall", orientation: "horizontal" },
    });

    await page.getByRole("button", { name: "Move", exact: true }).click();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect
      .poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight]))
      .toEqual([1024, 768]);
    await board.scrollIntoViewIfNeeded();
    const desktopCapture = await page.screenshot({
      path: join(screenshotDirectory, "wallrush-1024x768.png"),
    });
    expect(desktopCapture.readUInt32BE(16)).toBe(1024);
    expect(desktopCapture.readUInt32BE(20)).toBe(768);
  } finally {
    await context.close();
  }
});
