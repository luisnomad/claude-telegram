import type { Dirent } from "node:fs";
import { mkdir, readdir, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";

const PROJECT_MARKERS = [
  ".git",
  "package.json",
  "bun.lock",
  "bunfig.toml",
  "tsconfig.json",
  "Cargo.toml",
  "pyproject.toml",
  "go.mod",
  "Gemfile",
  "Podfile"
];

export type ProjectMatch = {
  path: string;
  score: number;
  reason: string;
  modifiedAtMs: number;
};

export async function ensureExistingDirectory(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isDirectory();
  } catch {
    return false;
  }
}

export async function createProjectDirectory(root: string, name: string): Promise<string> {
  const sanitized = sanitizeProjectName(name);
  const path = resolve(root, sanitized);
  await mkdir(path, { recursive: true });
  return path;
}

export function resolveProjectPath(root: string, input: string): string {
  if (input.startsWith("~/")) {
    return resolve(process.env.HOME ?? root, input.slice(2));
  }

  return isAbsolute(input) ? resolve(input) : resolve(root, input);
}

export async function findProjectMatches(
  root: string,
  query: string,
  options?: {
    excludePaths?: Set<string>;
  }
): Promise<ProjectMatch[]> {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return [];
  }

  const results: ProjectMatch[] = [];
  await walk(root, 0, results, normalizedQuery, options?.excludePaths ?? new Set());

  return results
    .sort((a, b) => b.score - a.score || b.modifiedAtMs - a.modifiedAtMs || a.path.localeCompare(b.path));
}

export async function listRecentProjects(
  root: string,
  options?: {
    excludePaths?: Set<string>;
  }
): Promise<ProjectMatch[]> {
  const results: ProjectMatch[] = [];
  await listTopLevelProjects(root, results, options?.excludePaths ?? new Set());

  return results
    .sort((a, b) => b.modifiedAtMs - a.modifiedAtMs || b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, 100);
}

function sanitizeProjectName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "new-project";
}

async function listTopLevelProjects(
  root: string,
  results: ProjectMatch[],
  excludePaths: Set<string>
): Promise<void> {
  let entries: Dirent[];
  try {
    entries = (await readdir(root, { withFileTypes: true, encoding: "utf8" })) as Dirent[];
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    if (entry.name.startsWith(".")) {
      continue;
    }

    const path = join(root, entry.name);
    if (excludePaths.has(path)) {
      continue;
    }

    let childEntries: Dirent[];
    let directoryInfo: Awaited<ReturnType<typeof stat>> | null = null;
    try {
      childEntries = (await readdir(path, { withFileTypes: true, encoding: "utf8" })) as Dirent[];
      directoryInfo = await stat(path);
    } catch {
      continue;
    }

    const names = new Set(childEntries.map(child => child.name));
    const looksLikeProject = PROJECT_MARKERS.some(marker => names.has(marker));
    results.push({
      path,
      score: looksLikeProject ? 25 : 5,
      reason: looksLikeProject ? "project markers found" : "top-level folder",
      modifiedAtMs: directoryInfo?.mtimeMs ?? 0
    });
  }
}

async function walk(
  root: string,
  depth: number,
  results: ProjectMatch[],
  query: string,
  excludePaths: Set<string>
): Promise<void> {
  if (depth > 4 || results.length > 64) {
    return;
  }

  let entries: Dirent[];
  try {
    entries = (await readdir(root, { withFileTypes: true, encoding: "utf8" })) as Dirent[];
  } catch {
    return;
  }

  let directoryInfo: Awaited<ReturnType<typeof stat>> | null = null;
  try {
    directoryInfo = await stat(root);
  } catch {
    directoryInfo = null;
  }

  const names = new Set(entries.map(entry => entry.name));
  const base = basename(root).toLowerCase();
  const looksLikeProject = PROJECT_MARKERS.some(marker => names.has(marker));

  const score = scoreDirectory(base, query, looksLikeProject);
  if (score > 0 && !excludePaths.has(root)) {
    results.push({
      path: root,
      score,
      reason: looksLikeProject ? "project markers found" : "name match",
      modifiedAtMs: directoryInfo?.mtimeMs ?? 0
    });
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    if (entry.name.startsWith(".") && entry.name !== ".git") {
      continue;
    }

    await walk(join(root, entry.name), depth + 1, results, query, excludePaths);
  }
}

function scoreDirectory(base: string, query: string, looksLikeProject: boolean): number {
  let score = 0;

  if (base === query) {
    score += 100;
  }

  if (base.startsWith(query)) {
    score += 40;
  }

  if (base.includes(query)) {
    score += 20;
  }

  if (looksLikeProject) {
    score += 25;
  }

  return score;
}
