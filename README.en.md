# AI Team Assistant

A configurable, self-hosted Telegram assistant for software development teams, with Gemini, GitHub webhooks, repository analysis, and isolated personal and shared memory.

[Документация на русском](README.md) · [Configuration](docs/CONFIGURATION.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

![Node.js](https://img.shields.io/badge/Node.js-22.16%2B-339933)
![License](https://img.shields.io/badge/license-MIT-blue)

> **Offline by default.** Try the synthetic demo without a bot, API key, account or database. Self-hosting is supported by the implementation; live integration acceptance is the responsibility of the operator. This project has not received a production security certification.

## Features

- Configurable name, persona, system prompt, mention aliases and participant roles.
- Gemini dialogue, image and sticker analysis, backup API key and request budgets.
- Separate personal Telegram DMs and a shared team topic, with opt-in notes, social history, semantic recall and summaries.
- GitHub PR, issue, push and CI notifications; scoped read-only repository tools, including owner-only private repository reads in DMs.
- PostgreSQL job queue with leases, retries, deduplication and 1–30 day retention.
- Offline demo with no credentials, database or external provider calls.

## Quick start

Requirements: Node.js 22.16+ (22–24) and npm. No runtime npm dependencies.

```bash
git clone https://github.com/Janndie/ai-team-assistant.git
cd ai-team-assistant
npm ci --ignore-scripts
npm start
```

Open [http://localhost:3000/demo](http://localhost:3000/demo). The endpoint returns a synthetic merge notification and an example shared note. It is a static, deterministic demonstration, not a live LLM conversation. [http://localhost:3000/health](http://localhost:3000/health) reports offline-demo and configured: false. Webhooks remain unavailable until explicitly configured.

## Architecture

```mermaid
flowchart LR
  TG[Telegram] --> W[Authenticated webhooks]
  GH[GitHub] --> W
  W --> Q[(Bound PostgreSQL queue)]
  Q --> P[Private DM worker]
  Q --> S[Shared topic worker]
  P --> PM[(Personal notes and semantic memory)]
  S --> SM[(Shared notes and social history)]
  P --> AI[Opt-in Gemini]
  S --> AI
  P --> R[Owner-only private GitHub reads]
  S --> U[Opt-in public GitHub reads]
  P --> D[Private reply]
  S --> C[Shared reply]
```

## Operating modes

| Mode | Purpose |
| --- | --- |
| demo | Offline, no external calls or database. Default. |
| synthetic-live | Use dedicated bot, repository and database resources with synthetic data. The flags are operator attestations; the application cannot prove incoming messages are synthetic. |
| self-hosted | Run your own assistant with explicit data-transfer acknowledgement and feature opt-ins. |

## Run your own bot

1. Create a separate Telegram bot, a dedicated group with topics and a new empty hosted Supabase project.
2. Apply the nine SQL files in the exact order described in [Configuration](docs/CONFIGURATION.md).
3. Copy .env.example to .env (PowerShell: `Copy-Item .env.example .env`). Fill in your own credentials, publishable database key, restricted runtime JWT and allowed Telegram IDs. Never commit the file.
4. Choose APP_MODE=self-hosted and acknowledge external data transfer. Enable AI, media, private chats, memory and GitHub access individually. Supply a Gemini model available to your API key.
5. Run `node --env-file=.env --experimental-strip-types src/server.ts`. Deploy behind HTTPS and configure the authenticated webhooks. See the [complete configuration guide](docs/CONFIGURATION.md) before connecting real resources.

Private GitHub credentials are never used by shared-topic requests. Private memory is retrieved only for the authorized sender in a DM. Do not send sensitive data to Gemini without authorization. Use a dedicated database and a short-lived JWT for team_assistant_runtime, not a service-role key. The final migration revokes service_role grants on existing assistant tables/RPCs and hardens future table/sequence defaults. Revoke PostgreSQL's default PUBLIC EXECUTE on every new public function explicitly. Private source transfer needs a separate opt-in and explicit allowed paths. Raw PR diffs are disabled; GitHub events may trigger only metadata explanations, without credentials or repository tools. Replay fingerprints and delivery IDs are retained for 90 days.

## Commands

| Command | Audience |
| --- | --- |
| /remember text | Private DM: save a personal note |
| /remember_shared text | Shared topic: save a shared note |
| /memory | List notes for the current audience |
| /forget tg:123 | Delete a note owned by the sender |
| /prs, /issues, /progress, /scan, /today | Technical requests; require enabled AI and permitted repository access for fresh facts |

Retention removes old database records, not messages already delivered to Telegram or retained by external providers. See [SECURITY.md](SECURITY.md).

**Version:** `v0.3.0-rc.1`, a release candidate. Confirm the configuration and security of external integrations before using real data.

See [CHANGELOG.md](CHANGELOG.md) for changes. Licensed under [MIT](LICENSE); third-party service terms apply to their respective APIs.
