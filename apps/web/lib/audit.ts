import { providerName } from "@/lib/ai-providers";
import type { AuditEntry } from "@/lib/api";
import { config } from "@/lib/config";

const text = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value) : "?");
const quoted = (value: unknown): string => `“${text(value)}”`;

export type AuditDay = { key: string; label: string; entries: AuditEntry[] };

/** Entries under the day they happened on, in the reader's own time zone. They must be in order of time. */
export function auditDays(entries: AuditEntry[], now = new Date()): AuditDay[] {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const days: AuditDay[] = [];
  for (const entry of entries) {
    const at = new Date(entry.created_at);
    const key = at.toDateString();
    if (days.at(-1)?.key !== key) {
      const label =
        key === now.toDateString()
          ? "Today"
          : key === yesterday.toDateString()
            ? "Yesterday"
            : at.toLocaleDateString(undefined, {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: at.getFullYear() === now.getFullYear() ? undefined : "numeric",
              });
      days.push({ key, label, entries: [] });
    }
    days[days.length - 1].entries.push(entry);
  }
  return days;
}

/** Who did it, as a name a person would recognise. */
export function actorLabel(entry: AuditEntry): string {
  // Subscription changes arrive from Paddle's webhook, with no signed-in person behind them.
  if (entry.actor_id === null && entry.action === "billing.subscription_changed") return "Paddle";
  // Automatic reviews start from GitHub's webhook when the repository has them switched on.
  if (entry.actor_id === null && entry.action === "review.auto_requested") return config.productName;
  return entry.actor_name || entry.actor_email || "A removed user";
}

/**
 * What happened, as a short phrase that follows the actor's name ("Ada " + this). Everything here is
 * rendered as plain text by React, so names typed by users can't inject markup.
 * An action this app doesn't know yet is shown as its raw code rather than hidden.
 */
export function describeAudit(entry: AuditEntry): string {
  const d = entry.details ?? {};
  switch (entry.action) {
    case "org.created":
      return `created the workspace ${quoted(d.name)}`;
    case "org.renamed":
      return `renamed the workspace from ${quoted(d.from)} to ${quoted(d.to)}`;
    case "org.deleted":
      return "deleted the workspace";
    case "member.added":
      return `added ${text(d.email)} as ${text(d.role)}`;
    case "member.role_changed":
      return `changed ${text(d.email)} from ${text(d.from)} to ${text(d.to)}`;
    case "invitation.created":
      return `invited ${text(d.email)} as ${text(d.role)}`;
    case "invitation.resent":
      return `sent the invitation to ${text(d.email)} again, as ${text(d.role)}`;
    case "invitation.revoked":
      return `withdrew the invitation to ${text(d.email)}`;
    case "invitation.accepted":
      return `joined as ${text(d.role)}, by invitation`;
    case "member.removed":
      return d.self === true ? "left the workspace" : `removed ${text(d.email)}`;
    case "team.created":
      return `created the team ${quoted(d.name)}`;
    case "team.deleted":
      return `deleted the team ${quoted(d.name)}`;
    case "team.member_added":
      return `added someone to the team ${quoted(d.team)}`;
    case "team.member_removed":
      return `removed someone from the team ${quoted(d.team)}`;
    case "github.installation_connected":
      return `connected the GitHub account ${text(d.account)}`;
    case "github.installation_disconnected":
      return `disconnected the GitHub account ${text(d.account)}`;
    case "repository.index_requested":
      return `started indexing ${text(d.repository)}`;
    case "review.requested":
      return `${d.force === true ? "re-ran" : "requested"} a review of pull request #${text(d.number)}`;
    case "review.auto_requested":
      return (
        `started a review of pull request #${text(d.number)} automatically` +
        (d.trigger === "synchronize" ? " after new commits" : "") +
        (d.replaced === true ? ", replacing one still running" : "")
      );
    case "repository.auto_review_changed":
      return `turned automatic reviews ${d.enabled === true ? "on" : "off"} for ${text(d.repository)}`;
    case "repository.brief_comments_changed":
      return `turned posting briefs to GitHub ${d.enabled === true ? "on" : "off"} for ${text(d.repository)}`;
    case "brief.posted":
      return `${d.updated === true ? "updated" : "posted"} the merge brief on GitHub for ${text(d.repository)} #${text(d.number)}`;
    case "review.finding_updated":
      return `marked a review finding as ${text(d.status)}`;
    case "ci_analysis.requested":
      return d.force === true ? "re-ran a CI failure analysis" : "requested a CI failure analysis";
    case "ai.connection_tested":
      return "tested the AI connection";
    case "ai_key.saved":
      return `${d.replaced === true ? "changed" : "added"} the workspace’s ${providerName(text(d.provider))} key (${text(d.model)})`;
    case "ai_key.made_main":
      return `made ${providerName(text(d.provider))} the first AI provider`;
    case "ai_key.removed":
      return `removed the workspace’s ${providerName(text(d.provider))} key`;
    case "billing.checkout_started":
      return `started a checkout for the ${text(d.plan)} plan, billed ${d.interval === "year" ? "yearly" : "monthly"}`;
    case "billing.plan_change_requested":
      return `asked to change the plan from ${text(d.from)} to ${text(d.to)}`;
    case "billing.subscription_changed":
      return `set the subscription to ${text(d.plan)} (${text(d.status)})`;
    default:
      return entry.action;
  }
}
