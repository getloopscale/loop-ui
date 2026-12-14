import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * The release pipeline publishes to npm only from CI, through trusted publishing, and can open
 * the Version Packages pull request.
 *
 * Every publish from `release.yml` failed with ENEEDAUTH (#57), so 0.37.1 and 0.38.0 went out by
 * hand without provenance. The changesets step also could not open the version pull request,
 * because the job token may not create pull requests in this organization (#58).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workflow = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  repository: { url: string };
  scripts: Record<string, string>;
};

/** The lines of the workflow that are not comments, so a comment cannot satisfy a check. */
const code = workflow
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("#"))
  .join("\n");

describe("npm publishing", () => {
  it("names the repository the workflow runs in, which npm checks against the provenance", () => {
    expect(manifest.repository.url).toBe("git+https://github.com/getloopscale/loop-ui.git");
  });

  it("stages the release through trusted publishing with provenance", () => {
    expect(code).toMatch(/npm stage publish "\$tarball" --access public --provenance/);
  });

  it("has no token-based publish path", () => {
    expect(code).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN|_authToken/);
    expect(code).not.toMatch(/changeset publish|pnpm release|npm publish/);
    expect(manifest.scripts.release).toBeUndefined();
  });

  it("refuses an npm publish outside CI", () => {
    const run = () =>
      execFileSync("node", [join(ROOT, "scripts/refuse-local-publish.mjs")], {
        cwd: ROOT,
        env: { ...process.env, GITHUB_ACTIONS: "" },
        stdio: "pipe",
      });
    expect(run).toThrow();
    expect(manifest.scripts.prepublishOnly).toMatch(/^node scripts\/refuse-local-publish\.mjs/);
  });
});

describe("version pull request", () => {
  it("opens it with the release App's token, not the job token", () => {
    expect(code).toMatch(/uses: actions\/create-github-app-token@[0-9a-f]{40}/);
    expect(code).toMatch(/GITHUB_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}/);
  });
});
