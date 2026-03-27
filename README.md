# Claude Telegram Orchestrator

Telegram-first multi-session orchestration for Claude Code.

This project turns a Telegram bot into a frontend for local Claude Code sessions.

It supports two working modes:

- `DM mode`: one direct chat, one ongoing Claude session
- `Group mode`: private forum supergroups where `#general` is the intake lobby and each project topic gets its own Claude session

## Highlights

- one Telegram forum topic = one Claude session
- DM mode for a simpler single-session chat flow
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
- DMs and forum groups are handled differently on purpose.
- Telegram forum topics are mandatory in groups.
- `#general` receives new ideas and opens an inline launcher instead of creating a topic immediately.
- A project topic is bound to a Claude session ID stored in SQLite.
- In DMs, the bot keeps a single direct session for the allowed user.
- Each Telegram turn spawns a fresh `claude -p` process and resumes the bound session with `--resume`.
- Continuity comes from Claude session persistence, not from a permanently running terminal session.

## DM Mode vs Group Mode

### DM mode

- built for a simpler one-user, one-thread workflow
- the first plain message starts a direct Claude session automatically
- later messages continue that same session
- `/model`, `/effort`, `/project`, `/status`, `/handoff`, `/reset`, and `/resume` still work
- `/new` and `/projects` are intentionally unavailable

Best when:

- you want a lightweight personal chat with Claude
- you do not need one-topic-per-project separation

### Group mode

- built for the full orchestrator workflow
- requires a forum-enabled supergroup
- `#general` acts as a launcher instead of a work thread
- each project topic gets its own Claude session, runtime profile, and permission memory
- `/new` and `/projects` open project topics and browse existing workdirs

Best when:

- you want multiple concurrent project sessions
- you want topic-local permissions, handoffs, and resets
- you want a cleaner project-oriented operating model

## Requirements

- Node.js 25+
- Claude Code CLI installed and authenticated
- a Telegram bot token
- an allowed Telegram user ID
- optionally, one or more allowed Telegram forum supergroup IDs
- if you use groups:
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

`ALLOWED_GROUP_IDS` may be left empty if you want DM-only usage.

### Important flags

- `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=false`
  Safe mode. Tool permissions become inline approval cards in the originating topic.
- `CLAUDE_DANGEROUSLY_SKIP_PERMISSIONS=true`
  Claude turns bypass interactive permission prompts. Useful for trusted personal setups, but not a safe public default.

## Telegram UX

### DMs

- plain message -> starts or continues a single direct session
- `/new` -> not available in DMs
- `/projects` -> not available in DMs
- `/project ...` -> manages the workdir bound to the direct session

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

Available in DMs and groups:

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
- `/handoff`
- `/reset`
- `/resume`

Group-only:

- `/new [title or seed text]`
- `/projects`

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

- [src/index.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/index.ts): bot bootstrap and handler registration
- [src/bot/orchestrator.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/bot/orchestrator.ts): shared session orchestration and pending state flow
- [src/bot/handlers/commands.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/bot/handlers/commands.ts): command handlers with DM/group guardrails
- [src/bot/handlers/callbacks.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/bot/handlers/callbacks.ts): inline button callbacks
- [src/bot/handlers/messages.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/bot/handlers/messages.ts): plain-text message flow for DMs and forum topics
- [src/bot/session-service.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/bot/session-service.ts): Claude session lifecycle and persistence
- [src/bot/ui.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/bot/ui.ts): Telegram UI text, keyboards, and display helpers
- [src/bot/telegram.ts](/Volumes/SSD_Storage2TB/Users/luisnomad/Projects/claude-telegram/src/bot/telegram.ts): Telegram send/edit/chunking helpers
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
