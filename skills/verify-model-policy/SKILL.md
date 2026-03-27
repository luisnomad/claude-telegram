---
name: verify-model-policy
description: Verify Claude Code model, effort, and 1M-context billing policy against official Claude docs, then update policy/model-policy.md with the current verified rules and date. Use when model availability, effort support, subscription behavior, or extra-usage billing may have changed.
---

# Verify Model Policy

Use this skill when the orchestrator's model/billing policy may be stale.

## Goal

Confirm the current Claude Code policy from official docs, then update [policy/model-policy.md](../../policy/model-policy.md).

## Required sources

Use official Anthropic/Claude Code docs only:

- `https://code.claude.com/docs/en/model-config`
- other official Anthropic docs only if needed for clarification

## What to verify

- supported model aliases
- effort support by model
- `max` effort restrictions
- `sonnet[1m]` and `opus[1m]` availability
- subscription behavior for 1M context
- any wording changes that affect user-facing warnings

## Update rules

- update `verifiedAt`
- update `sourceUrl` if the canonical doc moved
- update subscription summaries conservatively
- if uncertain, set the stricter billing warning
- do not rely on memory
- include concrete dates in any note about policy changes

## Deliverable

Update only the policy file unless code changes are required to support a newly documented rule.
