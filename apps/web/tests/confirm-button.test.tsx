import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ConfirmButton } from "@/components/ui/confirm-button";

const setup = () => {
  const onConfirm = vi.fn();
  render(
    <>
      <ConfirmButton question="Delete it for good?" confirm="Delete conversation" onConfirm={onConfirm}>
        Delete
      </ConfirmButton>
      <button>elsewhere</button>
    </>,
  );
  return { onConfirm, user: userEvent.setup() };
};

describe("<ConfirmButton>", () => {
  it("asks first, with the answer in reach of the keyboard, and acts once on the second press", async () => {
    const { onConfirm, user } = setup();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Delete it for good?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete conversation" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("takes the question back with Escape, and puts the focus where it was", async () => {
    const { onConfirm, user } = setup();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("doesn't stay armed when you move on", async () => {
    const { onConfirm, user } = setup();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "elsewhere" }));
    expect(screen.queryByRole("button", { name: "Delete conversation" })).not.toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("can say what it is about, and what the way back is", async () => {
    render(
      <ConfirmButton label="Remove Grace" question="Sure?" confirm="Remove" keep="Keep them" onConfirm={vi.fn()}>
        Remove
      </ConfirmButton>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove Grace" }));
    await user.click(screen.getByRole("button", { name: "Keep them" }));
    expect(screen.getByRole("button", { name: "Remove Grace" })).toBeInTheDocument();
  });
});
