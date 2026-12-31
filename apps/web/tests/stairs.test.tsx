import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Stairs, type Standing } from "@/components/team/stairs";
import { ROLE_ADDS, ROLES } from "@/lib/roles";

const people = (n: number): Standing[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `Person ${i}`, role: "member", kind: "member" }));

describe("<Stairs>", () => {
  it("shows what every role adds before the people are known", () => {
    render(<Stairs people={undefined} lit="viewer" />);
    for (const role of ROLES) expect(screen.getByText(ROLE_ADDS[role], { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("says how many stand on a crowded step, and always shows you", () => {
    render(<Stairs people={[...people(8), { id: "me", name: "Ada", role: "member", kind: "you" }]} lit="member" />);
    const step = screen.getByRole("link", { name: "Ada, you" }).closest("li")!;
    expect(within(step).getAllByRole("link")).toHaveLength(4);
    expect(step).toHaveTextContent("+5");
    expect(step).toHaveTextContent("Member9");
  });

  it("shows everyone rather than count one who would fit", () => {
    render(<Stairs people={people(5)} lit="member" />);
    expect(screen.getAllByRole("link")).toHaveLength(5);
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
  });
});
