import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** SQLite cache location. The plugin points this at its own data folder. */
export function defaultDbPath(): string {
  return process.env.HOCKEY_AGENT_DB ?? join(homedir(), ".cache", "hockey-agent", "cache.db");
}

/** The analyst instructions, read from the plugin's skill so both entry points share one copy. */
export function analystInstructions(): string {
  const skill = readFileSync(
    new URL("../skills/hockey-analyst/SKILL.md", import.meta.url),
    "utf8",
  );
  return skill.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}
