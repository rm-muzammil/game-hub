import "server-only";

import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

let database: AppDatabase | null = null;
let testDatabase: AppDatabase | null = null;

export function getDatabase(): AppDatabase {
  if (process.env.NODE_ENV === "test" && testDatabase !== null) {
    return testDatabase;
  }
  if (database !== null) {
    return database;
  }
  const connectionString = process.env.DATABASE_URL;
  if (connectionString === undefined || connectionString.length === 0) {
    throw new Error("DATABASE_URL must be set to access room data.");
  }
  database = drizzle(neon(connectionString), { schema });
  return database;
}

export function setTestDatabase(databaseForTests: AppDatabase | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Test database injection is only available in tests.");
  }
  testDatabase = databaseForTests;
}

export { schema };
