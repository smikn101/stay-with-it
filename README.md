# Stay With It

A gentle focus timer and task planner by Golden Cedar Collective.
Live at https://timer.goldencedarcollective.ca

Built with [vinext](https://github.com/cloudflare/vinext) (Next.js-style app on Vite) and hosted on Cloudflare Workers with a D1 database for optional Brain Dump sync.

## Commands

- `npm run dev`: local development server
- `npm run build`: production build
- `npm run lint`: lint the code
- `npm run db:generate`: create a migration after changing `db/schema.ts`
- `npm run deploy`: build, apply database migrations, and deploy to Cloudflare

## Deploying

Cloudflare Workers Builds deploys from the `main` branch of this repository.

- Build command: `npm run build`
- Deploy command: `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy`

## Brain Dump sync and the Claude connector

Sync is off until it is turned on from **Connect to Claude** at the bottom of the Brain Dump. That creates a private sync key in the browser. Tasks are stored on the server under a hash of that key, never the key itself.

- `PUT /api/sync` (header `x-sync-key`): merges the app's tasks with the stored copy, newest edit per task winning.
- `POST /api/mcp/<sync key>`: a Model Context Protocol endpoint for Claude with four tools: `get_brain_dump`, `add_tasks`, `start_task` and `update_task`.

Anyone with the connector link can read and change those tasks, so it should be kept private.
