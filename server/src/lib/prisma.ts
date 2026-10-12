import "dotenv/config";
import { PrismaClient } from "../../generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * Purpose: Initialize a singleton Prisma ORM client instance with PostgreSQL driver adapter.
 * Called by: API routes and database services across the backend.
 * Data source: Reads DATABASE_URL from environment variables (.env).
 * Awaits: Connection pool managed internally by pg driver adapter.
 * Downstream calls: Connects to remote Supabase PostgreSQL database.
 * Imports that matter:
 *   - PrismaPg from @prisma/adapter-pg: Required in Prisma 7 for SQL driver adapter connection.
 *   - PrismaClient from ../../generated/prisma/client.js: Generated client output specified in schema.prisma.
 */
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL environment variable is not defined");
}

const adapter = new PrismaPg({ connectionString });

export const prisma = new PrismaClient({ adapter });
