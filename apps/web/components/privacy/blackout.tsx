/** A file as the AI gets it: the line that looks like a password is covered before anything leaves. Example, and labelled as one. */
export function Blackout() {
  return (
    <figure className="w-full max-w-md">
      <div role="img" aria-label="Example: four lines of code. The one that holds a password is blacked out." className="rounded-lg border border-border-strong/60 bg-card p-5 font-mono text-[0.8125rem] leading-7 shadow-menu">
        <p>
          <span className="text-primary">export const</span> shop = connect({"{"}
        </p>
        <p className="pl-5">host: &quot;db.example&quot;,</p>
        <p className="relative pl-5">
          <span aria-hidden className="blackout absolute -left-1 right-8 top-1 h-5 rounded-[3px] bg-foreground" />
          <span className="invisible">withheld</span>
        </p>
        <p>{"});"}</p>
      </div>
      <figcaption className="mt-4 text-sm leading-relaxed text-muted-foreground">
        Lines that look like a password or a key are left out before code is saved or sent to an AI. That is a safety net, not a guarantee.
      </figcaption>
    </figure>
  );
}
