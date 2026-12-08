import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Runs `scripts/validate-registry.ts` the way `pnpm registry:validate` does, against a small
 * registry written to a temporary root, and checks what it reports.
 */

const run = promisify(execFile);
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TSX = join(REPO, "node_modules", ".bin", "tsx");
const SCHEMA = "https://ui.shadcn.com/schema/registry-item.json";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

interface Item {
  name: string;
  content: string;
  registryDependencies?: string[];
  dependencies?: string[];
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

/** A root holding the script, a source file, a descriptor and a built item per entry, and the index. */
function registryRoot(items: Item[]): string {
  const root = mkdtempSync(join(tmpdir(), "validate-registry-"));
  roots.push(root);
  cpSync(
    join(REPO, "scripts", "validate-registry.ts"),
    join(root, "scripts", "validate-registry.ts"),
  );
  for (const item of items) {
    const file = {
      path: `components/${item.name}.tsx`,
      type: "registry:ui",
      target: `components/ui/${item.name}.tsx`,
    };
    mkdirSync(join(root, "src", "components"), { recursive: true });
    writeFileSync(join(root, "src", file.path), item.content);
    const descriptor = {
      $schema: SCHEMA,
      name: item.name,
      type: "registry:ui",
      title: item.name,
      description: `The ${item.name} item.`,
      dependencies: item.dependencies,
      registryDependencies: item.registryDependencies,
      files: [file],
    };
    writeJson(join(root, "registry", `${item.name}.json`), descriptor);
    writeJson(join(root, "registry", "r", `${item.name}.json`), {
      ...descriptor,
      files: [{ ...file, content: item.content }],
    });
  }
  writeJson(join(root, "registry", "index.json"), {
    metadata: { requires: { tsconfigPathAlias: { "@/*": ["./src/*"] } } },
    items: items.map((i) => ({
      name: i.name,
      type: "registry:ui",
      title: i.name,
      description: i.name,
    })),
  });
  return root;
}

async function validate(root: string): Promise<{ code: number; output: string }> {
  try {
    const { stdout, stderr } = await run(TSX, [join(root, "scripts", "validate-registry.ts")], {
      cwd: root,
    });
    return { code: 0, output: stdout + stderr };
  } catch (error) {
    const e = error as { code: number; stdout: string; stderr: string };
    return { code: e.code, output: e.stdout + e.stderr };
  }
}

describe("validate-registry", () => {
  it("passes a registry whose items declare what they import", async () => {
    const root = registryRoot([
      { name: "badge", content: 'import { cn } from "clsx";\n', dependencies: ["clsx"] },
      {
        name: "card",
        content: 'import { Badge } from "@/components/ui/badge";\n',
        registryDependencies: ["badge"],
      },
    ]);

    const { code, output } = await validate(root);

    expect(output).toContain("Registry validation passed for 2 item(s).");
    expect(code).toBe(0);
  });

  it("reports a missing built item instead of crashing", async () => {
    const root = registryRoot([{ name: "badge", content: "export const x = 1;\n" }]);
    unlinkSync(join(root, "registry", "r", "badge.json"));

    const { code, output } = await validate(root);

    expect(output).toContain("- badge.json: missing generated registry/r/badge.json");
    expect(output).not.toContain("ENOENT");
    expect(code).toBe(1);
  });

  it("reports undeclared imports and unknown dependencies", async () => {
    const root = registryRoot([
      { name: "badge", content: "export const x = 1;\n" },
      {
        name: "card",
        content: [
          'import x from "../outside";',
          'import y from "./local.js";',
          'import { Badge } from "@/components/ui/badge";',
          'import pad from "left-pad";',
          'import sub from "@scope/pkg/sub";',
          'import z from "@/components/primitives/zzz";',
          'import React from "react";',
          "",
        ].join("\n"),
        registryDependencies: ["unknown-dep"],
      },
    ]);

    const { code, output } = await validate(root);

    expect(output).toContain(
      '- registry/r/card.json: contains consumer-unsafe relative import "../outside"',
    );
    expect(output).toContain(
      '- registry/r/card.json: contains source ESM extension import "./local.js"',
    );
    expect(output).toContain(
      '- card.json: imports @/components/ui/badge but registryDependencies is missing "badge"',
    );
    expect(output).toContain(
      '- card.json: imports "left-pad" but dependencies array is missing it',
    );
    expect(output).toContain(
      '- card.json: imports "@scope/pkg" but dependencies array is missing it',
    );
    expect(output).toContain('- card.json: unknown registryDependency "unknown-dep"');
    expect(output).toContain(
      '- card.json: imports "@/.../zzz" but registryDependencies is missing "zzz"',
    );
    expect(output).not.toContain('"react"');
    expect(code).toBe(1);
  });

  it("reports an index that disagrees with the descriptors", async () => {
    const root = registryRoot([{ name: "badge", content: "export const x = 1;\n" }]);
    writeJson(join(root, "registry", "index.json"), {
      items: [{ name: "ghost", type: "registry:ui", title: "g", description: "g" }],
    });

    const { code, output } = await validate(root);

    expect(output).toContain('- index.json: missing descriptor item "badge"');
    expect(output).toContain('- index.json: references missing descriptor "ghost"');
    expect(output).toContain(
      '- index.json: metadata.requires.tsconfigPathAlias["@/*"] is required',
    );
    expect(code).toBe(1);
  });
});
