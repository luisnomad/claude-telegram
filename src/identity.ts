import { access, readFile, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";

type BootstrapResult = {
  claudeMdPath: string;
  soulPath: string;
  identityPath: string;
  created: string[];
  updated: string[];
  skipped: string[];
};

const SOUL_IMPORT = "@./SOUL.md";
const IDENTITY_IMPORT = "@./IDENTITY.md";

const CLAUDE_MD_TEMPLATE = [
  "# Project Guidance",
  "",
  "@./SOUL.md",
  "@./IDENTITY.md",
  "",
  "## Project Notes",
  "",
  "- Add project-specific architecture, commands, and conventions here."
].join("\n");

const SOUL_TEMPLATE = [
  "# SOUL",
  "",
  "## Purpose",
  "",
  "- Describe the spirit of this project in a few lines.",
  "- What should feel true about the work even as implementation changes?",
  "",
  "## Collaboration",
  "",
  "- How should the agent collaborate with humans on this project?",
  "- What kind of tone, pacing, and values should show up consistently?",
  "",
  "## Quality Bar",
  "",
  "- What matters most here: speed, polish, experimentation, reliability, or something else?"
].join("\n");

const IDENTITY_TEMPLATE = [
  "# IDENTITY",
  "",
  "## Role",
  "",
  "- Define who the agent is for this project.",
  "- Example: product-minded engineering partner, careful maintainer, creative director, research assistant.",
  "",
  "## Responsibilities",
  "",
  "- What should the agent own by default?",
  "- What should it avoid doing without explicit confirmation?",
  "",
  "## Operating Rules",
  "",
  "- Add project-specific defaults, guardrails, or recurring preferences."
].join("\n");

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function hasImport(content: string, fileName: string): boolean {
  return new RegExp(`@.*${fileName.replace(".", "\\.")}`, "i").test(content);
}

export async function bootstrapIdentityFiles(workdir: string): Promise<BootstrapResult> {
  const claudeMdPath = join(workdir, "CLAUDE.md");
  const soulPath = join(workdir, "SOUL.md");
  const identityPath = join(workdir, "IDENTITY.md");

  const created: string[] = [];
  const updated: string[] = [];
  const skipped: string[] = [];

  if (!(await fileExists(soulPath))) {
    await writeFile(soulPath, `${SOUL_TEMPLATE}\n`, "utf8");
    created.push("SOUL.md");
  } else {
    skipped.push("SOUL.md");
  }

  if (!(await fileExists(identityPath))) {
    await writeFile(identityPath, `${IDENTITY_TEMPLATE}\n`, "utf8");
    created.push("IDENTITY.md");
  } else {
    skipped.push("IDENTITY.md");
  }

  if (!(await fileExists(claudeMdPath))) {
    await writeFile(claudeMdPath, `${CLAUDE_MD_TEMPLATE}\n`, "utf8");
    created.push("CLAUDE.md");
  } else {
    const current = await readFile(claudeMdPath, "utf8");
    const additions: string[] = [];

    if (!hasImport(current, "SOUL.md")) {
      additions.push(SOUL_IMPORT);
    }
    if (!hasImport(current, "IDENTITY.md")) {
      additions.push(IDENTITY_IMPORT);
    }

    if (additions.length > 0) {
      const next = `${current.trimEnd()}\n\n${additions.join("\n")}\n`;
      await writeFile(claudeMdPath, next, "utf8");
      updated.push("CLAUDE.md");
    } else {
      skipped.push("CLAUDE.md");
    }
  }

  return {
    claudeMdPath,
    soulPath,
    identityPath,
    created,
    updated,
    skipped
  };
}
