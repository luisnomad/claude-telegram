# AGENTS

Maintainer guidance for the Claude Telegram Orchestrator.

## Project Intent

This repository provides a Telegram-first orchestration layer for local Claude Code usage.

Core product assumptions:

- the bot owns the Telegram token
- forum topics are mandatory in groups
- `#general` is a launcher, not a persistent work session
- one project topic maps to one Claude session
- one Telegram turn maps to one fresh Claude CLI process invocation
- continuity comes from Claude session persistence via `--resume`

## Current State

Implemented capabilities:

- fail-closed `.env` allowlists for users and groups
- automatic exit from unauthorized groups
- forum-only operation in groups
- launcher flow in `#general`
- per-topic Claude session binding in SQLite
- per-topic model, effort, workdir, and warning profile
- project discovery and binding under a configurable root
- markdown handoffs and topic resets
- topic-title refinement
- local context-pressure warnings with one-tap `Handoff + Reset`
- same-topic permission approvals with `Once`, `Session`, and `Topic` scopes
- subscription-aware model policy warnings loaded from markdown at runtime
- OpenClaw-like identity bootstrap using `CLAUDE.md`, `SOUL.md`, and `IDENTITY.md`

## Important Design Decisions

### Telegram

- only one backend may consume updates for a bot token
- this project should not share a token with Anthropic’s official Telegram plugin
- access control is `.env`-driven only
- mention gating is disabled
- privacy mode in BotFather must be off

### Claude runtime

- target local Claude Code CLI authenticated with the user’s subscription
- do not depend on Agent SDK for core orchestration
- default model is `sonnet`
- 1M-context billing warnings must be policy-backed, subscription-aware, and conservative

### Permission UX

- safe mode should keep approvals in the same originating topic
- dangerous mode is optional and controlled by `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS`
- approval scope matters:
  - `Once` for a single continuation
  - `Session` for the current Claude session only
  - `Topic` for future turns and future sessions in the topic

## Where Things Live

- [README.md](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/README.md): public-facing project guide
- [src/index.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/index.ts): main bot entrypoint, routing, commands, callbacks
- [src/claude.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/claude.ts): Claude CLI integration, streamed turns, handoffs, title suggestions, pressure scoring
- [src/db.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/db.ts): SQLite schema and persistence helpers
- [src/access.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/access.ts): allowlist enforcement
- [src/projects.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/projects.ts): project lookup, creation, and binding
- [src/topic.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/topic.ts): forum-topic helpers
- [src/markdown.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/markdown.ts): Markdown rendering for Telegram HTML replies
- [src/identity.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/identity.ts): identity scaffolding
- [src/policy.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/policy.ts): runtime policy loading
- [policy/model-policy.md](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/policy/model-policy.md): current verified model/billing policy
- [skills/verify-model-policy/SKILL.md](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/skills/verify-model-policy/SKILL.md): repeatable policy verification workflow

## Files Claude Should See

This repo uses standard Claude Code guidance files:

- [CLAUDE.md](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/CLAUDE.md)
- [SOUL.md](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/SOUL.md)
- [IDENTITY.md](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/IDENTITY.md)

`CLAUDE.md` should import the other two and can also import this file when fuller maintenance context is useful.

Role split:

- `SOUL.md`: tone, personality, boundaries, vibe
- `IDENTITY.md`: persona metadata
- `CLAUDE.md`: glue file and local guidance
- `AGENTS.md`: maintainer context

## Working Rules For Future Changes

- keep the README focused on actual behavior, not plans
- keep AGENTS as maintainer context, architecture notes, and file map
- keep policy-sensitive model rules in markdown, not hardcoded prose
- prefer topic-local UX over DM detours for project work
- preserve fail-closed access behavior
- do not silently broaden permission memory or access scope
- treat billing and model availability as temporally unstable and re-verify against official docs when touched

## Release Readiness Focus

The next major review area is security and hardening, not feature planning.
