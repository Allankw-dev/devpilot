import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AnswerText } from "@/components/answer-text";

// Text from repositories and from the model is shown as plain React text: React escapes it, so
// markup in it is displayed, never run. These tests pin that down.

describe("untrusted text", () => {
  it("shows markup in a model answer as text instead of running it", () => {
    const evil = '<img src=x onerror="alert(1)"> **bold** <script>alert(2)</script>';
    const { container } = render(<AnswerText text={evil} linkFor={() => null} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(container.querySelector("strong")?.textContent).toBe("bold");
  });

  it("gives a citation only the link the app built, whatever the answer says", () => {
    const { container } = render(
      <AnswerText
        text="See [1] and [2](javascript:alert(1))"
        linkFor={(n) => (n === 1 ? "https://github.com/acme/app/blob/abc/a.py#L1" : null)}
      />,
    );
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["https://github.com/acme/app/blob/abc/a.py#L1"]);
  });

  it("never lets a javascript: URL run from a link", () => {
    // React 19 replaces such a URL with one that throws instead of running the code.
    const url = "javascript:alert(document.cookie)";
    const { container } = render(<a href={url}>x</a>);
    expect(container.querySelector("a")?.getAttribute("href")).not.toContain("alert");
  });
});
