// Runs as `prepublishOnly`. @getloopscale/ui is published only by .github/workflows/release.yml,
// through npm trusted publishing with provenance. A publish from a laptop skips both (#57).
if (process.env.GITHUB_ACTIONS !== "true") {
  console.error(
    "Refusing to publish @getloopscale/ui from this machine. Merge the Version Packages pull " +
      "request instead: release.yml stages the version on npm.",
  );
  process.exit(1);
}
