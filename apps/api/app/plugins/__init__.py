"""The plugin system: what a plugin says about itself (the manifest) and how we check it.

This package never runs plugin code. A plugin is a separate program that talks to DevPilot over
JSON lines (see docs/PLUGINS.md); here we only read and validate what it declares.
"""
