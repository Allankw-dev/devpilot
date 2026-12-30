import { ViewTransition } from "react";

/** Moving to another page fades the old one out; the new one then rises in (.rise). The sidebar stays where it is. */
export default function AppTemplate({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition enter="page" exit="page" default="none">
      {children}
    </ViewTransition>
  );
}
