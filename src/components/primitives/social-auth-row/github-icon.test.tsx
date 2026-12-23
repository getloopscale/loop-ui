import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GitHubIcon } from "./github-icon.js";

describe("GitHubIcon", () => {
  it("stays out of the accessibility tree next to a text label", () => {
    render(
      <button type="button">
        <GitHubIcon /> Sign in with GitHub
      </button>,
    );
    expect(screen.getByRole("button", { name: "Sign in with GitHub" })).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("is an image with a name when it carries a label", () => {
    render(<GitHubIcon role="img" aria-label="GitHub" />);
    expect(screen.getByRole("img", { name: "GitHub" })).toBeInTheDocument();
  });
});
