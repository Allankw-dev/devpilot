"use client";

import { PageError, type PageErrorProps } from "@/components/page-error";

// A signed-in page crashed: the sidebar and top bar around it keep working.
export default function AppError(props: PageErrorProps) {
  return <PageError {...props} />;
}
