import type { Wish } from "../../../shared/wish.ts";

/** The Wishes written under one Author name, in the order they were added. */
export interface AuthorGroup {
  author: string;
  wishIds: string[];
}

/**
 * A stable view of the list. Rows are addressed by id so polling a new Wish
 * object does not remount a row and collapse its open options panel.
 */
export interface AuthorIndex {
  authors: string[];
  groupFor: (author: string) => AuthorGroup;
  wishFor: (id: string) => Wish;
}

/**
 * Groups Wishes by the display name typed on the form. Names are not
 * accounts, so two people who use the same name share a card.
 */
export function groupByAuthor(wishes: Wish[]): AuthorIndex {
  const byAuthor = new Map<string, AuthorGroup>();
  const byId = new Map<string, Wish>();
  const authors: string[] = [];

  for (const wish of wishes) {
    byId.set(wish.id, wish);
    let group = byAuthor.get(wish.author);
    if (!group) {
      group = { author: wish.author, wishIds: [] };
      byAuthor.set(wish.author, group);
      authors.push(wish.author);
    }
    group.wishIds.push(wish.id);
  }

  return {
    authors,
    groupFor: (author) => {
      const group = byAuthor.get(author);
      if (!group) throw new Error(`Unknown author: ${author}`);
      return group;
    },
    wishFor: (id) => {
      const wish = byId.get(id);
      if (!wish) throw new Error(`Unknown wish: ${id}`);
      return wish;
    },
  };
}
