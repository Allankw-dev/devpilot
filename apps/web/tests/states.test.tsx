import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";

describe("LoadingState", () => {
  it("announces what is loading, and hides the spinner from screen readers", () => {
    const { container } = render(<LoadingState>Loading repositories…</LoadingState>);
    expect(screen.getByRole("status")).toHaveTextContent("Loading repositories…");
    expect(container.querySelector("[aria-hidden='true']")).toBeInTheDocument();
  });
});

describe("ErrorState", () => {
  it("is an alert that says what failed", () => {
    render(<ErrorState>Couldn’t load members.</ErrorState>);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t load members.");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers Try again only when it can be retried", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    render(<ErrorState onRetry={onRetry}>Couldn’t load commits.</ErrorState>);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("EmptyState", () => {
  it("gives a title, the reason, and the next step", () => {
    render(
      <EmptyState title="No repositories yet" action={<a href="/integrations">Connect GitHub</a>}>
        Connect GitHub and choose which repositories to share.
      </EmptyState>,
    );
    expect(screen.getByRole("heading", { name: "No repositories yet" })).toBeInTheDocument();
    expect(screen.getByText("Connect GitHub and choose which repositories to share.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Connect GitHub" })).toHaveAttribute("href", "/integrations");
  });

  it("works without a next step", () => {
    render(<EmptyState title="Nothing here" />);
    expect(screen.getByRole("heading", { name: "Nothing here" })).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
