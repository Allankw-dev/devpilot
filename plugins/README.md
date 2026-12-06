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

**Status:** the manifest format, permission list, validator and example are in. DevPilot does not
*run* plugins yet, because that needs the sandbox described in the spec. Nothing here executes
third-party code inside the API.
