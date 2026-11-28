/**
 * Clears all wishlist data from the local development database.
 *
 * Removes every wish and leaves the schema in place so `just seed` can
 * repopulate it. Refuses to run in production.
 */
import { loadConfig } from "../server/config.ts";
import { createDatabase } from "../server/database.ts";

const config = loadConfig(process.env);
if (config.NODE_ENV === "production") {
  throw new Error("Refusing to clear the wishlist database in production.");
}

const { client } = createDatabase(config.DATABASE_PATH);

try {
  const wishesBefore = (
    client.prepare("select count(*) as total from wishes").get() as {
      total: number;
    }
  ).total;

  client.exec("delete from wishes");

  console.log(`Database: ${config.DATABASE_PATH}`);
  console.log(
    `Removed ${wishesBefore} wishes. Run \`just seed\` to repopulate.`,
  );
} finally {
  client.close();
}
