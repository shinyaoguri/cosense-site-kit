@AGENTS.md

## Claude Code 固有

- コミットメッセージと PR 本文に、Claude のセッションへのリンク (`Claude-Session:` 行・`claude.ai/code/session_…`・
  「project thread」の `claude.ai/code/project/…`) を入れない。エージェントとモデルの署名は残す。
  `.claude/settings.json` の `attribution.sessionUrl` でも止めているが、Project のスレッドなど、この設定の一部しか読まれないセッションがある
