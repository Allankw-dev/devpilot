# Word count: the smallest useful plugin

A tool that counts the words, characters and lines in some text. It asks for **no permissions**, so it
can't read your code, reach the network or call the AI model. Read `plugin.json`, then `main.py`: the
whole plugin is about 20 lines.

## Try it

From the repository root, in PowerShell:

```powershell
cd apps\api
.venv\Scripts\Activate.ps1

# 1. check the manifest
python -m app.plugins validate ..\..\plugins\examples\word-count

# 2. talk to the plugin the way DevPilot does: one JSON message per line
cd ..\..\plugins\examples\word-count
$env:PYTHONPATH = "..\..\sdk\python"
'{"id":1,"method":"initialize"}','{"id":2,"method":"tool.call","params":{"extension":"word_count","input":{"text":"one two three"}}}','{"id":3,"method":"shutdown"}' | python main.py
```

You should see three replies, the second being `{"id": 2, "result": {"words": 3, "characters": 13, "lines": 1}}`.

To make your own, copy this folder, change the `id`, and edit `plugin.json` and `main.py`. See
[`docs/PLUGINS.md`](../../../docs/PLUGINS.md).
