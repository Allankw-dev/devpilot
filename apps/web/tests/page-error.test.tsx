import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AppError from "@/app/(app)/error";
import RootError from "@/app/error";
import GlobalError from "@/app/global-error";
import { trackError } from "@/lib/error-tracking";

vi.mock("@/lib/error-tracking", () => ({ trackError: vi.fn() }));

beforeEach(() => vi.mocked(trackError).mockClear());

const failure = Object.assign(new Error("secret detail"), { digest: "2338472991" });

describe.each([
  ["inside the app", AppError],
  ["outside the app", RootError],
])("the error page %s", (_where, ErrorPage) => {
  it("says what happened without the technical detail, and reports the error", () => {
    render(<ErrorPage error={failure} retry={vi.fn()} />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "This page stopped working" })).toBeInTheDocument();
    expect(screen.getByText("2338472991")).toBeInTheDocument();
    expect(screen.queryByText(/secret detail/)).not.toBeInTheDocument();
    expect(trackError).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it("offers Try again and a way out", async () => {
    const retry = vi.fn();
    render(<ErrorPage error={new Error("x")} retry={retry} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "Go to the dashboard" })).toHaveAttribute("href", "/dashboard");
    expect(screen.queryByText(/Error code/)).not.toBeInTheDocument();
  });

  it("copes with a thrown value that is not an error", () => {
    render(<ErrorPage error="just text" retry={vi.fn()} />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });
});

it("the last-resort page brings its own document and keeps the dark theme", () => {
  localStorage.setItem("devpilot-theme", "dark");
  const { container } = render(<GlobalError error={failure} retry={vi.fn()} />, { container: document });
  expect(container.querySelector("html")).toHaveClass("dark");
  expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  expect(trackError).toHaveBeenCalledExactlyOnceWith(failure);
});
