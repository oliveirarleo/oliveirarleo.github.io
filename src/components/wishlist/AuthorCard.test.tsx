import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vite-plus/test";
import type { Wish } from "../../lib/wishlist-api";
import AuthorCard from "./AuthorCard";
import { groupByAuthor } from "./author-groups";

function wish(overrides: Partial<Wish> = {}): Wish {
  return {
    id: "wish-1",
    author: "Alice",
    name: "A really good book",
    link: "https://example.com/book",
    createdAt: "2026-11-21T10:00:00.000Z",
    updatedAt: null,
    ...overrides,
  };
}

function renderCard(wishes: Wish[]) {
  const index = groupByAuthor(wishes);
  return render(() => (
    <AuthorCard
      group={index.groupFor("Alice")}
      wishFor={index.wishFor}
      removingId={null}
      onRemove={() => {}}
      onEdit={() => {}}
    />
  ));
}

describe("AuthorCard", () => {
  it("shows wishes directly, without a per-author disclosure", () => {
    const { container } = renderCard([wish()]);

    expect(container.querySelector('input[type="checkbox"]')).toBeNull();
    expect(screen.getByRole("heading", { name: "Alice" })).not.toBeNull();
    expect(
      screen.getByRole("link", {
        name: "A really good book (opens in a new tab)",
      }),
    ).not.toBeNull();
  });

  it("keeps every wish in the document", () => {
    renderCard([wish(), wish({ id: "wish-2", name: "Warm socks" })]);

    expect(
      screen.getByRole("link", {
        name: "A really good book (opens in a new tab)",
      }),
    ).not.toBeNull();
    expect(
      screen.getByRole("link", { name: "Warm socks (opens in a new tab)" }),
    ).not.toBeNull();
  });

  it("reveals edit and remove from each wish's options button", () => {
    const { container } = renderCard([wish()]);

    const toggle = screen.getByRole("button", {
      name: "Show options for A really good book",
    });
    const panel = container.querySelector("#wish-options-wish-1");

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(panel?.classList.contains("collapse-open")).toBe(false);

    fireEvent.click(toggle);

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByRole("button", {
        name: "Hide options for A really good book",
      }),
    ).not.toBeNull();
    expect(panel?.classList.contains("collapse-open")).toBe(true);
    expect(screen.getByRole("button", { name: "Edit" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Remove" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Love it: ❤️" })).toBeNull();
  });

  it("offers edit and remove to everyone", () => {
    renderCard([wish()]);

    expect(screen.getByRole("button", { name: "Edit" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Remove" })).not.toBeNull();
  });

  it("keeps the options open after choosing an action", () => {
    renderCard([wish()]);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Show options for A really good book",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    expect(
      screen.getByRole("button", {
        name: "Hide options for A really good book",
      }),
    ).not.toBeNull();
  });
});
