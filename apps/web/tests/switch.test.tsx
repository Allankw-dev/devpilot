import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Switch } from "@/components/ui/switch";

describe("<Switch>", () => {
  it("says whether it is on and asks for the opposite, with a mouse or the keyboard", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<Switch label="Automatic reviews" on={false} onChange={onChange} />);
    const control = screen.getByRole("switch", { name: "Automatic reviews" });
    expect(control).not.toBeChecked();
    await user.click(control);
    expect(onChange).toHaveBeenLastCalledWith(true);
    rerender(<Switch label="Automatic reviews" on onChange={onChange} />);
    expect(control).toBeChecked();
    control.focus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("does nothing while it is being saved", async () => {
    const onChange = vi.fn();
    render(<Switch label="x" on={false} onChange={onChange} disabled />);
    await userEvent.setup().click(screen.getByRole("switch"));
    expect(onChange).not.toHaveBeenCalled();
  });
});
