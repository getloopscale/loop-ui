import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Every `@import` of a stylesheet comes before its other rules (getloopscale/ui#38).
 *
 * CSS allows an `@import` only after `@charset` and `@layer` statements; a browser ignores one that
 * comes later, and the rules it would have brought never apply. `styles.css` had
 * `@import "./components.css"` after its `@layer base` block: a bundler that inlines imports kept
 * the components, a browser loading the file directly dropped them. The files under `src/styles/`
 * ship as they are, so the order a browser needs is checked on the sources.
 */

const STYLES = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "styles");

/** The index of the quote that closes the string opened at `open`, honouring backslash escapes. */
function stringEnd(text: string, open: number): number {
  const quote = text[open];
  let i = open + 1;
  while (i < text.length && text[i] !== quote) i += text[i] === "\\" ? 2 : 1;
  return i;
}

/** The top-level statements of a stylesheet, comments removed, each trimmed. */
function topLevelStatements(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const statements: string[] = [];
  let start = 0;
  let depth = 0;
  const cut = (end: number) => {
    statements.push(text.slice(start, end).trim());
    start = end;
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' || ch === "'") i = stringEnd(text, i);
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) cut(i + 1);
    } else if (ch === ";" && depth === 0) cut(i + 1);
  }
  cut(text.length);
  return statements.filter((s) => s !== "");
}

/** The `@import` statements that come after a rule a browser lets precede them. */
function lateImports(css: string): string[] {
  const late: string[] = [];
  let seenOtherRule = false;
  for (const statement of topLevelStatements(css)) {
    if (/^@import\b/i.test(statement)) {
      if (seenOtherRule) late.push(statement);
    } else if (/^@charset\b/i.test(statement) || /^@layer\b[^{]*;$/i.test(statement)) {
      // Allowed before an @import.
    } else {
      seenOtherRule = true;
    }
  }
  return late;
}

describe("stylesheet import order", () => {
  it("finds an @import placed after a rule, the shape #38 reported", () => {
    const reported =
      '@import "tailwindcss";\n@layer base { * { border-color: red; } }\n@import "./components.css";\n';
    expect(lateImports(reported)).toEqual(['@import "./components.css";']);
  });

  it("accepts imports after @charset and @layer statements, and ignores braces in strings", () => {
    const valid =
      '@charset "utf-8";\n@layer base, components;\n@import url("a{b}.css");\n@import "./c.css";\n.x { content: "}"; }\n';
    expect(lateImports(valid)).toEqual([]);
  });

  const sources = readdirSync(STYLES).filter((f) => f.endsWith(".css"));

  it("checks every stylesheet the package ships from source", () => {
    expect(sources).toContain("styles.css");
  });

  it.each(sources)("%s imports before any other rule", (file) => {
    expect(lateImports(readFileSync(join(STYLES, file), "utf8"))).toEqual([]);
  });
});
