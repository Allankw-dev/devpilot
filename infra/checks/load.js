// People using DevPilot at the same time, each signed in as someone else (docs/CHECKS.md).
// Every visit loads what the browser loads for that page, then "reads" for 1 to 4 seconds.
import http from "k6/http";
import crypto from "k6/crypto";
import encoding from "k6/encoding";
import { check, group, sleep } from "k6";
import { Counter } from "k6/metrics";

const API = "http://api:8000/api/v1";
const world = JSON.parse(open("/results/world.json"));
const people = world.flatMap((w, i) => w.people.map((p) => ({ ...p, w: i })));
const PEOPLE = Math.min(Number(__ENV.CHECKS_PEOPLE), people.length);
const leaks = new Counter("other_workspace_leaks");

export const options = {
  stages: [
    { duration: "30s", target: Math.ceil(PEOPLE / 4) },
    { duration: "30s", target: PEOPLE },
    { duration: "90s", target: PEOPLE },
    { duration: "10s", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{kind:page}": ["p(95)<1000"],
    other_workspace_leaks: ["count==0"],
    // One line per page in the report. The limit is loose on purpose: the one above decides.
    ...Object.fromEntries(
      ["me", "dashboard", "pulls", "pull", "review", "repos", "graph", "ci", "issues", "analytics"].map(
        (name) => [`http_req_duration{page:${name}}`, ["p(95)<5000"]],
      ),
    ),
  },
  summaryTrendStats: ["med", "p(95)", "max"],
};

function token(person) {
  const part = (o) => encoding.b64encode(JSON.stringify(o), "rawurl");
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part({
    sub: person.id,
    email: person.email,
    aud: "authenticated",
    iss: "http://signin.invalid/auth/v1",
    exp: Math.floor(Date.now() / 1000) + 3600,
  })}`;
  return `${body}.${crypto.hmac("sha256", __ENV.CHECKS_SECRET, body, "base64rawurl")}`;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const notFound = http.expectedStatuses(404);
let headers;

export default function () {
  // Spread people over the workspaces, so neighbours in the list aren't all in the same one.
  const me = people[((__VU - 1) * 7) % people.length];
  const mine = world[me.w];
  headers ??= { Authorization: `Bearer ${token(me)}` };
  const get = (page, path) => [
    "GET",
    `${API}${path}`,
    null,
    { headers, tags: { kind: "page", page, name: page } },
  ];
  const visit = (...calls) => {
    for (const r of http.batch(calls)) check(r, { "page loaded": (x) => x.status === 200 });
    sleep(1 + Math.random() * 3);
  };
  const org = `/orgs/${mine.org}`;

  visit(get("me", "/me"), get("dashboard", `${org}/dashboard`));
  visit(get("pulls", `${org}/pull-requests`));
  const pull = pick(mine.reviewed);
  visit(
    // Not the changed files, merge brief or Impact: those wait for GitHub, which this copy can't reach.
    get("pull", `${org}/pull-requests/${pull}`),
    get("review", `${org}/pull-requests/${pull}/review`),
  );
  visit(get("repos", `${org}/repos`));
  visit(get("graph", `${org}/repos/${pick(mine.repos)}/graph`));
  visit(get("ci", `${org}/ci-runs`), get("issues", `${org}/issues`));
  visit(get("analytics", `${org}/analytics`));

  group("someone else's workspace", () => {
    const other = world[(me.w + 1) % world.length];
    for (const path of [
      `/orgs/${other.org}/dashboard`, // not a member
      `${org}/pull-requests/${other.reviewed[0]}`, // their pull request through my workspace
      `${org}/repos/${other.repos[0]}/graph`,
    ]) {
      const r = http.get(`${API}${path}`, { headers, responseCallback: notFound, tags: { kind: "other", name: "other" } });
      if (!check(r, { "other workspace refused": (x) => x.status === 404 }) && r.status === 200) leaks.add(1);
    }
  });
}
