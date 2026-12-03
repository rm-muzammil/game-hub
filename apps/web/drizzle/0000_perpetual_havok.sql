CREATE TABLE "players" (
	"room_id" uuid NOT NULL,
	"seat" integer NOT NULL,
	"nickname" text NOT NULL,
	"token_hash" text NOT NULL,
	"last_seen" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"game_id" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"state" jsonb,
	"version" integer DEFAULT 0 NOT NULL,
	"current_player" integer,
	"deadline" timestamp with time zone,
	"host_seat" integer,
	"is_public" boolean DEFAULT true NOT NULL,
	"max_players" integer NOT NULL,
	"turn_time_ms" integer DEFAULT 60000 NOT NULL,
	"timeout_streak" integer DEFAULT 0 NOT NULL,
	"winner_seat" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "players_room_seat_unique" ON "players" USING btree ("room_id","seat");--> statement-breakpoint
CREATE INDEX "players_last_seen_idx" ON "players" USING btree ("last_seen");--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_code_unique" ON "rooms" USING btree ("code");--> statement-breakpoint
CREATE INDEX "rooms_lobby_idx" ON "rooms" USING btree ("is_public","status","updated_at");