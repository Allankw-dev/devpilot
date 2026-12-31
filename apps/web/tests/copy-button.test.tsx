import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { CopyButton } from "@/components/ui/copy-button";

describe("<CopyButton>", () => {
  it("copies the text and says so", async () => {
    const user = userEvent.setup(); // brings a clipboard
    render(<CopyButton text={() => "# Review"}>Copy as Markdown</CopyButton>);
    await user.click(screen.getByRole("button", { name: "Copy as Markdown" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe("# Review");
  });

  it("doesn't claim it worked when the browser refuses", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("not allowed"));
    render(<CopyButton text={() => "x"}>Copy</CopyButton>);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByRole("button", { name: "Couldn’t copy" })).toBeInTheDocument();
  });
});
