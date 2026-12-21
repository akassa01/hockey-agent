# hockey-agent

An open source hockey analytics agent that shows its work. Ask a question in plain English. The agent pulls NHL data, runs the analysis, and explains its method, so you can check every number.

## Status

Early. The agent can list games, read every shot attempt in a game, and read standings. It reports Corsi, Fenwick, and expected goals (xG) for games, team seasons, and skaters. Skater metrics include time on ice, on-ice shares, individual shots, and rates per 60 minutes. Goalie metrics include save percentage, expected goals against, goals saved above expected (GSAx), GSAx per 60 minutes, and save percentage by shot danger. Line metrics cover each team's forward lines and defense pairs, with time together and on-ice shares.

The xG model is a logistic regression trained on the 2024-25 and 2025-26 regular seasons. On those seasons its log loss and AUC match MoneyPuck's, and team totals correlate at 0.94 and 0.97. To rerun the comparison, see `scripts/compare-moneypuck.ts`.

## Install as a Claude Code plugin

Use this if you have Claude Code. It runs on your own Claude account, so you don't need an API key. Requires Node.js 24 or later.

```bash
claude plugin marketplace add akassa01/hockey-agent
```

```bash
claude plugin install hockey-agent@hockey-agent
```

Then ask Claude Code a question, such as "How many 5v5 shot attempts did each team have in Chicago's game on December 18, 2026?"

## Use the MCP server in another client

The server is a single file with no dependencies: `dist/mcp-server.mjs`. Add it to any MCP client, such as Claude Desktop:

```json
{
  "mcpServers": {
    "hockey": {
      "command": "node",
      "args": ["/path/to/hockey-agent/dist/mcp-server.mjs"]
    }
  }
}
```

## Run the standalone agent

Use this for scripts and automation. It needs an Anthropic API key.

```bash
pnpm install
```

```bash
export ANTHROPIC_API_KEY=your-key
```

```bash
pnpm ask "Who generated more shot attempts at 5v5 in Chicago's game on December 18, 2026?"
```

Each run prints its cost. The default spending cap is $0.50 per question.

| Variable | Default | Purpose |
|---|---|---|
| `HOCKEY_AGENT_MODEL` | `claude-sonnet-5-5` | Model the standalone agent uses. |
| `HOCKEY_AGENT_MAX_USD` | `0.50` | Spending cap for one question. |
| `HOCKEY_AGENT_DB` | `~/.cache/hockey-agent/cache.db` | SQLite cache for API responses. The plugin uses its own data folder. |

## How it works

- `src/nhl/client.ts` reads the unofficial NHL API. It caches finished games in SQLite permanently, and other responses for 30 seconds to a day.
- `src/nhl/shots.ts` turns play-by-play data into one row per shot attempt. It decodes game strength (such as 5v4) and normalizes coordinates so the shooting team always attacks toward +x.
- `src/nhl/shifts.ts` reads the NHL's shift charts at `api.nhle.com/stats`. `src/metrics/playerMetrics.ts` uses them to credit each shot to the skaters on the ice and to count time on ice by game state. To check the results against the NHL's game logs, run `scripts/check-player-metrics.ts`.
- `src/metrics/goalieMetrics.ts` credits each unblocked shot to the goalie in net and computes GSAx. Danger bins split shots by xG at 0.08 and 0.20. To check shots and goals against with the NHL's goalie game logs, and GSAx with MoneyPuck, run `scripts/check-goalie-metrics.ts`.
- `src/metrics/lineMetrics.ts` finds forward lines (three forwards) and defense pairs (two defensemen) from the same shift data, second by second, and credits each shot to the units on the ice. To check line time and shots against each player's own totals, run `scripts/check-line-metrics.ts`.
- `src/metrics/` counts shot attempts by game state and scores each unblocked shot with the xG model in `xg-model.json`. To retrain it, run `scripts/download-seasons.ts`, then `scripts/train-xg.ts`.
- `src/tools/definitions.ts` defines the tools once. `src/mcp/` serves them as a standalone MCP server, and `src/tools/sdk.ts` serves them to the standalone agent.
- `skills/hockey-analyst/SKILL.md` holds the analyst instructions. The plugin loads it as a skill, and the standalone agent uses it as its system prompt.

## Development

```bash
pnpm test
```

```bash
pnpm typecheck
```

```bash
pnpm build
```

```bash
pnpm validate
```

`pnpm build` bundles the MCP server into `dist/mcp-server.mjs`. Plugins install from git without running `pnpm install`, so commit the rebuilt bundle with any change under `src/`.

To try your local copy as a plugin without installing it:

```bash
claude --plugin-dir .
```

## Data and privacy

This section lists everything the plugin runs, fetches, sends, and stores.

- **Runs:** one local MCP server, `node dist/mcp-server.mjs`. It's a bundle of `src/` and its dependencies, built by `scripts/build.mjs` without minification. It runs no other programs and doesn't change Claude Code settings or permissions.
- **Fetches:** public NHL data over HTTPS from three hosts, and nothing else:
  - `api-web.nhle.com`: schedules, scores, play-by-play, standings, and player game logs.
  - `api.nhle.com/stats`: shift charts.
  - `search.d3.nhle.com`: player search.
- **Sends:** only the request URLs for that data. These carry game IDs, player IDs, team abbreviations, dates, and, for player search, the name you search for. The plugin sends no personal data, prompts, or usage data, and it has no telemetry.
- **Stores:** API responses in a local SQLite cache, in the plugin's data folder (`${CLAUDE_PLUGIN_DATA}/cache.db`). Finished games stay cached permanently. Other responses expire after 30 seconds to a day, depending on how often they change. To clear the cache, delete that file.
- **Credentials:** none. The plugin needs no API key or account.

The standalone agent (`pnpm ask`) also calls the Claude API with your `ANTHROPIC_API_KEY`. The plugin doesn't.

## Data source

The NHL API is unofficial and undocumented, and it can change without notice. This project isn't affiliated with or endorsed by the NHL. NHL and team names are trademarks of their owners.

## License

[MIT](LICENSE)
