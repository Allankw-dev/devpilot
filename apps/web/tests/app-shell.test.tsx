import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "@/components/shell/app-shell";
import { ME, ORG } from "./helpers";

let pathname = "/repositories";

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ clear: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: ME, orgs: [ORG], org: ORG, select: vi.fn() }),
}));
vi.mock("@/components/shell/command-palette", () => ({ CommandPalette: ({ open }: { open: boolean }) => (open ? <div>palette</div> : null) }));
vi.mock("@/components/shell/workspace-switcher", () => ({ WorkspaceSwitcher: () => <div>switcher</div> }));
vi.mock("@/components/shell/ai-key-notice", () => ({ AiKeyNotice: () => <div>key notice</div> }));
vi.mock("@/components/shell/usage-meter", () => ({ UsageMeter: () => <div>usage meter</div> }));
vi.mock("@/components/shell/theme-toggle", () => ({ ThemeToggle: () => <button type="button">theme</button> }));

beforeEach(() => {
  pathname = "/repositories";
});

describe("<AppShell>", () => {
  it("shows the page title last in the breadcrumb, marked as the current page", () => {
    render(
      <AppShell>
        <p>content</p>
      </AppShell>,
    );
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumb).toHaveTextContent("Acme");
    expect(crumb.querySelector("[aria-current='page']")).toHaveTextContent("Repositories");
  });

  it("has a skip link to the main content", () => {
    render(
      <AppShell>
        <p>content</p>
      </AppShell>,
    );
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
    expect(screen.getByRole("main")).toHaveTextContent("key notice");
  });

  it("does not use a blurred header (the design has no blur)", () => {
    render(
      <AppShell>
        <p>content</p>
      </AppShell>,
    );
    expect(screen.getByRole("banner").className).not.toMatch(/blur/);
  });

  it.each(["{Control>}k{/Control}", "{Meta>}k{/Meta}"])("opens and closes the search window with %s", async (keys) => {
    const user = userEvent.setup();
    render(
      <AppShell>
        <p>content</p>
      </AppShell>,
    );
    await user.keyboard("k");
    expect(screen.queryByText("palette")).not.toBeInTheDocument(); // a plain letter is just typing
    await user.keyboard(keys);
    expect(screen.getByText("palette")).toBeInTheDocument();
    await user.keyboard(keys);
    expect(screen.queryByText("palette")).not.toBeInTheDocument();
  });

  it("opens the search window with its button", async () => {
    const user = userEvent.setup();
    render(
      <AppShell>
        <p>content</p>
      </AppShell>,
    );
    await user.click(screen.getAllByRole("button", { name: /Search/ })[0]);
    expect(screen.getByText("palette")).toBeInTheDocument();
  });

  it("moves focus into the phone menu when it opens, and back to the button on Escape", async () => {
    const user = userEvent.setup();
    render(
      <AppShell>
        <p>content</p>
      </AppShell>,
    );
    const open = screen.getByRole("button", { name: "Open navigation" });
    expect(open).toHaveAttribute("aria-expanded", "false");
    await user.click(open);

    const dialog = screen.getByRole("dialog", { name: "Navigation" });
    expect(dialog).toHaveFocus();
    expect(open).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });
});
