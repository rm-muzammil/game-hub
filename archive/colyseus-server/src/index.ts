import { matchMaker, Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import express from "express";
import { getGame } from "@game-hub/engine";
import { loadConfig, type ServerConfig } from "./config.js";
import { logger } from "./logger.js";
import { createRoomSchema } from "./protocol/messages.js";
import { GameRoom } from "./rooms/GameRoom.js";
import { LobbyRoom } from "./rooms/LobbyRoom.js";
import { roomDirectory } from "./rooms/roomDirectory.js";

export function createGameHubServer(config: ServerConfig = loadConfig()) {
  const server = new Server({
    greet: false,
    transport: new WebSocketTransport({
      beforeUpgrade(request) {
        const origin = request.headers.get("origin");
        if (origin === null || config.allowedOrigins.includes(origin)) {
          return;
        }
        return new Response("Origin is not allowed", { status: 403 });
      },
    }),
    express: (app) => {
      app.use((request, response, next) => {
        const origin = request.headers.origin;
        if (origin !== undefined && !config.allowedOrigins.includes(origin)) {
          response.status(403).json({ error: "Origin is not allowed" });
          return;
        }
        if (origin !== undefined) {
          response.setHeader("Access-Control-Allow-Origin", origin);
          response.setHeader("Vary", "Origin");
          response.setHeader(
            "Access-Control-Allow-Methods",
            "GET,POST,OPTIONS",
          );
          response.setHeader(
            "Access-Control-Allow-Headers",
            "Content-Type,Authorization",
          );
        }
        if (request.method === "OPTIONS") {
          response.sendStatus(204);
          return;
        }
        next();
      });
      app.use(express.json({ limit: "16kb" }));

      app.get("/health", (_request, response) => {
        response.json({ status: "ok" });
      });

      app.post("/rooms", async (request, response) => {
        const parsed = createRoomSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({
            error: parsed.error.issues[0]?.message ?? "Invalid room options",
          });
          return;
        }
        if (getGame(parsed.data.gameId) === undefined) {
          response.status(404).json({ error: "Unknown game id" });
          return;
        }

        try {
          const room = await matchMaker.createRoom("game", parsed.data);
          const entry = roomDirectory.findById(room.roomId);
          if (entry === undefined) {
            throw new Error("Created room is missing from the room directory");
          }
          response.status(201).json({
            roomId: entry.id,
            code: entry.roomCode,
            gameId: entry.gameId,
            maxPlayers: entry.maxPlayers,
          });
        } catch (error) {
          logger.error(
            { err: error, gameId: parsed.data.gameId },
            "room creation failed",
          );
          response.status(500).json({ error: "Room could not be created" });
        }
      });

      app.get("/rooms/code/:code", (request, response) => {
        const code = request.params.code;
        const entry =
          typeof code === "string" ? roomDirectory.findByCode(code) : undefined;
        if (entry === undefined) {
          response.status(404).json({ error: "Room code not found" });
          return;
        }
        response.json({
          roomId: entry.id,
          code: entry.roomCode,
          gameId: entry.gameId,
          maxPlayers: entry.maxPlayers,
        });
      });
    },
  });
  server.define("game", GameRoom);
  server.define("lobby", LobbyRoom);
  return server;
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const config = loadConfig();
  const server = createGameHubServer(config);
  await server.listen(config.port);
  logger.info(
    { port: config.port, allowedOrigins: config.allowedOrigins },
    "server listening",
  );
}
