import { randomUUID } from "node:crypto";
import { asc, count, eq } from "drizzle-orm";
import type { WishlistDatabase } from "../database.ts";
import { wishes } from "../schema.ts";

export const WISH_LIMIT = 100;

export interface WishRecord {
  id: string;
  author: string;
  name: string;
  link: string;
  createdAt: string;
  updatedAt: string | null;
}

export class WishLimitReached extends Error {}

export function createWishlistRepository(db: WishlistDatabase) {
  return {
    async listWishes(limit: number, offset: number): Promise<WishRecord[]> {
      return db
        .select()
        .from(wishes)
        .orderBy(asc(wishes.createdAt), asc(wishes.id))
        .limit(limit)
        .offset(offset);
    },

    async findWish(id: string): Promise<WishRecord | null> {
      const [wish] = await db
        .select()
        .from(wishes)
        .where(eq(wishes.id, id))
        .limit(1);
      return wish ?? null;
    },

    /**
     * Inserts a wish only while the list is under WISH_LIMIT. The count and
     * insert run in one transaction so concurrent posts cannot exceed the cap.
     */
    async addWishWithinLimit(input: {
      author: string;
      name: string;
      link: string;
    }): Promise<WishRecord> {
      const id = randomUUID();
      const createdAt = new Date().toISOString();
      // node:sqlite is synchronous, so the transaction body must be too.
      db.transaction((tx) => {
        const total =
          tx.select({ total: count() }).from(wishes).get()?.total ?? 0;
        if (total >= WISH_LIMIT) throw new WishLimitReached();
        tx.insert(wishes)
          .values({ id, ...input, createdAt })
          .run();
      });
      return { id, ...input, createdAt, updatedAt: null };
    },

    /** Edits are open: any wish can be changed by anyone. */
    async updateWish(id: string, input: { name: string; link: string }) {
      const updated = await db
        .update(wishes)
        .set({ ...input, updatedAt: new Date().toISOString() })
        .where(eq(wishes.id, id))
        .returning({ id: wishes.id });
      return updated.length > 0;
    },

    async deleteWish(id: string) {
      const deleted = await db
        .delete(wishes)
        .where(eq(wishes.id, id))
        .returning({ id: wishes.id });
      return deleted.length > 0;
    },
  };
}

export type WishlistRepository = ReturnType<typeof createWishlistRepository>;
