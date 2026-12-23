# Teevrakarya

**Teevrakarya** (Hindi: *teevra* = fast, *karya* = work) is a client-progress tracker for software agencies. Clients send feedback, AI turns it into requests, the team builds them, and GitHub commits and pull requests prove what is done.

Built for agencies in India; their clients and team members can join from anywhere. Everything runs on free tools and free tiers.

- Spec: [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) · Development rules: [CLAUDE.md](CLAUDE.md)
- Author: Ravindra Kumar · License: [MIT](LICENSE)

## Status

| Phase | Scope | State |
| --- | --- | --- |
| 1. Foundation | Monorepo, auth (email + Google), India rules, roles, workspaces, projects, invites, queue | **Done** |
| 2. Requests and board | Requests (TK-n), Kanban with drag and drop, comments, team-only notes, meetings, history | **Done** |
| 3. Live updates and notifications | Socket.io rooms, presence, in-app + email notifications | **Done** |
| 4. AI intake | Notes, voice and screenshots → OCR → AI (or plain) drafts → author checks each | **Done** |
| 5. GitHub tracking | GitHub App connect, multi-repo, signed webhooks, TK-n linking, automatic moves, catch-up | **Done** |
| 6. AI matching and assistant | Embeddings, suggested links, ask-the-project, daily reports | Next |
| 7–8 | Client portal + 3D map, MCP server | Planned |

### What works today

- **Agency sign-up (India only):** an Indian mobile number (+91, 10 digits starting 6–9) is required, stored in E.164 format. Anyone else sees a polite "India only for now" message.
- **Invited people from any country:** clients and team members join from their invite link, with an optional phone number (any country code) and their own timezone.
- **Sign-in:** email and password (argon2id), or Google. New Google users go through a profile step for consent and phone number, and nothing is stored before they consent.
- **Sessions:** a 15-minute access token, plus a rotating refresh token in an httpOnly cookie. Reusing an old refresh token revokes the whole session. Accounts lock with backoff after repeated failed sign-ins.
- **Emails:** single-use email verification and password reset, plus invites that work once, expire after 7 days and are bound to the invited email. All emails are sent by the background worker.
- **Roles:**
  - Workspace roles: owner, admin, member.
  - Project roles: project manager, tech lead, developer, client owner, client member.
  - Every permission is checked on the server against one shared permission map. Another project's resources return 404.
  - Commercial fields (budget status) are stripped for roles that may not see them.
- **DPDP Act basics:**
  - explicit consent at sign-up and a privacy notice
  - download your data
  - delete your account (personal data is wiped; history stays as "Deleted user")
  - an append-only audit log and security (breach) log
- **Requests and board:**
  - Requests are numbered `TK-1`, `TK-2`… with no duplicates even under concurrent creation.
  - Six columns from *Requested* to *Client accepted*. Drag and drop works with mouse, touch and keyboard, and each card also has a "Move to…" menu. There's a list view and filters.
  - Card rules are enforced on the server: the PM approves after the client owner confirms; developers move only their own assigned work; only the client owner accepts or reopens (reopening needs a reason).
  - Edit conflicts return 409 instead of silently overwriting. Requests are archived, never deleted.
- **Comments and history:** each comment is shared or team-only, and clients never receive team-only ones. Meetings group feedback. The History tab shows each role only its slice of the audit log.
- **Live updates:**
  - Boards, request panels, comments and member lists update for everyone without reloading, over authenticated Socket.io. Team-only events never reach clients.
  - People removed from a project lose live access instantly.
  - Each project shows who else is viewing it.
- **Notifications:** an in-app bell, plus optional emails for assignments, confirmations, finished or reopened work and comments, all filtered by role.
- **Feedback intake:**
  - Clients and leads paste notes, speak them (browser voice input in English or Hindi) or drop and paste screenshots, grouped by meeting.
  - The worker reads screenshot text with Tesseract.js (bundled English data, no network). An AI adapter (Ollama locally, or the Groq or Gemini free tiers) splits everything into draft requests with a title, type, suggested priority and "done when" checks. Off by default: a line-by-line splitter takes over whenever AI is off, busy or returns something invalid.
  - The author edits, creates, discards or restores each draft. Likely duplicates of existing requests are flagged. Created requests follow the normal rules, so a client member's request still needs the client owner's confirmation.
  - Uploads are checked by their real bytes and re-saved without metadata (no GPS location), then served only through signed links that expire.
  - Screenshots that look like invoices or bank documents are held back: never sent to AI, visible to the project manager only. Card, account, IFSC and PAN numbers are removed from notes.
- **GitHub tracking:**
  - A project manager or tech lead installs the Teevrakarya GitHub App (read-only) on the agency's GitHub account and connects one or more repositories per project (web, API, mobile…), each with a label, tech tags and a "done branch".
  - Any commit, branch name or pull request mentioning `TK-12` links to that request. The first linked commit moves *Approved* → *In progress*, an open pull request moves it to *In review*, and a pull request merged into the done branch moves it to *Done* once every needed repository is merged (a lead can mark a repository not needed). Cards never move backwards on their own.
  - Force-pushes mark lost commits as removed and notify the leads; closed pull requests are marked closed; renamed repositories are followed by GitHub's numeric id; uninstalling disconnects repositories but keeps their links read-only; after a restart each repository catches up from its last seen commit.
  - The team sees commits and pull requests; clients see only per-repository progress and counts. Developers can be limited to some repositories. Leads can link or unlink code by hand; an unlinked commit never comes back automatically.
- **UI:** responsive from 360 px phones to wide desktops, light and dark mode, keyboard accessible, with loading, empty and error states. Every page except the landing page loads on demand.

## Architecture

```mermaid
flowchart LR
  Browser["Web app<br/>React + Vite"] -- "/api (same origin)" --> API["API<br/>Express + Zod"]
  API --> DB[("MongoDB<br/>Atlas Mumbai")]
  API -- "enqueue jobs" --> Q{{"Queue<br/>Agenda (MongoDB) or BullMQ (Redis)"}}
  Q --> Worker["Worker<br/>emails · OCR · AI drafts"]
  Worker --> Mail["SMTP / Resend"]
  Worker -. "optional" .-> AI["Ollama / Groq / Gemini"]
  GitHub["GitHub App<br/>(read-only)"] -- "signed webhooks" --> API
  Worker -- "import · catch-up · force-push checks" --> GitHub
  Worker -- "live events via MongoDB outbox" --> DB
  API -- "change stream → Socket.io" --> Browser
  API --> Files[("Screenshots<br/>MongoDB or Cloudinary")]
  Shared["packages/shared<br/>schemas · roles · permission map"] -.-> Browser
  Shared -.-> API
  Shared -.-> Worker
```

```
apps/
  web/      React 19, Vite, Tailwind v4, shadcn/ui, TanStack Query, React Hook Form + Zod
  api/      Express 5: routes → controllers → services → models (Mongoose); queue drivers
  worker/   Job handlers (email, OCR, feedback intake); combined API+worker entry for free hosting
  mcp/      Placeholder; the MCP server comes in Phase 8
packages/
  shared/   Zod schemas, DTO types, roles, the permission map, phone/INR/date helpers
e2e/        Playwright tests (desktop + 360 px phone)
```

Key design choices:

- **One permission map** ([packages/shared/src/permissions.ts](packages/shared/src/permissions.ts)), used by the API now and by sockets, jobs and MCP tools later. Tests cover every row of the matrix in the spec.
- **No roles in tokens.** Access is checked against the database on every request, so removing someone from a project takes effect immediately.
- **Allow-list serializers.** Responses are built field by field, so password hashes or commercial data can never leak by accident.
- **Transactions** for multi-document writes, such as creating a user, their workspace and the owner membership. That's why the local database runs as a single-node replica set.
- **Same-origin API.** Vite in development and a Vercel rewrite in production keep the refresh cookie first-party (`SameSite=Strict`). A custom header adds a second CSRF guard.
- **AI never trusted.** Every model reply is parsed and validated with Zod, retried once, cached, and falls back to plain drafts. A person always checks a draft before it becomes a request.
- **Worker → browser live updates.** The worker writes events to a MongoDB outbox; the API relays them to Socket.io with a change stream, so a screenshot read in another process still updates the screen.

## Run it locally

**You need:** Node.js 22.13 or newer, and npm 10. MongoDB doesn't need to be running: `npm run db` uses an installed `mongod` if it finds one, otherwise it downloads one (free) the first time. Docker is optional and only needed for the Redis queue.

```bash
npm install
cp .env.example .env          # then set JWT_ACCESS_SECRET (and email/Google values if you have them)
npm run dev                   # starts the database, API, worker and web app together
```

Open http://localhost:5173.

- The API runs on port 4000. Vite forwards `/api` to it.
- The local database runs on port 27018, with its data in `.data/mongo`. It doesn't touch any other MongoDB you have.
- With `EMAIL_PROVIDER=console`, emails (including verification links) are printed in the worker's terminal output.

| Command | What it does |
| --- | --- |
| `npm run dev` | Database, API, worker and web app with live reload |
| `npm run db` | Only the local database |
| `npm run lint` | ESLint (type-aware, React hooks and React Compiler rules), no warnings allowed |
| `npm run typecheck` | TypeScript `strict` for every package |
| `npm test` | Unit and API tests (Vitest, Supertest, in-memory MongoDB replica set) |
| `npm run test:e2e` | Playwright: onboarding, the request journey across four roles, live updates, feedback → drafts → requests (real OCR), GitHub connect → linking → live moves (fake GitHub, signed webhooks), and phone layouts |
| `npm run build` | Production builds of web, API and worker |
| `npm run check` | Lint + typecheck + tests |

To run the queue on Redis instead of MongoDB, run `docker compose up -d redis` and set `QUEUE_DRIVER=bullmq`.

**AI drafts (optional, all free).** Feedback works without AI (each point of the notes becomes a draft). To try AI:

- **Ollama (local, private):** install [Ollama](https://ollama.com), run `ollama pull llama3.2`, then set `AI_PROVIDER=ollama`.
- **Groq free tier:** create a key at console.groq.com, then set `AI_PROVIDER=groq` and `GROQ_API_KEY`.
- **Gemini free tier:** create a key at aistudio.google.com, then set `AI_PROVIDER=gemini` and `GEMINI_API_KEY`.

Screenshots are stored in MongoDB by default. To use Cloudinary's free tier, set `FILE_STORAGE=cloudinary` and `CLOUDINARY_URL`.

**GitHub tracking (optional, free).** Create a GitHub App (GitHub → Settings → Developer settings → GitHub Apps):

1. **Callback URL** and **Setup URL**: `http://localhost:5173/app/github/callback` (your web URL in production). Tick *Request user authorization (OAuth) during installation* and *Redirect on update*.
2. **Webhook URL**: your API's public address + `/api/v1/webhooks/github`, with a random secret of 20+ characters. Locally, expose port 4000 with a free tunnel such as `cloudflared tunnel --url http://localhost:4000`.
3. **Repository permissions**: *Contents*, *Metadata* and *Pull requests*, all **read-only**. **Events**: *Push*, *Pull request*, *Repository*.
4. Generate a private key and a client secret, then set the six `GITHUB_*` values in `.env` (see [.env.example](.env.example)).

Without these settings the Code tab says GitHub is not set up, and everything else works as before.

## Security

Each item below is enforced on the server and covered by tests:

- **Passwords:** argon2id (OWASP parameters), a strong-password rule, and lockout with exponential backoff.
- **Refresh tokens:** rotating, stored only as SHA-256 hashes, and reuse detection revokes the session. Logout, "sign out everywhere", password changes and resets all revoke sessions on the server.
- **Input:** Zod validates every input. JSON bodies are limited to 100 KB, and `strictQuery` is on.
- **HTTP hardening:** Helmet headers, a CORS allow-list, rate limits on auth, email-sending and global routes, and `Cache-Control: no-store` on API responses.
- **Errors:** clients get generic messages with a request ID. Stack traces stay in the server logs, and secrets are redacted from logs.
- **Invites:** single-use, 7-day expiry, bound to the invited email. A forwarded link is rejected and logged.
- **Uploads:** permission and rate limit run before the upload is read. Images only (PNG, JPEG, WebP), recognised by their bytes, at most 5 MB × 6. Each image is decoded with a pixel limit (no decompression bombs) and re-encoded, which drops EXIF/GPS data and defuses polyglot files. Files never touch the API's disk and are served only through HMAC-signed links that expire, with `nosniff` and a sandboxing CSP. A link issued before a file was held back stops working.
- **Financial documents:** screenshot text is checked for invoices, bank details, card numbers (Luhn) and PAN/GSTIN. Matches are held back for the project manager and never sent to AI; typed notes lose card, account, IFSC and PAN numbers before they are saved.
- **AI:** runs only in background jobs, with a per-project hourly limit and a cache. Feedback is fenced as data in the prompt, and output is validated and capped. The Gemini key travels in a header, never in a URL.
- **Background jobs re-check access:** a feedback job whose author lost access is cancelled instead of processed.
- **GitHub webhooks:** the HMAC-SHA256 signature (`X-Hub-Signature-256`) is checked on the raw body with a constant-time compare before anything is parsed; failures get 401 and a security-log entry. Each delivery id is stored once (repeats are ignored), work is queued and the endpoint answers at once. Only repositories actively connected, matched by GitHub's numeric id **and** installation id, are processed; keys link only within that repository's project; author emails are never stored and payloads are deleted once processed.
- **GitHub App, not personal tokens:** read-only permissions, installation tokens that expire within an hour and live only in memory. Linking an installation needs a one-time state (bound to the person and project, 10 minutes) **and** GitHub confirming, with the person's own sign-in, that they can manage that installation, so a forged `installation_id` cannot claim someone else's repositories. Links to GitHub are built from the configured host, never taken from payloads.
- **Logs:** the audit and security logs are append-only at the application level. In production, also give the database user insert-only rights on them.

## Deploy (free tiers)

1. **MongoDB Atlas M0:** create a cluster in **AWS Mumbai (ap-south-1)** and copy the connection string.
2. **Render:** create a Blueprint from [render.yaml](render.yaml). It runs the API and worker in one free web service. Then set the `sync: false` values in the dashboard: `MONGODB_URI`, `WEB_URL`, `CORS_ORIGINS`, SMTP, Google and (optionally) GitHub App settings. The GitHub App's webhook URL is `https://<your-render-service>/api/v1/webhooks/github`.
3. **Vercel:** import the repo with **Root Directory** `apps/web`, then set `VITE_GOOGLE_CLIENT_ID`. If your Render service has a different URL, update the `/api` rewrite in [apps/web/vercel.json](apps/web/vercel.json).
4. **Google OAuth:** add the Vercel URL to "Authorized JavaScript origins".

## License

MIT © 2026 Ravindra Kumar
