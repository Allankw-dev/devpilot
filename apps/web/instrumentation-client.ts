// Next.js runs this in the browser before the page becomes interactive.
import { watchForCrashes } from "@/lib/error-tracking";

if (process.env.NEXT_PUBLIC_SENTRY_DSN) watchForCrashes();
