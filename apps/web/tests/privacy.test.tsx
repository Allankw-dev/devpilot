import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const gone = vi.fn(() => {
  throw new Error("not found");
});
vi.mock("next/navigation", () => ({ notFound: () => gone() }));
vi.mock("@/components/system-status", () => ({ StatusBox: () => null }));

/** The page as it is built with these settings. */
async function built(settings: Record<string, string>) {
  vi.resetModules();
  for (const name of ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_SITE_OPERATOR", "NEXT_PUBLIC_PRIVACY_CONTACT"]) vi.stubEnv(name, settings[name] ?? "");
  const [page, frame, data] = await Promise.all([import("@/app/privacy/page"), import("@/components/landing/site-frame"), import("@/lib/privacy")]);
  return { Page: page.default, metadata: page.metadata, Footer: frame.SiteFooter, ...data };
}
const LIVE = { NEXT_PUBLIC_SITE_URL: "https://devpilot.example", NEXT_PUBLIC_SITE_OPERATOR: "Ada Lovelace", NEXT_PUBLIC_PRIVACY_CONTACT: "privacy@devpilot.example" };

afterEach(() => {
  vi.unstubAllEnvs();
  gone.mockClear();
});

describe("the privacy page", () => {
  it("says for each kind of data what is kept, who can read it and how it goes away", async () => {
    const { Page, KEPT } = await built(LIVE);
    render(<Page />);
    for (const { title, what, who, gone: goes } of KEPT) {
      const part = screen.getByRole("heading", { level: 2, name: title }).closest("section")!;
      for (const text of [what, who, goes]) expect(part).toHaveTextContent(text);
    }
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(/Ada Lovelace runs this site and could read its database/)).toBeInTheDocument();
  });

  it("has every part in its contents, and a way to write", async () => {
    const { Page } = await built(LIVE);
    render(<Page />);
    const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(links).toHaveLength(screen.getAllByRole("heading", { level: 2 }).length);
    for (const link of links) expect(document.querySelector(link.getAttribute("href")!)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "privacy@devpilot.example" })).toHaveAttribute("href", "mailto:privacy@devpilot.example");
  });

  it("leaves the decision about search engines to the site: it doesn't ask to be listed", async () => {
    expect((await built(LIVE)).metadata.robots).toBeUndefined();
  });

  it.each(["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_SITE_OPERATOR", "NEXT_PUBLIC_PRIVACY_CONTACT"])("doesn't exist without %s, and nothing links to it", async (missing) => {
    const { Page, Footer } = await built({ ...LIVE, [missing]: "" });
    expect(() => Page()).toThrow("not found");
    render(<Footer />);
    expect(screen.queryByRole("link", { name: "Privacy" })).not.toBeInTheDocument();
  });

  it("is linked at the bottom of the public pages", async () => {
    const { Footer } = await built(LIVE);
    render(<Footer />);
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
  });

  it("takes a web address as the contact too", async () => {
    const { privacy } = await built({ ...LIVE, NEXT_PUBLIC_PRIVACY_CONTACT: "https://forms.example/devpilot/" });
    expect(privacy?.contact).toEqual({ href: "https://forms.example/devpilot/", label: "forms.example/devpilot" });
  });

  it.each(["privacy", "javascript:alert(1)", "http://forms.example"])("stops the build when the contact is %s", async (contact) => {
    await expect(built({ ...LIVE, NEXT_PUBLIC_PRIVACY_CONTACT: contact })).rejects.toThrow(/NEXT_PUBLIC_PRIVACY_CONTACT must be/);
  });
});
