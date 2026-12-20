# hockey-agent

An open source hockey analytics agent that shows its work. Ask a question in plain English. The agent pulls NHL data, runs the analysis, and explains its method, so you can check every number.

Built with the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview).

## Status

Early. The agent can list games, read every shot attempt in a game, and read standings. Tested metrics (Corsi, Fenwick, expected goals) come next, each validated against published numbers.

## Quick start

Requires Node.js 24 or later and pnpm.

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
| `HOCKEY_AGENT_MODEL` | `claude-sonnet-5-5` | Model the agent uses. |
| `HOCKEY_AGENT_MAX_USD` | `0.50` | Spending cap for one question. |
| `HOCKEY_AGENT_DB` | `data/cache.db` | SQLite cache for API responses. |

## How it works

- `src/nhl/client.ts` reads the unofficial NHL API at `api-web.nhle.com`. It caches finished games in SQLite permanently, and live data for 30 seconds to 5 minutes.
- `src/nhl/shots.ts` turns play-by-play data into one row per shot attempt. It decodes game strength (such as 5v4) and normalizes coordinates so the shooting team always attacks toward +x.
- `src/tools.ts` exposes the data to the agent as MCP tools.
- `src/cli.ts` runs the agent. It has no file or shell access, only the NHL tools.

## Development

```bash
pnpm test
```

```bash
pnpm typecheck
```

## Data source

The NHL API is unofficial and undocumented, and it can change without notice. This project isn't affiliated with the NHL.

## License

[MIT](LICENSE)
