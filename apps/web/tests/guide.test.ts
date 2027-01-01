import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { config } from "@/lib/config";

const repository = join(process.cwd(), "../..");
const path = config.guideUrl.split("/blob/main/")[1];

it("the app's link to the guide leads to a file that exists", () => {
  expect(existsSync(join(repository, path))).toBe(true);
});

// The guide quotes these word for word. When a text changes in the app, change the guide too.
it.each([
  ["Loading your workspace…", "components/shell/workspace-provider.tsx"],
  ["No answer from the server", "lib/api.ts"],
  ["This page stopped working", "components/page-error.tsx"],
  ["AI search failed", "components/index-cell.tsx"],
  ["Connect GitHub", "components/integrations/wiring.tsx"],
  ["Sync now", "components/integrations/wiring.tsx"],
  ["Add an AI key", "components/integrations/wiring.tsx"],
  ["Delete this workspace", "components/settings/delete-workspace.tsx"],
])("the guide and the app both say “%s”", (text, file) => {
  expect(readFileSync(join(repository, path), "utf8")).toContain(text);
  expect(readFileSync(join(process.cwd(), file), "utf8")).toContain(text);
});
