<!--injected-by-void-v1.12.0-->
## Void

- This project uses [Void](https://void.cloud), a full-stack Vite framework for Cloudflare Workers with file-based API routing, server-rendered pages, and typed backend services.
- Use Void's CLI and typed APIs. Before working with Void, read the relevant Markdown docs in `node_modules/void/docs/`; start with `guide/quickstart.md` for setup and `reference/cli.md` for commands.

<!--/injected-by-void-->

## line-cast

- Read `CLAUDE.md` and the rules in `.claude/rules/` before changing code. They are written in Japanese and apply to every agent.
- Keep the API (paths, methods, request and response shapes, status codes) compatible with line-harness-oss v0.24.1. MCP servers and external scripts depend on it.
- Database migrations only add tables, columns, and indexes. Never rename, retype, or drop.
- Every send to LINE goes through `src/server/line/`. Tests mock the LINE API; never call the real LINE API or use real tokens.
- Run `npm test`, `npm run typecheck`, and `npm run build` before proposing a change. There is no CI.
