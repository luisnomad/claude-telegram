# Claude Telegram Orchestrator

Telegram-first multi-session orchestration for Claude Code.

This project turns a Telegram bot into a topic-aware frontend for local Claude Code sessions. It is built for private forum supergroups where `#general` acts as the intake lobby and each project topic gets its own Claude session.

## Highlights

- one Telegram forum topic = one Claude session
- `#general` is a launcher, not a long-lived work session
- inline launcher flow for `New Project` and `Use Existing`
- per-topic runtime profile:
  - model
  - effort
  - workdir
  - warning state
- same-topic permission approvals with explicit scopes:
  - `Once`
  - `Session`
  - `Topic`
- handoff files and fresh-session resets
- local context-pressure warning with one-tap `Handoff + Reset`
- `.env`-only allowlists with fail-closed access control

## How It Works

- The bot owns the Telegram token and is the only Telegram update consumer.
- Telegram forum topics are mandatory in groups.
- `#general` receives new ideas and opens an inline launcher instead of creating a topic immediately.
- A project topic is bound to a Claude session ID stored in SQLite.
- Each Telegram turn spawns a fresh `claude -p` process and resumes the bound session with `--resume`.
- Continuity comes from Claude session persistence, not from a permanently running terminal session.

## Requirements

- Node.js 25+
- Claude Code CLI installed and authenticated
- a Telegram bot token
- an allowed Telegram user ID
- an allowed Telegram forum supergroup ID
- the bot added as admin with topic management rights
- Telegram group privacy disabled in BotFather

## Setup

1. Copy `.env.example` to `.env`
2. Fill in the token, allowlists, and Claude path if needed
3. Install dependencies:

```bash
npm install
```

4. Start the bot:

```bash
npm run start
```

## Environment

```env
TELEGRAM_BOT_TOKEN=123456789:replace-me
ALLOWED_USER_IDS=123456789
ALLOWED_GROUP_IDS=-1001234567890
CLAUDE_BIN=claude
CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=false
CLAUDE_MODEL=sonnet
CLAUDE_EFFORT=medium
CLAUDE_WORKDIR=~/Projects
POLICY_FILE=./policy/model-policy.md
DATA_DIR=./data
```

### Important flags

- `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=false`
  Safe mode. Tool permissions become inline approval cards in the originating topic.
- `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=true`
  Claude turns bypass interactive permission prompts. Useful for trusted personal setups, but not a safe public default.

## Telegram UX

### `#general`

- plain message -> launcher card with:
  - `New Project`
  - `Use Existing`
  - `Cancel`
- `/new` -> explicit new topic flow
- `/projects` -> browse current and recent projects

### Project topics

- plain message -> routed to the bound Claude session
- topic title includes a compact runtime badge such as `[S]` or `[O:H]`
- project-bound topics prefer the folder name as the title
- generic titles are refined into short labels such as `Calendar review` or `Email checking`

## Commands

- `/new [title or seed text]`
- `/status`
- `/account`
- `/policy`
- `/models`
- `/model`
- `/model haiku|sonnet|sonnet[1m]|opus|opus[1m]`
- `/effort`
- `/effort low|medium|high|max`
- `/project`
- `/project find <query>`
- `/project use <path>`
- `/project new <name>`
- `/project bootstrap-identity`
- `/projects`
- `/handoff`
- `/reset`
- `/resume`

## Permissions

When dangerous mode is off, denied Claude tool calls are turned into inline approval cards in the same topic where the request originated.

Approval scopes:

- `Once`: continue the interrupted task only
- `Session`: remember approval for the current Claude session
- `Topic`: remember approval for the topic across future sessions

This keeps approvals in context, which matters when multiple project topics are active at the same time.

## Context Pressure

The bot tracks session pressure locally using:

- turn count
- cumulative output tokens
- cumulative cost
- heavy recent turns

When a topic crosses the warning threshold:

- the topic title gets a `⚠️` prefix
- the bot posts a warning card
- the warning card offers one-tap `Handoff + Reset`

This check is local and cheap. It does not spend extra Claude tokens just to decide whether to refresh the session.

## Identity Pattern

The bot supports an OpenClaw-like identity layout while staying compatible with Claude Code’s native file-loading model.

Recommended project files:

```md
CLAUDE.md
SOUL.md
IDENTITY.md
```

`CLAUDE.md` should import the others:

```md
@./SOUL.md
@./IDENTITY.md
```

Use `/project bootstrap-identity` in a bound project topic to scaffold those files safely.

## Runtime Policy

Model and 1M-context billing policy is loaded from [policy/model-policy.md](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/policy/model-policy.md).

The bot reads the local Claude subscription via `claude auth status` and uses that together with the policy file to warn about extra-billed model choices such as `sonnet[1m]`.

## Repository Map

- [src/index.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/index.ts): Telegram bot, routing, commands, callbacks
- [src/claude.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/claude.ts): Claude CLI runner, session turns, handoffs, title suggestions, pressure scoring
- [src/db.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/db.ts): SQLite persistence
- [src/projects.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/projects.ts): project discovery and filesystem binding
- [src/topic.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/topic.ts): Telegram forum helpers
- [src/markdown.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/markdown.ts): Markdown-to-Telegram HTML rendering
- [src/identity.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/identity.ts): identity-file scaffolding
- [src/access.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/access.ts): allowlist enforcement
- [policy/model-policy.md](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/policy/model-policy.md): runtime billing/model policy

## Notes

- This project does not share a bot token with the official Anthropic Telegram plugin.
- If startup fails with Telegram `409 Conflict`, another process is already polling the same bot token.
- The orchestrator is designed around local Claude Code subscriptions, not the Agent SDK / API-key path.
