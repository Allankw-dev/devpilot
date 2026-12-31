import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AssistantAnswer, UserMessage } from "@/components/assistant/message";
import { answer, path, repo } from "./helpers";

const repos = new Map([["repo-1", repo({ id: "repo-1", html_url: "https://github.com/acme/web", default_branch: "main" })]]);
const props = { repos, canRegenerate: true, regenerating: false, onRegenerate: () => {} };

describe("<UserMessage>", () => {
  it("shows the question as plain text, never as markup", () => {
    render(<UserMessage text={"What does <b>this</b> do?\nSecond line"} />);
    expect(screen.getByText(/What does <b>this<\/b> do\?/)).toBeInTheDocument();
    expect(document.querySelector("b")).toBeNull();
  });
});

describe("<AssistantAnswer>", () => {
  it("shows the answer, confidence, how much was read, and the model", () => {
    render(<AssistantAnswer message={answer()} {...props} />);
    expect(screen.getByText(/Login is handled in/)).toBeInTheDocument();
    expect(screen.getByText("high")).toBeInTheDocument();
    expect(screen.getByText(/Based on 6 pieces of code and docs/)).toBeInTheDocument();
    expect(screen.getByText(/fake-model/)).toBeInTheDocument();
    expect(screen.getByText(/AI can be wrong/)).toBeInTheDocument();
  });

  it("links citations to the commit their lines were indexed at", () => {
    const sha = "fedcba9876543210fedcba9876543210fedcba98";
    const base = answer();
    const pinned = { ...base, citations: base.citations.map((c) => ({ ...c, commit_sha: sha })) };
    render(<AssistantAnswer message={pinned} {...props} />);
    expect(screen.getByRole("link", { name: "auth/login.py:10-42" })).toHaveAttribute("href", `https://github.com/acme/web/blob/${sha}/auth/login.py#L10-L42`);
    expect(within(screen.getByRole("article")).getByRole("link", { name: "[1]" })).toHaveAttribute("href", expect.stringContaining(`/blob/${sha}/`));
  });

  it("links citations to the exact lines on GitHub", () => {
    render(<AssistantAnswer message={answer()} {...props} />);
    const link = screen.getByRole("link", { name: "auth/login.py:10-42" });
    expect(link).toHaveAttribute("href", "https://github.com/acme/web/blob/main/auth/login.py#L10-L42");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("login_user", { selector: "span" })).toBeInTheDocument();
    expect(within(screen.getByRole("article")).getByRole("link", { name: "[1]" })).toHaveAttribute("href", expect.stringContaining("#L10-L42"));
  });

  it("lists a source as text when its repository's branch is unknown", () => {
    render(<AssistantAnswer message={answer()} {...props} repos={new Map()} />);
    expect(screen.queryByRole("link", { name: "auth/login.py:10-42" })).not.toBeInTheDocument();
    expect(screen.getByText(path("auth/login.py:10-42"))).toBeInTheDocument();
  });

  it("says what the code didn't cover", () => {
    render(<AssistantAnswer message={answer({ missing_context: "How tokens expire" })} {...props} />);
    expect(screen.getByText(/Not covered by the code found:/)).toBeInTheDocument();
    expect(screen.getByText(/How tokens expire/)).toBeInTheDocument();
  });

  it("shows the model's own confidence without praise: low is a warning, high is plain, and it copes with unknown confidence", () => {
    const { rerender } = render(<AssistantAnswer message={answer({ confidence: "low" })} {...props} />);
    expect(screen.getByText("low")).toHaveClass("text-warning");
    rerender(<AssistantAnswer message={answer({ confidence: "high" })} {...props} />);
    expect(screen.getByText("high")).not.toHaveClass("text-success");
    rerender(<AssistantAnswer message={answer({ confidence: null })} {...props} />);
    expect(screen.getByText("unknown")).toBeInTheDocument();
  });

  it("copies the answer text", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<AssistantAnswer message={answer()} {...props} />);
    await user.click(screen.getByRole("button", { name: "Copy answer" }));
    expect(writeText).toHaveBeenCalledWith("Login is handled in `login_user` [1].");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("says so when the browser refuses to copy", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    render(<AssistantAnswer message={answer()} {...props} />);
    await user.click(screen.getByRole("button", { name: "Copy answer" }));
    expect(await screen.findByRole("button", { name: "Couldn’t copy" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copied" })).not.toBeInTheDocument();
  });

  it("names the repository beside a source only when the answer drew on several", () => {
    const [first] = answer().citations;
    if (!first) throw new Error("the sample answer has a source");
    const { rerender } = render(<AssistantAnswer message={answer()} {...props} />);
    expect(screen.queryByText("acme/web")).not.toBeInTheDocument();
    const citations = [first, { ...first, n: 2, repository_id: "repo-2", repository: "acme/api", path: "api/auth.py" }];
    rerender(<AssistantAnswer message={answer({ citations })} {...props} />);
    expect(screen.getByText("acme/web")).toBeInTheDocument();
    expect(screen.getByText("acme/api")).toBeInTheDocument();
  });

  it("only offers 'Generate again' when allowed, and calls it", async () => {
    const user = userEvent.setup();
    const onRegenerate = vi.fn();
    const { rerender } = render(<AssistantAnswer message={answer()} {...props} onRegenerate={onRegenerate} />);
    await user.click(screen.getByRole("button", { name: "Generate again" }));
    expect(onRegenerate).toHaveBeenCalledOnce();
    rerender(<AssistantAnswer message={answer()} {...props} canRegenerate={false} />);
    expect(screen.queryByRole("button", { name: "Generate again" })).not.toBeInTheDocument();
  });

  it("replaces the text with a status while regenerating", () => {
    render(<AssistantAnswer message={answer({ missing_context: "x" })} {...props} regenerating />);
    expect(screen.getByRole("status")).toHaveTextContent("Generating this answer again…");
    expect(screen.queryByText(/Login is handled in/)).not.toBeInTheDocument();
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
  });

  it("never turns model text into markup", () => {
    render(<AssistantAnswer message={answer({ content: "<img src=x onerror=alert(1)> and <script>bad()</script>" })} {...props} />);
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("script")).toBeNull();
  });
});
