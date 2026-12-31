"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, reviewApi, type MergeBrief } from "@/lib/api";
import { ago } from "@/lib/format";
import { accessToken } from "@/lib/supabase/token";

/**
 * Posting the merge brief to GitHub. Always in two steps: read the exact comment, then confirm it.
 * The server posts only the text whose digest is sent back, so what is shown is what is posted.
 */
export function PostBrief({ orgId, prId, brief }: { orgId: string; prId: string; brief: MergeBrief }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const preview = useQuery({
    queryKey: ["org", orgId, "pull-request", prId, "brief-comment"],
    queryFn: async () => reviewApi.briefComment(await accessToken(), orgId, prId),
    enabled: open,
    gcTime: 0, // never confirm a text from earlier
  });
  const post = useMutation({
    mutationFn: async (digest: string) => reviewApi.postBrief(await accessToken(), orgId, prId, digest),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-request", prId, "brief"] });
    },
  });
  const begin = () => {
    post.reset();
    setOpen(true);
  };
  const readAgain = () => {
    post.reset();
    void preview.refetch();
  };
  const posted = post.data?.url ?? brief.comment_url;

  return (
    <div className="mt-4 border-t border-border pt-4 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {brief.can_comment && !open && (
          <Button size="sm" onClick={begin}>
            {posted ? "Update on GitHub" : "Post to GitHub"}
          </Button>
        )}
        {posted && (
          <a href={posted} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">
            Comment on GitHub, posted {ago(post.data?.posted_at ?? brief.commented_at)}
          </a>
        )}
        {post.isSuccess && (
          <span role="status" className="text-xs text-success">
            {post.data.updated ? "Updated." : "Posted."}
          </span>
        )}
      </div>
      {open && (
        <div role="region" aria-label="Comment to post" className="arrive space-y-3">
          {preview.isFetching && <LoadingState>Preparing the comment…</LoadingState>}
          {preview.isError && !preview.isFetching && (
            <ErrorState onRetry={() => preview.refetch()}>
              {preview.error instanceof ApiError ? preview.error.message : "Couldn’t prepare the comment."}
            </ErrorState>
          )}
          {preview.data && !preview.isFetching && !preview.isError && (
            <>
              <p>
                {preview.data.url
                  ? "This text will replace the comment already on the pull request."
                  : "This comment will be added to the pull request."}{" "}
                {preview.data.public ? (
                  <span className="text-warning">
                    The repository is public, so anyone can read it, including which files have serious findings.
                  </span>
                ) : (
                  "Everyone who can see the repository on GitHub can read it."
                )}
              </p>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-elevated px-3 py-2 font-mono text-xs">
                {preview.data.body}
              </pre>
            </>
          )}
          {post.isError && (
            <ErrorState>{post.error instanceof ApiError ? post.error.message : "Couldn’t post the comment."}</ErrorState>
          )}
          <div className="flex flex-wrap gap-2">
            {post.isError ? (
              <Button size="sm" onClick={readAgain}>
                Read it again
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                disabled={!preview.data || preview.isFetching || preview.isError || post.isPending}
                onClick={() => preview.data && post.mutate(preview.data.digest)}
              >
                {post.isPending ? "Posting…" : preview.data?.url ? "Update this comment" : "Post this comment"}
              </Button>
            )}
            <Button size="sm" disabled={post.isPending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
