import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";

describe("form controls", () => {
  it("Field ties its label and hint to the control", () => {
    render(
      <Field label="Workspace name" htmlFor="name" hint="Shown to everyone.">
        <Input id="name" defaultValue="Acme" />
      </Field>,
    );
    expect(screen.getByLabelText("Workspace name")).toHaveValue("Acme");
    expect(screen.getByText("Shown to everyone.")).toBeInTheDocument();
  });

  it("Input passes through type, value changes and invalid state", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Input aria-label="Email" type="email" aria-invalid onChange={onChange} />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("type", "email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    await user.type(input, "a");
    expect(onChange).toHaveBeenCalled();
  });

  it("Input uses the strong border so a field is visible against the page", () => {
    render(<Input aria-label="Search" />);
    expect(screen.getByLabelText("Search")).toHaveClass("border-border-strong");
  });

  it("Select stays a native select, hides its drawn arrow from screen readers, and takes a wrapper class", async () => {
    const user = userEvent.setup();
    function Demo() {
      const [value, setValue] = useState("");
      return (
        <Select aria-label="Language" value={value} onChange={(e) => setValue(e.target.value)} wrapperClassName="w-40">
          <option value="">All languages</option>
          <option value="python">Python</option>
        </Select>
      );
    }
    const { container } = render(<Demo />);
    const select = screen.getByRole("combobox", { name: "Language" });
    await user.selectOptions(select, "python");
    expect(select).toHaveValue("python");
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(container.firstElementChild).toHaveClass("w-40");
  });

  it("Select can be disabled", () => {
    render(
      <Select aria-label="CI status" disabled>
        <option>Any</option>
      </Select>,
    );
    expect(screen.getByRole("combobox", { name: "CI status" })).toBeDisabled();
  });

  it("Textarea and Checkbox behave like the native controls", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Textarea aria-label="Question" maxLength={10} />
        <label>
          <Checkbox /> Show archived
        </label>
      </>,
    );
    await user.type(screen.getByLabelText("Question"), "hello");
    expect(screen.getByLabelText("Question")).toHaveValue("hello");
    const box = screen.getByRole("checkbox", { name: "Show archived" });
    await user.click(box);
    expect(box).toBeChecked();
  });
});
