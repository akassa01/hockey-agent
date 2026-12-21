import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Claude Code worktrees under .claude/ hold full copies of the repo and its tests.
    exclude: [...configDefaults.exclude, ".claude/**"],
  },
});
