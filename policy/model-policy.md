---
verifiedAt: 2026-03-25
sourceUrl: https://code.claude.com/docs/en/model-config
notes:
  - Edit this file to update billing guardrails without redeploying code.
  - Re-verify against official Claude Code docs before changing 1M context policy.
subscriptionRules:
  max:
    sonnet1mExtraUsage: true
    opus1mExtraUsage: false
    summary: On current Claude Code docs, this subscription includes `opus[1m]`, while `sonnet[1m]` requires extra usage.
  pro:
    sonnet1mExtraUsage: true
    opus1mExtraUsage: true
    summary: On current Claude Code docs, both `sonnet[1m]` and `opus[1m]` require extra usage on Pro.
  team:
    sonnet1mExtraUsage: true
    opus1mExtraUsage: false
    summary: On current Claude Code docs, Team plans include `opus[1m]`, while `sonnet[1m]` requires extra usage.
  enterprise:
    sonnet1mExtraUsage: true
    opus1mExtraUsage: false
    summary: On current Claude Code docs, Enterprise includes `opus[1m]`, while `sonnet[1m]` requires extra usage.
  unknown:
    sonnet1mExtraUsage: true
    opus1mExtraUsage: true
    summary: Subscription-specific 1M billing could not be determined confidently, so treat both 1M variants as potentially extra-billed.
---

# Model Policy

This file is the runtime policy source for subscription-aware 1M-context warnings.

The bot reads the frontmatter at startup and on `/policy` / `/account` refreshes.

Safe editing rules:

- keep `verifiedAt` current
- keep `sourceUrl` pointed at the official Claude Code model config docs
- only change subscription rules after re-checking the docs
- prefer conservative rules when uncertain
