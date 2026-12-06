# Plugins

DevPilot can be extended by the community: tools, agents, language analyzers, Git providers, workflow
triggers and actions, notifiers, model providers and repository-intelligence extensions.

**Status.** The manifest format, the permission list, the validator and a working example exist and are
tested. DevPilot does **not run plugins yet**: running a stranger's code safely needs the isolated
execution service (a sandbox) described below, and nothing here runs third-party code inside the API.
This document is the contract both sides are being built against.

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

*Planned; none of this runs yet.*

A plugin is a **separate process**, never code loaded into the API. The host starts it from `runtime.language`
and `runtime.entrypoint`, and talks to it over standard input and output, one JSON message per line
(`jsonrpc-stdio/1`):

| Message | Reply |
|---|---|
| `{"id": 1, "method": "initialize"}` | `{"id": 1, "result": {"plugin": "<id>", "protocol": "jsonrpc-stdio/1"}}` |
| `{"id": 2, "method": "tool.call", "params": {"extension": "<id>", "input": {...}}}` | `{"id": 2, "result": ...}` or an error |
| `{"id": 3, "method": "shutdown"}` | `{"id": 3, "result": {}}`, then the plugin exits |

Errors look like `{"id": 2, "error": {"code": -32000, "message": "..."}}`. Codes: `-32700` not JSON, `-32600`
not a valid request, `-32601` unknown method, `-32602` bad parameters, `-32000` the plugin itself said no. A
request line is limited to 1 MB. Standard output carries the protocol and nothing else; standard error is for
logs. The Python helper in [`plugins/sdk/python`](../plugins/sdk/python) implements all of this in one file.

The isolated execution service will run every plugin with: a non-root user, CPU, memory, disk and time limits,
a temporary directory that is deleted afterwards, **no DevPilot credentials in its environment**, no access to
the host's files or the Docker socket, and network access only to the hosts it declared. Calls that touch
DevPilot data go back through the API, which authorizes each one.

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
| Reaching internal services through `network:` | no wildcards, addresses, ports or internal names | enforced (the sandbox must still filter real connections) |
| A path that escapes the plugin folder | relative-path rule, symlink check | enforced |
| An oversized manifest or schema | 256 KB and 20 KB limits | enforced |
| A plugin that is incompatible with this DevPilot | explicit version range | enforced (check at install) |
| Plugin code running with the API's privileges | separate process in a sandbox | **not built** |
| Network access beyond the declared hosts | sandbox network rules | **not built** |
| A plugin acting without a person's say-so | per-call authorization and approvals | **not built** |
| A malicious plugin in a directory | signing, review, reporting | **not built** |

## Not done yet

The execution service, installation and the settings form, the plugin directory page, signing and
verification, the Node.js helper, and more examples (an analyzer, a notifier). See [`ROADMAP.md`](../ROADMAP.md).
