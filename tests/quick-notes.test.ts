import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));

import { cleanQuickNotes, QUICK_NOTES_MAX } from "@/social/quick-notes";

describe("quick responses", () => {
  it("keeps the owner's order, trims, drops blanks and repeated ids", () => {
    const out = cleanQuickNotes([
      { id: "a", title: "  Corte  ", text: " Corte o silêncio do começo " },
      { id: "b", title: "", text: "sem título" },
      { id: "a", title: "Legenda", text: "Legenda maior" },
      { title: "Zoom", text: "Zoom no rosto na piada" },
    ]);
    expect(out.map((n) => n.title)).toEqual(["Corte", "Legenda", "Zoom"]);
    expect(out[0]).toEqual({ id: "a", title: "Corte", text: "Corte o silêncio do começo" });
    expect(new Set(out.map((n) => n.id)).size).toBe(3);
  });

  it("caps the list and the lengths", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ title: "t".repeat(80), text: `n${i}` }));
    const out = cleanQuickNotes(many);
    expect(out).toHaveLength(QUICK_NOTES_MAX);
    expect(out[0]!.title).toHaveLength(40);
  });
});
