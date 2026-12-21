# hockey-agent

Open source NHL analytics agent, shipped as a Claude Code plugin (main path) and an Agent SDK CLI. Solo repo, public-facing: keep quality high.

## Commands

- `pnpm test`, `pnpm typecheck`, `pnpm validate` (plugin manifests)
- `pnpm build` bundles `src/mcp/main.ts` into `dist/mcp-server.mjs`
- `pnpm ask "question"` runs the SDK CLI (needs `ANTHROPIC_API_KEY`, costs money)

## Invariants

- `dist/mcp-server.mjs` is committed. Plugins install from git without `pnpm install`, so rebuild and commit it with every change under `src/`. Don't minify it: the plugin directory review requires readable code. CI fails if it's stale.
- Define tools once in `src/tools/definitions.ts`. `src/mcp/server.ts` and `src/tools/sdk.ts` are thin adapters.
- The analyst prompt lives only in `skills/hockey-analyst/SKILL.md`. The CLI reads it as its system prompt.
- Numbers come from tested functions, not model-written code. Validate metrics against published values (MoneyPuck, Natural Stat Trick).
- Node 24+: the cache uses built-in `node:sqlite`.
- pnpm 11 blocks unreviewed install scripts. `pnpm-workspace.yaml` records esbuild's as denied; it works without it.
- The NHL API (`api-web.nhle.com`) is unofficial. Keep response types partial in `src/nhl/types.ts`.
