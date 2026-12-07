# Plugins

DevPilot can be extended by the community: tools, agents, language analyzers, Git providers, workflow
triggers and actions, notifiers, model providers and repository-intelligence extensions.

**Status.** The manifest format, the permission list, the validator, a Python helper and an example exist and are
tested. So does the *host side*: a client that talks to a plugin process and cuts it off when it misbehaves,
a locked-down Docker command for running it, and a development runner. **None of it is connected to the
API or the worker yet**, so installing and running a plugin from the app is not possible today. The Docker
command has been tested as a command (every flag asserted) but, in development so far, never run against a real
Docker. You can try a plugin from the command line (see below).

## A plugin in one minute

A plugin is a folder:

```
my-plugin/
  plugin.json     what it is, what it offers, what it asks for
  main.py         the program (any file named by runtime.entrypoint)
```

Start from [`plugins/examples/word-count`](../plugins/examples/word-count), then check your work:

```powershell
cd apps\api
python -m app.plugins validate ..\..\path\to\my-plugin
```

The validator lists the problems it finds in plain words (one per field, so fix and run it again), and
prints the permissions a person would be agreeing to.

## The manifest (`plugin.json`)

A manifest is untrusted input from a stranger, so it is read strictly. **Unknown keys are errors** (a typo in
`permissions` must not silently mean "no permissions"), repeated keys are errors, and the file is limited to
256 KB.

| Field | Required | Rules |
|---|---|---|
| `manifest_version` | yes | `1` |
| `id` | yes | dotted lowercase name, 5 to 100 characters, like `acme.word-count` (letters, digits, hyphens) |
| `name` | yes | up to 80 characters |
| `version` | yes | plain `MAJOR.MINOR.PATCH` (no `v`, no `-beta`) |
| `description` | yes | up to 500 characters |
| `author` | yes | `name` (up to 80), optional `url` (https only) |
| `license` | yes | an SPDX identifier such as `Apache-2.0` or `MIT` |
| `homepage` | no | https address |
| `compatibility.devpilot` | yes | an explicit range such as `>=0.1.0,<0.2.0` (see below) |
| `runtime` | yes | `type` `process`, `language` `python` or `node`, `entrypoint`, `protocol` `jsonrpc-stdio/1` |
| `extensions` | yes | 1 to 20 things the plugin offers (see below); ids must be unique |
| `permissions` | no | up to 30, from the closed list below; none means it can do nothing but compute |
| `config` | no | up to 30 settings a person fills in; types `string`, `secret`, `boolean`, `number` |

**A manifest can never supply a command line.** `runtime` names a language and an entry file; the host decides
how to start it. The entry file must be a plain relative path inside the plugin folder (no `..`, no absolute
path, no drive letter, no backslashes), and a symlink that leads outside the folder is refused.

### Extension types

Each entry in `extensions` has a `type`, an `id` (lowercase letters, digits, underscores), a `name` and a
`description`.

| Type | What it adds |
|---|---|
| `tool` | something an agent or a person can call with input (needs an `input_schema` describing an object, at most 20 KB) |
| `agent` | a specialist the orchestrator can assign work to |
| `analyzer` | a language or code analyzer that produces findings |
| `git_provider` | a Git host beyond GitHub (must declare its `network:<host>`) |
| `workflow_trigger` | an event that can start an automation |
| `workflow_action` | a step an automation can run |
| `notifier` | a way to tell people things, such as chat or email (must declare its `network:<host>`) |
| `model_provider` | an AI model provider (must declare its `network:<host>`) |
| `retrieval` | an extension to repository intelligence (indexing, ranking, relationships) |

An extension that exists to talk to an outside service (`git_provider`, `notifier`, `model_provider`) must
declare which one, with a `network:<host>` permission.

## Permissions

A **closed list**: anything else is refused. Declaring a permission is a *request*, not a grant. The host will
check every call against the plugin's declaration, against what the organization allows, and, for the ones
marked "approval", against a person's approval at the moment of use. An agent never gets to do something
just because another agent asked.

| Permission | Risk | What it means |
|---|---|---|
| `repository.read` | medium | read files and code chunks of the repositories the person selects for it |
| `repository.search` | medium | search the code index of the selected repositories |
| `pull_request.read` | medium | read pull requests and their diffs in selected repositories |
| `issues.read` | medium | read issues in selected repositories |
| `ci.read` | medium | read CI runs and their logs (logs can contain secrets) |
| `ai.generate` | medium | ask the AI model your organization configured (counts against its usage limits) |
| `notifications.send` | low | send a notification through DevPilot |
| `pull_request.comment` | high, **approval** | post a comment on a pull request; a person approves each one first |
| `network:<host>` | high | make network requests to one named host, for example `network:api.slack.com` |

`network:<host>` takes one lowercase public DNS name per permission. **No wildcards, no IP addresses, no ports
or paths, no single-label names, and no internal names** (`localhost`, `.local`, `.internal` and similar).
Needing three hosts means declaring three permissions, so a person can see exactly where it can reach.

There is deliberately no permission to modify a repository, push, merge or delete. A plugin that wants to
propose a change has to hand it to a person.

## Versions and compatibility

`version` is `MAJOR.MINOR.PATCH` and compares as numbers (1.10.0 is newer than 1.9.0). `compatibility.devpilot`
is a list of comparisons joined by commas, using `>=`, `>`, `<=`, `<` or `==`, for example `>=0.1.0,<0.2.0`.
There is no `*`, `^`, `~` or `latest`: a plugin says exactly which DevPilot versions it was written for, and the
host refuses it on any other.

## How plugins run

A plugin is a **separate process**, never code loaded into the API. The host starts it from `runtime.language`
and `runtime.entrypoint`, and talks to it over standard input and output, one JSON message per line
(`jsonrpc-stdio/1`):

| Message | Reply |
|---|---|
| `{"id": 1, "method": "initialize"}` | `{"id": 1, "result": {"plugin": "<id>", "protocol": "jsonrpc-stdio/1"}}` |
| `{"id": 2, "method": "tool.call", "params": {"extension": "<id>", "input": {...}}}` | `{"id": 2, "result": ...}` or an error |
| `{"id": 3, "method": "shutdown"}` | `{"id": 3, "result": {}}`, then the plugin exits |

Errors look like `{"id": 2, "error": {"code": -32000, "message": "..."}}`. Codes: `-32700` not JSON, `-32600`
not a valid request, `-32601` unknown method, `-32602` bad parameters, `-32000` the plugin itself said no.
Standard output carries the protocol and nothing else; standard error is for logs. The Python helper in
[`plugins/sdk/python`](../plugins/sdk/python) implements all of this in one file. In version 1 of the protocol a
plugin only *answers*: it cannot call back into DevPilot, so it sees only the input the host chooses to send.

### The host side (`app/plugins/host`)

`PluginClient` starts a plugin through a runner and treats everything it sends as hostile:

- every wait has a **deadline** (`startup_seconds`, `call_seconds`), so a plugin that hangs or drips data forever
  cannot hang the host; one call at a time per plugin;
- one message may not exceed `max_message_bytes` (read in bounded pieces, so an endless line cannot fill memory)
  and one call may not produce more than `max_output_bytes_per_call`, empty lines included;
- a reply must be a JSON object answering *that* request, with exactly one of `result` or `error`, and the plugin
  must introduce itself as the plugin and protocol the manifest declares;
- the host only ever asks for a tool the manifest declares;
- at the first violation (`timeout`, `oversize_message`, `output_flood`, `invalid_json`, `protocol`, `crashed`)
  the process and anything it started is **killed**, and the caller gets a `PluginViolation`. An error the
  plugin reports itself arrives as a `PluginToolError` with its message cut to 500 characters;
- what a plugin writes to standard error is kept (the last 64 KB) for its author and the logs, and never shown
  to the person who made the call.

Default limits (`Limits`): 10 s to start, 30 s per call, 256 MB memory, 10 MB largest file, 64 open files, 64
processes, half a CPU, 1 MB per message, 4 MB of output per call.

### Runners

| Runner | For | What it does |
|---|---|---|
| `DockerRunner` | real use | a locked-down container, below |
| `SubprocessRunner` | developing a plugin on your own machine | an empty environment, a throwaway working folder, memory, CPU-time and file-size limits (Linux and macOS), deadlines. **Not a security boundary**: the plugin runs as you, with your files and network. It refuses any plugin that asks for permissions rather than pretend to enforce them |

The Docker command (`DockerRunner.command`; each line is asserted by a test): no network at all
(`--network none`), a read-only root filesystem, `--cap-drop ALL`, `no-new-privileges`, a non-root user
(`65534`), memory with no swap, process, CPU and open-file limits, a small non-executable scratch space,
exactly two **read-only** mounts (the plugin and the helper library), **no environment of ours** (only three
fixed variables), no credentials, no Docker socket, and `--pull never` so nothing is fetched at run time.
Setting `runtime="runsc"` runs it under gVisor, a much stronger boundary, if it is installed. A plugin that asks
for `network:<host>` is **refused**, because letting through only the declared hosts needs an egress proxy that
does not exist yet; until then no plugin gets any network.

Try one from the command line (from `apps\api`):

```powershell
'{"text": "a b c"}' | python -m app.plugins run ..\..\plugins\examples\word-count --tool word_count --input - --runner subprocess
```

`--runner docker` is the default and needs Docker and the `python:3.12-slim` image already pulled.

## Install, configure, remove

*Planned.* Installing shows the person the permission summary (what `python -m app.plugins validate` prints)
and asks them to confirm. `config` fields become a settings form; `secret` values are stored encrypted and
never shown again. Removing a plugin deletes its settings and revokes everything it was granted.

## What is enforced today, and what is not

| Threat | Control | Status |
|---|---|---|
| A manifest that asks to run an arbitrary command | there is no field for one | enforced (validator) |
| A typo or hidden key that changes meaning | unknown and repeated keys are errors | enforced |
| Asking for more power than listed | closed permission list | enforced |
| Reaching internal services through `network:` | no wildcards, addresses, ports or internal names | enforced |
| A path that escapes the plugin folder | relative-path rule, symlink check | enforced |
| An oversized manifest or schema | 256 KB and 20 KB limits | enforced |
| A plugin that is incompatible with this DevPilot | explicit version range | check available; not yet applied at install |
| A plugin that hangs, drips data, floods output or sends huge lines | deadlines and size caps, then kill | enforced and tested with real misbehaving processes |
| A plugin that lies about who it is, or answers the wrong request | handshake and reply checks | enforced and tested |
| A plugin reading our secrets from the environment | empty environment (dev runner); three fixed variables (Docker) | enforced and tested |
| Plugin code running with the API's privileges | separate process; locked-down Docker container | command tested; **never run against a real Docker in development** |
| Network access | no network at all; plugins asking for `network:` are refused | enforced by refusal (no egress proxy yet) |
| A plugin touching the host's files | read-only mounts of the plugin and helper only | command tested |
| A plugin acting without a person's say-so | per-call authorization and approvals | **not built** (protocol v1 gives a plugin no way to act: it only answers) |
| A malicious plugin in a directory | signing, review, reporting | **not built** |
| A container escape | gVisor (`runtime="runsc"`) as an option | **not evaluated** |

## Not done yet

- Connecting the host to the API and a worker: where installed plugins are stored, running a call as a job, usage and
  cost accounting, a pool of warm processes, concurrency limits per organization.
- Installing and configuring from the app (the permission summary, the settings form, encrypted secrets), removal.
- The egress proxy that would allow `network:<host>`, a reviewed seccomp profile, image pinning by digest, and
  an evaluation of gVisor or a microVM.
- Running the Docker command against a real Docker in CI, and the development runner's limits on Windows (it has
  deadlines and output caps there, but no memory, CPU or file-size limits).
- Signing and verification, the plugin directory page, the Node.js helper and more examples.

See [`ROADMAP.md`](../ROADMAP.md).
