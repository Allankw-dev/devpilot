# Asking questions about your code

Ask in plain language and get an answer that cites the files and lines it used.

## Try it

1. Index at least one repository (`docs/INDEXING.md`).
2. Open **Assistant**, type a question (or click an example),
   optionally choose one repository, and press **Ask** (or Ctrl+Enter).
3. Click a `[1]` marker or an entry under **Sources** to open those exact lines on GitHub.

Members, admins and owners can ask. Viewers cannot, because every question costs tokens.

Good questions: "Where is authentication implemented?", "How does the API handle errors?",
"Which external services does this use?", "Give me a technical overview". Choosing one repository
works better for overview questions, because DevPilot then also gives the model the repository's file list.

## How an answer is made

1. Your question is embedded and the closest pieces of code are found (the same search as **Search
   code**), only within your organization. Identical copies are collapsed.
2. Those pieces, up to `ASK_TOP_K` and `ASK_MAX_CONTEXT_CHARS`, are numbered and given to the
   configured model (`GEMINI_MODEL`). The model never sees the whole repository.
   No single file supplies more than `ASK_MAX_CHUNKS_PER_FILE` of them (default 3), so a long README
   can't crowd out the actual code.
3. The model must answer only from those sources and cite them as `[1]`, `[2]`. Sources are labelled
   **code** or **documentation**, and the model is told that documentation shows what the docs
   *claim*, not what the code does. An answer that rests only on a README should say so and should not
   claim high confidence.
4. DevPilot checks the citations. A number that doesn't match a real source is removed, so the model
   can't point at something it wasn't given. Real citations are renumbered 1, 2, 3... in order of first
   use, so the answer reads cleanly.

Each citation links to its lines on GitHub **at the commit they were indexed at**, so the link shows
exactly what the answer quoted even after the branch has moved on. (While a re-index is running, each file
links to the commit its saved lines came from.) Citations in answers saved before this was recorded, and
files indexed before it, link to the default branch instead, where the lines may have moved; re-indexing
fixes the latter. Search results link the same way.

The answer also carries a **confidence** (high / medium / low) and, when the code found doesn't cover
the question, a note saying what is missing. **Low confidence or a "not covered" note usually means the
relevant code wasn't retrieved**: try a more specific question, choose the repository, or re-index.

## Questions about what depends on what

Search finds code that *looks like* the question. The files that import a function usually share no
words with "what could break if I change it?", so search misses them. For a question about impact or
dependencies (it mentions break, affect, depend, import, callers, "used by", "safe to remove", a
rename, a cycle, and the like) DevPilot also gives the model facts from the dependency graph
(`docs/INDEXING.md`), for the best-matching Python, JavaScript and TypeScript files:

- **Import statements as sources.** One numbered source per statement, such as "billing/api.py line 1
  imports billing/charge.py". Each is a real file and line, cited and checked like any other source,
  and its citation has `kind: "import"`, so the reader can click through to that line. They are added
  after the code search found, so they never take its place in the context budget.
- **A short summary computed by DevPilot, not by the model:** how many files import each file directly
  and how many more are reached through them. The model may repeat its counts and names, and is told to
  say they come from imports.

The model is also told what imports cannot show: other languages, imports built at run time and code
reached some other way. It must not say a change is safe or that nothing else is affected.

Other questions are unchanged and cost nothing extra. If the graph cannot be read, the question is
answered without it. Turn it off with `ASK_USE_DEPENDENCY_GRAPH=false`.

## Limits you should know about

- It answers from the best-matching pieces of code, not from reading everything. Questions about
  the whole repository ("find all bugs", "list unused code", "find duplicates") are only as good as
  the pieces retrieved. Treat those answers as leads, not audits.
- Overview questions lean on READMEs because they summarise well. If the answer says "according to the
  README", it is repeating documentation, not verified code. Ask about specific behaviour ("how does
  deposit validate the amount?") to make it read the code.
- It sees only indexed files. Excluded files, secrets and files over the size limit are invisible.
- Each question is separate: there is no conversation memory yet.
- Answers are not saved. Reloading the page clears them.
- AI can be wrong. The answer shows its sources so you can check them.

## Safety

- Code, comments and file names are untrusted text. They are wrapped so the model treats them as
  data, but this reduces the risk and does not remove it. The model can only produce text: nothing it
  says is executed or sent to GitHub.
- The answer is displayed as plain text. Model output can never inject HTML, scripts or links;
  only validated citation numbers become links.
- Search and answers are limited to your organization.
- One person can ask `ASK_RATE_LIMIT_PER_MINUTE` questions a minute (default 10). The limit is
  taken before the AI is called, so many questions sent at once can't get past it. See `docs/USAGE.md`.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `ASK_TOP_K` | 12 | pieces of code given to the model |
| `ASK_MAX_CHUNKS_PER_FILE` | 3 | most pieces taken from any one file |
| `ASK_MAX_CONTEXT_CHARS` | 28000 | budget for those pieces (about 7k tokens) |
| `ASK_MAX_OUTPUT_TOKENS` | 8192 | answer size, including the model's hidden reasoning |
| `ASK_RATE_LIMIT_PER_MINUTE` | 10 | per person |
| `ASK_USE_DEPENDENCY_GRAPH` | true | add import facts to questions about dependencies |
| `ASK_GRAPH_MAX_FILES` | 3 | best-matching files whose imports are looked up |
| `ASK_GRAPH_MAX_LINES` | 12 | import statements given to the model, as numbered sources |
| `ASK_FOLLOW_UP_TURNS` | 3 | earlier questions and answers a conversation passes on (0: none) |
| `ASK_FOLLOW_UP_MAX_CHARS` | 6000 | budget for them |

## Troubleshooting

| You see | Likely cause |
|---|---|
| "Nothing is indexed to answer from" | no repository has finished indexing |
| "The AI provider rejected the API key" or `bad_request` | check `GEMINI_MODEL` is a chat model (`docs/AI.md`) |
| "cut off before the JSON was complete" | raise `ASK_MAX_OUTPUT_TOKENS` |
| "The AI provider is rate limiting us" / 503 "high demand" | Google is busy: wait and retry |
| A confident-sounding but wrong answer | check the cited lines; re-index if the code changed |


## Conversations (Assistant page)

The **Assistant** page keeps your questions and answers as saved conversations.

- A conversation can be about one indexed repository or all of them. The choice is fixed when it
  starts.
- Conversations are **private to you**: no other member, admins included, can see them.
- A question and its answer are saved together and only when the answer succeeded. A failed
  attempt can be retried and leaves nothing behind.
- **Follow-ups.** A new question takes your last `ASK_FOLLOW_UP_TURNS` questions and answers along
  (default 3), so "And where is that tested?" knows what "that" is. They are context only:
  - The answer still rests on the code found for *this* question, and only that code can be cited.
  - The earlier answers' `[1]`-style numbers are replaced with the file and lines they pointed at,
    so an old `[1]` can't be mistaken for a new source.
  - The history is wrapped as untrusted data and cut to `ASK_FOLLOW_UP_MAX_CHARS`, newest turns
    first.
  - The code search looks for the new question plus the previous one, because a short follow-up
    names nothing to search for.

  **Generate again** uses only the turns before the question it re-asks. Setting
  `ASK_FOLLOW_UP_TURNS=0` turns follow-ups off, and the page then says each question stands on its
  own. A question asked outside a conversation (`POST /ask`) never has history.
- Answers arrive whole (not streamed) because their citations are checked against the code
  first. There is no Stop button for the same reason.
- **Generate again** re-asks the latest question and replaces the latest answer. It uses AI
  tokens, so it only runs when you click it.
- One conversation holds at most 100 messages; start a new one after that.
- Delete a conversation from its page. This removes its messages for good.
