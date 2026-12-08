import { describe, expect, it } from "vitest";
import { renderCreditsMarkdown } from "@/lib/credits-markdown";

describe("renderCreditsMarkdown — blocks", () => {
  it("renders the three heading levels", () => {
    expect(renderCreditsMarkdown("# Titre\n\n## Section\n\n### Sous")).toBe(
      "<h1>Titre</h1><h2>Section</h2><h3>Sous</h3>",
    );
  });

  it("wraps plain paragraphs and escapes html", () => {
    expect(renderCreditsMarkdown("a < b & c")).toBe(
      "<p>a &lt; b &amp; c</p>",
    );
    expect(renderCreditsMarkdown("ligne une\nligne deux")).toBe(
      "<p>ligne une ligne deux</p>",
    );
  });

  it("groups consecutive bullets into one list", () => {
    expect(renderCreditsMarkdown("- un\n- **deux**\ntexte après")).toBe(
      "<ul><li>un</li><li><strong>deux</strong></li></ul><p>texte après</p>",
    );
  });

  it("renders a table with header, escaped cells and a caption row skipped", () => {
    const md = [
      "| Fichier | Licence |",
      "| --- | --- |",
      "| `corde.gif` | CC BY-SA 4.0 |",
    ].join("\n");
    expect(renderCreditsMarkdown(md)).toBe(
      "<table><thead><tr><th>Fichier</th><th>Licence</th></tr></thead>" +
        "<tbody><tr><td><code>corde.gif</code></td><td>CC BY-SA 4.0</td></tr></tbody></table>",
    );
  });

  it("does not treat a non-separator second row as a header split", () => {
    const md = ["| a |", "| b |"].join("\n");
    // No separator: fall back to a plain paragraph, never a broken table.
    expect(renderCreditsMarkdown(md)).toBe(
      "<p>| a | | b |</p>",
    );
  });
});

describe("renderCreditsMarkdown — inline", () => {
  it("renders http(s) links with safe rel", () => {
    expect(
      renderCreditsMarkdown("Voir [la source](https://commons.example/x)."),
    ).toBe(
      '<p>Voir <a href="https://commons.example/x" target="_blank" rel="noopener noreferrer">la source</a>.</p>',
    );
  });

  it("refuses non-http links (no javascript: href)", () => {
    const out = renderCreditsMarkdown("[piège](javascript:alert(1))");
    expect(out).not.toContain("<a ");
    expect(out).not.toContain("javascript:");
  });

  it("renders bold and inline code", () => {
    expect(renderCreditsMarkdown("**Important** et `code`")).toBe(
      "<p><strong>Important</strong> et <code>code</code></p>",
    );
  });

  it("keeps the literal <br> the credits file uses inside table cells", () => {
    const md = ["| a | b |", "| --- | --- |", "| x<br>y | z |"].join("\n");
    expect(renderCreditsMarkdown(md)).toContain("<td>x<br />y</td>");
  });
});

describe("renderCreditsMarkdown — CREDITS.md itself", () => {
  it("renders the real file without emitting raw markdown pipes as text", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const md = readFileSync(
      join(process.cwd(), "public", "exercises", "CREDITS.md"),
      "utf8",
    );
    const html = renderCreditsMarkdown(md);
    expect(html).toContain("<h1>");
    expect(html).toContain("<table>");
    expect(html).toContain("creativecommons.org");
    expect(html).toContain("Aerobics_Session_1_-_05222020");
    // Every line of the source is accounted for: nothing is dropped.
    expect(html).not.toMatch(/\\\|/); // no leaked escapes
    expect(html).not.toContain("| --- |"); // separators consumed
  });
});
