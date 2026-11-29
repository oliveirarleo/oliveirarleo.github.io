/**
 * Seeds the local development database with demo authors and wishes.
 *
 * Run with `just seed` (loads .env and .dev.env). It is safe to re-run: a name
 * that already has wishes is skipped, along with its wishes.
 */
import { eq } from "drizzle-orm";
import { loadConfig } from "../server/config.ts";
import { createDatabase } from "../server/database.ts";
import { wishes } from "../server/schema.ts";
import { createWishlist } from "../server/wishes/wishlist.ts";

interface Seed {
  author: string;
  wishes: { name: string; link: string }[];
}

const seeds: Seed[] = [
  {
    author: "Leonardo",
    wishes: [
      { name: "A really good book", link: "https://www.goodreads.com" },
      { name: "Mechanical keyboard", link: "https://www.keychron.com" },
      { name: "Espresso grinder", link: "https://www.amazon.com" },
    ],
  },
  {
    author: "Ana",
    wishes: [
      { name: "Watercolour set", link: "https://www.amazon.com" },
      { name: "Concert tickets", link: "https://www.ticketmaster.com" },
    ],
  },
  {
    author: "Charlie",
    wishes: [
      { name: "Hiking boots", link: "https://www.rei.com" },
      { name: "Board game night", link: "https://boardgamegeek.com" },
      { name: "Vinyl record", link: "https://www.discogs.com" },
    ],
  },
];

const config = loadConfig(process.env);
if (config.NODE_ENV === "production") {
  throw new Error("Refusing to seed demo data in production.");
}

const { db, client } = createDatabase(config.DATABASE_PATH);
// Seeding is trusted bulk data, so it gets generous limits and no Turnstile.
const wishlist = createWishlist({
  db,
  limits: { add: 1000, globalWrite: 1000 },
});

const created: Seed[] = [];
const skipped: Seed[] = [];

try {
  for (const seed of seeds) {
    const [existing] = await db
      .select({ id: wishes.id })
      .from(wishes)
      .where(eq(wishes.author, seed.author))
      .limit(1);
    if (existing) {
      skipped.push(seed);
      continue;
    }

    for (const wish of seed.wishes) {
      const result = await wishlist.add(
        { author: seed.author, ...wish, turnstileToken: "" },
        { clientKey: "seed" },
      );
      if (!result.ok) {
        throw new Error(`Could not seed ${seed.author}: ${result.message}`);
      }
    }
    created.push(seed);
  }
} finally {
  client.close();
}

const wishCount = (seed: Seed) => seed.wishes.length;

console.log(`Database: ${config.DATABASE_PATH}`);
for (const seed of created) {
  console.log(
    `+ ${seed.author.padEnd(9)} ${String(wishCount(seed)).padStart(2)} wishes`,
  );
}
for (const seed of skipped) {
  console.log(`= ${seed.author.padEnd(9)} already exists, skipped`);
}
console.log(
  created.length > 0
    ? `Seeded ${created.reduce((total, seed) => total + wishCount(seed), 0)} wishes.`
    : "Nothing to seed.",
);
