import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull(),
    gameId: text("game_id").notNull(),
    config: jsonb("config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status", {
      enum: ["waiting", "playing", "finished"],
    })
      .notNull()
      .default("waiting"),
    state: jsonb("state").$type<unknown | null>(),
    version: integer("version").notNull().default(0),
    currentPlayer: integer("current_player"),
    deadline: timestamp("deadline", { withTimezone: true, mode: "date" }),
    hostSeat: integer("host_seat"),
    isPublic: boolean("is_public").notNull().default(true),
    autoStart: boolean("auto_start").notNull().default(false),
    maxPlayers: integer("max_players").notNull(),
    turnTimeMs: integer("turn_time_ms").notNull().default(60_000),
    timeoutStreak: integer("timeout_streak").notNull().default(0),
    winnerSeat: integer("winner_seat"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("rooms_code_unique").on(table.code),
    index("rooms_lobby_idx").on(table.isPublic, table.status, table.updatedAt),
  ],
);

export const players = pgTable(
  "players",
  {
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    seat: integer("seat").notNull(),
    nickname: text("nickname").notNull(),
    tokenHash: text("token_hash").notNull(),
    lastSeen: timestamp("last_seen", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("players_room_seat_unique").on(table.roomId, table.seat),
    index("players_last_seen_idx").on(table.lastSeen),
  ],
);
