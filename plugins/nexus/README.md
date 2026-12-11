# Nexus plugin for Claude Code

Gives Claude the Nexus MCP server: search, read, list, query and write notes in your vault
(`search_notes`, `read_note`, `list_notes`, `list_folders`, `get_backlinks`, `list_tags`,
`get_recent_notes`, `query_notes`, `create_note`, `update_note`, `append_to_note`, `move_note`).
Notes cannot be deleted through it.

## Or connect by signing in

Claude (claude.ai, the desktop app and the phone app) can connect without a plugin or a token: in
Claude, open Settings, Connectors, Add custom connector, and enter your server's MCP URL, for
example `https://nexus.example.com/api/mcp`. You sign in to Nexus and choose the vault and what
Claude may do; Settings, AI assistants, Connected apps lists it, with Disconnect.

## Install

1. In Nexus, open Settings, AI assistants, and create a token. Pick read-only or read and write.
2. Add the plugin, either way:
   - Claude Code (CLI): `/plugin marketplace add SyahrulApr86/Nexus`, then `/plugin install nexus@nexus`.
   - Claude Code desktop: Plugins, Add, Add marketplace, enter `SyahrulApr86/Nexus`, then install
     `nexus`. Or Upload plugin with a zip of this folder.
3. When asked, paste the token. It is kept in secure storage, not in `settings.json`. Change the
   server address only if you run your own Nexus.

Revoke the token in Nexus to cut access; reconfigure the plugin with a new one.
