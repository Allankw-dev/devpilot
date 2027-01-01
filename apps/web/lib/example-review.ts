import type { MergeBrief, PullRequestFiles, PullRequestImpact, PullRequestRow, Review } from "@/lib/api";
import answers from "@/lib/example-review.json";

/**
 * A made-up pull request and what the API answers about it. `apps/api/tests/test_public_example.py` writes the file from the API's own
 * answers and fails when the two differ, so its shape is the API's. Don't edit it by hand.
 */
export const EXAMPLE = answers as unknown as {
  row: PullRequestRow;
  review: Review;
  brief: MergeBrief;
  impact: PullRequestImpact;
  files: PullRequestFiles;
};

/** The finding that is wrong on purpose: the line above it already stops when there is no user. */
export const WRONG_FILE = "src/api/login.ts";
