# Plugins

DevPilot can be extended with plugins: tools, agents, analyzers, notifiers, model providers and more.
A plugin is a small program plus a `plugin.json` that says what it is and what it may do.

- [`docs/PLUGINS.md`](../docs/PLUGINS.md): the specification (manifest, permissions, how plugins run).
- [`examples/word-count`](examples/word-count): the smallest working plugin; start here.
- [`sdk/python`](sdk/python): a one-file helper for writing plugins in Python.

Check a plugin before you share it:

```powershell
cd apps\api
python -m app.plugins validate ..\..\plugins\examples\word-count
```

Run one tool of a plugin from the command line (development only, see the spec for the safer Docker runner):

```powershell
'{"text": "a b c"}' | python -m app.plugins run ..\..\plugins\examples\word-count --tool word_count --input - --runner subprocess
```

**Status:** the manifest format, permissions, validator, host client, runners and example are in. DevPilot's API
and worker do not run plugins yet. Nothing here executes third-party code inside the API.
