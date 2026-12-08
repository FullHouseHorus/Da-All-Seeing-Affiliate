/**
 * Vercel serverless entry point for the Da-All-Seeing-Affiliate API.
 *
 * Why this file exists: the repo is a long-running Express/MongoDB server
 * (app.listen + an hourly node-schedule job) with no frontend and no
 * `api/` directory, so Vercel's build found nothing to serve and every
 * deployment failed with "No Output Directory named 'public' found".
 * This entry wraps the existing Express app (src/index.ts already exports
 * it and only starts a server when run as `node dist/index.js`) as a
 * single serverless function, and vercel.json rewrites every route to it.
 *
 * What runs here and what doesn't:
 * - Runs: every API route — links, commissions, the sale webhook, manual
 *   Cash App payouts. The money path is unchanged; this file only adapts
 *   how the app is hosted.
 * - Does NOT run: the hourly social-media scheduler (node-schedule needs
 *   a persistent process; serverless functions are ephemeral). That
 *   feature is untested and needs real Facebook/Instagram tokens, so
 *   nothing is lost today. /health and /scheduler/status still answer.
 * - Never calls app.listen() or process.exit(): a failed DB connection
 *   must not kill the function. Requests that need the database get a
 *   clear 503 instead; /health answers without a database.
 */
import mongoose from "mongoose";
import app from "../src/index";

// Cached connection promise, shared across warm invocations of this
// function so each request doesn't pay for a fresh MongoDB handshake.
let connectionPromise: Promise<typeof mongoose> | null = null;

function connectDB(): Promise<typeof mongoose> {
  if (!connectionPromise) {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      return Promise.reject(
        new Error(
          "MONGODB_URI is not set. Add it in the Vercel project: Settings → Environment Variables."
        )
      );
    }
    connectionPromise = mongoose.connect(uri).catch((err) => {
      // Let a later invocation retry instead of caching a dead promise.
      connectionPromise = null;
      throw err;
    });
  }
  return connectionPromise;
}

export default async function handler(req: any, res: any) {
  const path = typeof req.url === "string" ? req.url.split("?")[0] : "";

  // /health needs no database, so it answers even before env vars exist.
  if (path === "/health") {
    return (app as any)(req, res);
  }

  try {
    await connectDB();
  } catch (err) {
    console.error("MongoDB connection failed:", err);
    // Raw Node response methods (writeHead/end) on purpose: Vercel's
    // response object supports them, and so does a plain http server —
    // Express-style res.status().json() does not exist on a raw response.
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error:
          "Database unavailable. Set MONGODB_URI (plus JWT_SECRET and SALE_WEBHOOK_SECRET) in the Vercel project environment variables.",
      })
    );
    return;
  }

  return (app as any)(req, res);
}
