import { describe, expect, it } from "vitest";

import type { AuditEntry } from "@/lib/api";
import { actorLabel, auditDays, describeAudit } from "@/lib/audit";
import { config } from "@/lib/config";

const entry = (action: string, details: AuditEntry["details"] = null, over: Partial<AuditEntry> = {}): AuditEntry => ({
  id: "e1",
  action,
  actor_id: "u1",
  actor_email: "ada@example.com",
  actor_name: "Ada Lovelace",
  target_type: null,
  target_id: null,
  details,
  request_id: null,
  created_at: "2026-11-25T10:00:00Z",
  ...over,
});

describe("describeAudit", () => {
  it.each([
    ["org.created", { name: "Acme" }, "created the workspace “Acme”"],
    ["org.renamed", { from: "Old", to: "New" }, "renamed the workspace from “Old” to “New”"],
    ["member.added", { email: "g@example.com", role: "member" }, "added g@example.com as member"],
    ["member.role_changed", { email: "g@example.com", from: "member", to: "admin" }, "changed g@example.com from member to admin"],
    ["member.removed", { email: "g@example.com", self: false }, "removed g@example.com"],
    ["invitation.created", { email: "g@example.com", role: "viewer" }, "invited g@example.com as viewer"],
    ["invitation.resent", { email: "g@example.com", role: "admin" }, "sent the invitation to g@example.com again, as admin"],
    ["invitation.revoked", { email: "g@example.com", role: "member" }, "withdrew the invitation to g@example.com"],
    ["invitation.accepted", { email: "g@example.com", role: "member" }, "joined as member, by invitation"],
    ["member.removed", { email: "g@example.com", self: true }, "left the workspace"],
    ["team.created", { name: "Platform" }, "created the team “Platform”"],
    ["team.member_added", { team: "Platform" }, "added someone to the team “Platform”"],
    ["github.installation_connected", { account: "acme" }, "connected the GitHub account acme"],
    ["repository.index_requested", { repository: "acme/web" }, "started indexing acme/web"],
    ["review.requested", { number: 7, force: false }, "requested a review of pull request #7"],
    ["review.requested", { number: 7, force: true }, "re-ran a review of pull request #7"],
    ["review.auto_requested", { number: 7, trigger: "opened", replaced: false }, "started a review of pull request #7 automatically"],
    ["review.auto_requested", { number: 7, trigger: "synchronize", replaced: false }, "started a review of pull request #7 automatically after new commits"],
    [
      "review.auto_requested",
      { number: 7, trigger: "synchronize", replaced: true },
      "started a review of pull request #7 automatically after new commits, replacing one still running",
    ],
    ["repository.auto_review_changed", { repository: "acme/web", enabled: true }, "turned automatic reviews on for acme/web"],
    ["repository.auto_review_changed", { repository: "acme/web", enabled: false }, "turned automatic reviews off for acme/web"],
    ["repository.brief_comments_changed", { repository: "acme/web", enabled: true }, "turned posting briefs to GitHub on for acme/web"],
    ["brief.posted", { repository: "acme/web", number: 7, updated: false }, "posted the merge brief on GitHub for acme/web #7"],
    ["brief.posted", { repository: "acme/web", number: 7, updated: true }, "updated the merge brief on GitHub for acme/web #7"],
    ["review.finding_updated", { status: "dismissed" }, "marked a review finding as dismissed"],
    ["ci_analysis.requested", { force: false }, "requested a CI failure analysis"],
    ["ai.connection_tested", null, "tested the AI connection"],
    ["ai_key.saved", { provider: "gemini", model: "m-1", replaced: false }, "added the workspace’s Google Gemini key (m-1)"],
    ["ai_key.saved", { provider: "groq", model: "m-2", replaced: true }, "changed the workspace’s Groq key (m-2)"],
    ["ai_key.made_main", { provider: "anthropic" }, "made Anthropic Claude the first AI provider"],
    ["ai_key.removed", { provider: "openrouter" }, "removed the workspace’s OpenRouter key"],
    ["billing.checkout_started", { plan: "team", interval: "year" }, "started a checkout for the team plan, billed yearly"],
    ["billing.checkout_started", { plan: "starter", interval: "month" }, "started a checkout for the starter plan, billed monthly"],
    ["billing.plan_change_requested", { from: "starter/month", to: "team/month" }, "asked to change the plan from starter/month to team/month"],
    ["billing.subscription_changed", { plan: "team", status: "active" }, "set the subscription to team (active)"],
  ])("%s → %s", (action, details, expected) => {
    expect(describeAudit(entry(action, details as AuditEntry["details"]))).toBe(expected);
  });

  it("shows an action it doesn't know as its raw code instead of hiding it", () => {
    expect(describeAudit(entry("billing.plan_changed"))).toBe("billing.plan_changed");
  });

  it("copes with missing or oddly typed details", () => {
    expect(describeAudit(entry("member.added", null))).toBe("added ? as ?");
    expect(describeAudit(entry("member.added", { email: { nested: true }, role: null }))).toBe("added ? as ?");
  });
});

describe("actorLabel", () => {
  it("prefers the name, then the email, then says the user is gone", () => {
    expect(actorLabel(entry("x"))).toBe("Ada Lovelace");
    expect(actorLabel(entry("x", null, { actor_name: null }))).toBe("ada@example.com");
    expect(actorLabel(entry("x", null, { actor_name: null, actor_email: null, actor_id: null }))).toBe("A removed user");
  });

  it("names Paddle for subscription changes its webhook made, and only those", () => {
    const fromPaddle = { actor_name: null, actor_email: null, actor_id: null };
    expect(actorLabel(entry("billing.subscription_changed", null, fromPaddle))).toBe("Paddle");
    expect(actorLabel(entry("billing.checkout_started", null, fromPaddle))).toBe("A removed user");
  });

  it("names the product for automatic reviews, and only when no person started them", () => {
    const fromWebhook = { actor_name: null, actor_email: null, actor_id: null };
    expect(actorLabel(entry("review.auto_requested", null, fromWebhook))).toBe(config.productName);
    expect(actorLabel(entry("review.requested", null, fromWebhook))).toBe("A removed user");
    expect(actorLabel(entry("review.auto_requested"))).toBe("Ada Lovelace");
  });
});

describe("auditDays", () => {
  const at = (id: string, when: Date): AuditEntry => entry("x", null, { id, created_at: when.toISOString() });
  const now = new Date(2027, 0, 1, 0, 40); // local time, shortly after midnight

  it("groups by the reader's own days, and names the last two", () => {
    const days = auditDays([at("a", new Date(2027, 0, 1, 0, 5)), at("b", new Date(2026, 11, 31, 23, 50)), at("c", new Date(2026, 11, 31, 8, 0)), at("d", new Date(2026, 11, 28))], now);
    expect(days.map((d) => d.entries.map((e) => e.id))).toEqual([["a"], ["b", "c"], ["d"]]);
    expect(days.map((d) => d.label).slice(0, 2)).toEqual(["Today", "Yesterday"]);
    expect(days[2].label).toContain("2026"); // another year is said
  });

  it("leaves out the year when it is this one", () => {
    expect(auditDays([at("a", new Date(2027, 0, 2))], new Date(2027, 5, 1))[0].label).not.toContain("2027");
  });

  it("is empty for no entries", () => expect(auditDays([], now)).toEqual([]));
});
