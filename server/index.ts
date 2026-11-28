import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { Cause, Effect, Fiber } from "effect";
import * as HttpServer from "effect/http/HttpServer";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createDatabase } from "./database.ts";
import { logger } from "./logger.ts";

const config = loadConfig();
const { db, client } = createDatabase(config.DATABASE_PATH);
const app = createApp(db, {
  allowedOrigin: config.ALLOWED_ORIGIN,
  trustProxy: config.TRUST_PROXY,
  nodeEnv: config.NODE_ENV,
  turnstileSecret: config.TURNSTILE_SECRET,
});

const program = HttpServer.HttpServer.pipe(
  Effect.tap((server) =>
    Effect.sync(() =>
      logger.info(
        { address: HttpServer.formatAddress(server.address) },
        "Wishlist API listening",
      ),
    ),
  ),
  Effect.andThen(HttpServer.serveEffect(app)),
  // Node keeps its listener open; park the main fiber until a signal arrives.
  Effect.andThen(Effect.never),
  Effect.provide(
    NodeHttpServer.layer(() => createServer(), {
      host: config.HOST,
      port: config.PORT,
    }),
  ),
  Effect.catchCause((cause) =>
    Effect.sync(() => {
      logger.error({ err: Cause.pretty(cause) }, "Wishlist API server error");
      process.exitCode = 1;
    }),
  ),
  Effect.scoped,
);

const fiber = Effect.runFork(program);

function shutdown() {
  void Effect.runPromise(Fiber.interrupt(fiber)).finally(() => {
    client.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
