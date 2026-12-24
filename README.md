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
| 6. AI matching and assistant | Embeddings, AI-suggested links, duplicates by meaning, ask-the-project, daily reports for WhatsApp | **Done** |
| 7. Client portal and 3D map | Progress per meeting, accept/reopen with notes and screenshots, replies and @mentions, release notes, 3D feature map | **Done** |
| 8. MCP server and polish | MCP server with personal access tokens, a permission test across the whole matrix, demo data, diagrams, demo script | **Done** |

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
  - Force-pushes mark lost commits as removed and notify the leads; closed pull requests are marked closed; late or out-of-order deliveries never roll a pull request back; renamed repositories are followed by GitHub's numeric id; uninstalling disconnects repositories but keeps their links read-only; after a restart each repository catches up from its last seen commit.
  - The team sees commits and pull requests; clients see only per-repository progress and counts. Developers can be limited to some repositories. Leads can link or unlink code by hand; an unlinked commit never comes back automatically.
- **AI matching:**
  - Every request gets an embedding in the background: Transformers.js with all-MiniLM-L6-v2, running in the worker (free, private, about 23 MB downloaded once). A small word-hashing embedder replaces it on tiny servers and in tests.
  - Commits that mention no `TK-n` key are compared with the requests being worked on (approved, in progress or in review). Above a confidence cutoff, the closest request gets an "AI suggested" link with its match score. A lead or the assigned developer confirms it, which moves the card like any link, or rejects it, and it is never suggested again. Below the cutoff nothing is suggested. Clients never see suggestions.
  - Feedback drafts are flagged as likely duplicates by meaning as well as by title words ("Cart empties after refresh" ≈ "Items disappear from the cart when the page is reloaded").
- **Assistant:**
  - **Ask the project:** anyone in a project can ask in plain words ("Is the coupon bug fixed?"). The worker finds the requests that person may see, gives the AI only those facts, and keeps only citations to requests it was given. With AI off, the closest requests are shown instead. Answers are private to the person who asked, kept 30 days, and can be cleared.
  - **Daily reports:** "Today's priorities" and "Today's progress" are shaped by role: a PM sees what waits for approval, a client owner what waits for their confirmation, a developer their own work. They come as short points ready to copy or share on WhatsApp. The AI may rephrase the points, but a line naming any request outside the facts is rejected and the plain template is used.
- **Client portal:**
  - The Overview tab shows progress per meeting ("19 Dec demo: 2 of 3 done") as stacked bars, and what waits for each person: the client owner sees what to confirm and what is ready to check, a developer their own work, the PM what to approve and what is overdue. Paid changes and estimates appear for the PM and client owner only.
  - The client owner accepts work with an optional note, or reopens it with a reason and up to three screenshots.
- **Comments:** one level of replies, @mentions with a keyboard-friendly picker (the mentioned person is notified once, and only if they may read the comment), and up to three screenshots on your own comment within the hour. Comment screenshots go through the same checks as feedback: until the invoice check finishes only the author and PMs see them, and anything that looks like an invoice or bank document stays with the PM, who can release a false alarm.
- **Release notes:** the PM builds client-friendly notes from the requests finished in a period (never internal tasks, code or money), rewords or removes lines, optionally lets AI polish the wording (used only if it keeps exactly the same requests), and publishes. Everyone in the project is notified and can copy the notes or share them on WhatsApp. Published notes can't be changed.
- **3D feature map:** requests, repositories, commits and files as connected nodes (React Three Fiber), coloured by repository, with height showing progress. Click a node for its connections. Clients see requests and repositories only. The 3D view loads only when shown; small screens, weak devices and data saver start with a 2D list, which also serves keyboards and screen readers.
- **AI assistants (MCP):** Claude Desktop, VS Code or Cursor can list your projects and requests, read progress, move cards, comment, link commits, turn notes into draft requests and write daily reports, through Teevrakarya's MCP server. It uses a personal access token from the Account page: read-only or read-write, optionally limited to some projects, 30 days, revocable. Changes show "via MCP" in the history, and every call appears in the token's activity.
- **Demo data:** `npm run seed` fills a local database with an agency, a project, a person for every role and requests in every column, so you can try everything in a minute.
- **UI:** responsive from 360 px phones to wide desktops, light and dark mode, keyboard accessible, with loading, empty and error states. Every page except the landing page loads on demand.

## Architecture

```mermaid
flowchart LR
  Browser["Web app<br/>React + Vite"] -- "/api (same origin)" --> API["API<br/>Express + Zod"]
  API --> DB[("MongoDB<br/>Atlas Mumbai")]
  API -- "enqueue jobs" --> Q{{"Queue<br/>Agenda (MongoDB) or BullMQ (Redis)"}}
  Q --> Worker["Worker<br/>emails · OCR · AI drafts<br/>embeddings · assistant"]
  Worker --> Mail["SMTP / Resend"]
  Worker -. "optional" .-> AI["Ollama / Groq / Gemini"]
  Worker --> Model["Transformers.js<br/>all-MiniLM-L6-v2 (local)"]
  GitHub["GitHub App<br/>(read-only)"] -- "signed webhooks" --> API
  Worker -- "import · catch-up · force-push checks" --> GitHub
  Worker -- "live events via MongoDB outbox" --> DB
  API -- "change stream → Socket.io" --> Browser
  API --> Files[("Screenshots<br/>MongoDB or Cloudinary")]
  Assistant["Claude Desktop · VS Code · Cursor"] -- "MCP (stdio)" --> MCP["MCP server<br/>apps/mcp"]
  MCP -- "HTTPS + personal access token" --> API
  Shared["packages/shared<br/>schemas · roles · permission map"] -.-> Browser
  Shared -.-> API
  Shared -.-> Worker
  Shared -.-> MCP
```

How a request travels (every step checks the person's role on the server):

```mermaid
sequenceDiagram
  autonumber
  actor Client as Client
  participant Web as Web app
  participant API as API
  participant Worker as Worker
  participant GitHub as GitHub
  actor Team as Team
  Client->>Web: notes, voice, screenshots
  Web->>API: feedback
  API->>Worker: job: read and split
  Worker-->>Client: draft requests to check
  Client->>API: create requests (client owner confirms)
  Team->>API: PM approves and assigns
  Team->>GitHub: commit "TK-12 fix coupon"
  GitHub->>API: signed webhook
  API->>Worker: job: link and move
  Worker-->>Web: card moves live (In progress, In review, Done)
  Client->>API: accept, or reopen with a reason and screenshots
  Team->>API: release notes for the client
```

```
apps/
  web/      React 19, Vite, Tailwind v4, shadcn/ui, TanStack Query, React Hook Form + Zod,
            React Three Fiber (3D map, loaded on demand)
  api/      Express 5: routes → controllers → services → models (Mongoose); queue drivers
  worker/   Job handlers (email, OCR, feedback intake, GitHub, embeddings, assistant); combined
            API+worker entry for free hosting
  mcp/      MCP server (official SDK, stdio): 9 tools and 2 resources over the API, no data of its own
packages/
  shared/   Zod schemas, DTO types, roles, the permission map, phone/INR/date helpers
e2e/        Playwright tests (desktop + 360 px phone)
```

Key design choices:

- **One permission map** ([packages/shared/src/permissions.ts](packages/shared/src/permissions.ts)), used by the API, sockets, jobs and (through the API) the MCP server. A test walks every row for every role through the real API and compares the result with the map ([permission-matrix.test.ts](apps/api/test/permission-matrix.test.ts)).
- **MCP is just another API client.** The MCP server holds no data and no rights of its own: it sends the person's personal access token to the normal API, which applies the same rules as for the web app, plus an allow-list of the endpoints tokens may use.
- **No roles in tokens.** Access is checked against the database on every request, so removing someone from a project takes effect immediately.
- **Allow-list serializers.** Responses are built field by field, so password hashes or commercial data can never leak by accident.
- **Transactions** for multi-document writes, such as creating a user, their workspace and the owner membership. That's why the local database runs as a single-node replica set.
- **Same-origin API.** Vite in development and a Vercel rewrite in production keep the refresh cookie first-party (`SameSite=Strict`). A custom header adds a second CSRF guard.
- **AI never trusted.** Every model reply is parsed and validated with Zod, retried once and cached only once valid. Each job has a fallback: plain drafts, the closest requests, or the report template. A person always checks a draft or a suggested link before it counts.
- **The assistant knows only what you may see.** Its facts are built per person with the same rules as the API: a client's question never gives the AI internal tasks, team-only comments, code or money, and a developer's never includes estimates or budget status.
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
| `npm run seed` | Demo agency, project, people and requests in the local database (prints the sign-ins) |
| `npm run lint` | ESLint (type-aware, React hooks and React Compiler rules), no warnings allowed |
| `npm run typecheck` | TypeScript `strict` for every package |
| `npm test` | Unit and API tests (Vitest, Supertest, in-memory MongoDB replica set) |
| `npm run test:e2e` | Playwright: onboarding, the request journey across four roles, live updates, feedback → drafts → requests (real OCR), GitHub connect → linking → live moves (fake GitHub, signed webhooks), the assistant (questions, daily reports, an AI-suggested link confirmed), the client portal (progress, reopen with a screenshot, @mentions, release notes, the map), a token created in the browser driving the real MCP server, and phone layouts |
| `npm run build` | Production builds of web, API, worker and the MCP server |
| `npm run check` | Lint + typecheck + tests |

To run the queue on Redis instead of MongoDB, run `docker compose up -d redis` and set `QUEUE_DRIVER=bullmq`.

**AI drafts (optional, all free).** Feedback works without AI (each point of the notes becomes a draft). To try AI:

- **Ollama (local, private):** install [Ollama](https://ollama.com), run `ollama pull llama3.2`, then set `AI_PROVIDER=ollama`.
- **Groq free tier:** create a key at console.groq.com, then set `AI_PROVIDER=groq` and `GROQ_API_KEY`.
- **Gemini free tier:** create a key at aistudio.google.com, then set `AI_PROVIDER=gemini` and `GEMINI_API_KEY`.

Screenshots are stored in MongoDB by default. To use Cloudinary's free tier, set `FILE_STORAGE=cloudinary` and `CLOUDINARY_URL`.

**AI matching and the assistant (free, local).** With `EMBEDDINGS=local` (the default), the worker downloads all-MiniLM-L6-v2 (about 23 MB) into `.data/models` the first time it needs it, then works offline. It uses about 250 MB of memory. `EMBEDDINGS=hashing` needs no download and little memory but matches shared words only, and `off` turns suggested links and duplicates by meaning off. The assistant works without an AI provider: it shows the closest requests and template reports. With `AI_PROVIDER` set, it writes answers and rephrases reports. For large projects, see [docs/atlas-vector-search.md](docs/atlas-vector-search.md). Run `TK_MODEL_TESTS=1 npm test -w @teevrakarya/worker` to test the real model too.

**GitHub tracking (optional, free).** Create a GitHub App (GitHub → Settings → Developer settings → GitHub Apps):

1. **Callback URL** and **Setup URL**: `http://localhost:5173/app/github/callback` (your web URL in production). Tick *Request user authorization (OAuth) during installation* and *Redirect on update*.
2. **Webhook URL**: your API's public address + `/api/v1/webhooks/github`, with a random secret of 20+ characters. Locally, expose port 4000 with a free tunnel such as `cloudflared tunnel --url http://localhost:4000`.
3. **Repository permissions**: *Contents*, *Metadata* and *Pull requests*, all **read-only**. **Events**: *Push*, *Pull request*, *Repository*.
4. Generate a private key and a client secret, then set the six `GITHUB_*` values in `.env` (see [.env.example](.env.example)).

Without these settings the Code tab says GitHub is not set up, and everything else works as before.

**Demo data.** With the database running (`npm run db` or `npm run dev`), run `npm run seed`. It creates the agency *Verma Digital* with the project *Shopkart*: a workspace owner, a tech lead, two developers, a client owner and a client member (all with the password `DemoTeevra2026`), two meetings, requests in every column, comments, a mention, a reopened request, a paid change, an internal task, published release notes and code for the 3D map. It runs only against a local database and does nothing if the demo agency already exists. [docs/DEMO.md](docs/DEMO.md) is a walkthrough script for a demo video.

**AI assistants (MCP).** Build the server once with `npm run build -w @teevrakarya/mcp`. In Teevrakarya, open **Account → AI assistants**, create a token (read-only or read-write), and paste the configuration it shows into Claude Desktop (*Settings → Developer → Edit config*), VS Code or Cursor:

```json
{
  "mcpServers": {
    "teevrakarya": {
      "command": "node",
      "args": ["/path/to/teevrakarya/apps/mcp/dist/index.js"],
      "env": {
        "TEEVRAKARYA_URL": "http://localhost:5173",
        "TEEVRAKARYA_TOKEN": "tkp_..."
      }
    }
  }
}
```

| Tool | What it does | Token |
| --- | --- | --- |
| `list_projects` | Your projects, your role in each, their ids | read |
| `list_my_requests` | Team: work assigned to you. Clients: requests you sent | read |
| `get_request` | Details, done-when checks, readable comments, linked code (summary for clients) | read |
| `get_progress` | Progress per meeting and what waits for you | read |
| `write_daily_report` | Today's priorities or progress for your role | read |
| `update_status` | Move a request (your role decides which moves) | read-write |
| `add_comment` | Shared or team-only comment | read-write |
| `link_commit` | Link a commit or pull request in a connected repository | read-write |
| `draft_requests_from_notes` | Notes → draft requests for you to check in the web app | read-write |

Resources: `teevrakarya://projects/{id}/summary` and `teevrakarya://projects/{id}/report/today`. Write tools are marked as such, so assistants ask before using them. `TEEVRAKARYA_URL` must be `https://` except for localhost; once deployed, use the web app's address (for example `https://teevrakarya.vercel.app`).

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
- **Assistant:** questions and reports run only in background jobs, which check the person's access again before answering. Limits apply per person and per project per hour. The AI gets only facts that person may see (built with the API's rules; internal tasks are removed again for clients), fenced as data. Replies are validated with Zod, citations outside the given facts are dropped, and only valid replies are cached (7 days). Answers are private to the person who asked, deleted after 30 days, and included in the data export.
- **Suggested links:** team only, and a person always decides: leads on any request, developers on their own assigned work. Decisions are atomic (if two people decide at once, one gets a conflict) and audited. A rejected suggestion never comes back, and embeddings are never sent to the browser.
- **Comment screenshots:** only on your own comment, within an hour, at most three, behind the upload rate limit. Same byte checks and re-encoding as feedback, then an OCR check in the worker. Each viewer gets their own signed links: files still being checked open only for the author and PMs, held-back files only for PMs. Removing the comment deletes the files and stops their links.
- **Mentions and replies:** mentions are filtered on the server to people who may read the comment. Anyone else is dropped silently, so mentions never reveal who is in a project. Replies keep their thread's visibility, and a client can't even address a team-only thread (404).
- **Release notes and the map:** drafts are PM-only (anyone else gets 404) and built from client-visible requests only. Publishing re-checks that every request can still be shown, and published notes are immutable. The map strips commits and files for clients and respects developers' repository limits.
- **Personal access tokens (MCP):** 32 random bytes, shown once and stored only as a SHA-256 hash. Read-only or read-write, optionally limited to some projects (others answer 404), 30-day expiry, revocable, at most 10 active. A password change or reset ends them all, and account deletion removes them. Tokens can call only an allow-list of endpoints, so they can never touch accounts, passwords, sessions, tokens, invites or settings, and a read-only token can't change anything. Every call, allowed or refused, is recorded for the owner to see. Changes are audited "via MCP", there is a per-token rate limit, and tokens never open live (Socket.io) connections. The MCP server sends its token only over HTTPS (or to localhost).
- **Logs:** the audit and security logs are append-only at the application level. In production, also give the database user insert-only rights on them.

## Deploy (free tiers)

Step by step, with every value to enter: [docs/DEPLOY.md](docs/DEPLOY.md). In short:

1. **MongoDB Atlas Free (M0):** create a cluster in **AWS Mumbai (ap-south-1)** and copy the connection string.
2. **Brevo:** Render's free plan blocks SMTP ports 465 and 587, so email goes through Brevo's free relay on port 2525 (TLS required). Verify a sender and create an SMTP key.
3. **Render:** create a Blueprint from [render.yaml](render.yaml). It runs the API and worker in one free web service. Then set the `sync: false` values: `MONGODB_URI`, `WEB_URL`, `CORS_ORIGINS`, `GOOGLE_CLIENT_ID`, `EMAIL_FROM` and the Brevo login and key. Optionally add the GitHub App settings; its webhook URL is `https://<your-render-service>/api/v1/webhooks/github`. The blueprint uses `EMBEDDINGS=hashing` to fit the free plan's 512 MB; on a plan with more memory, switch to `local` for better matches.
4. **Vercel:** import the repo with **Root Directory** `apps/web`, then set `VITE_SOCKET_URL` (the Render URL, since rewrites cannot carry WebSockets) and `VITE_GOOGLE_CLIENT_ID`. If your Render service has a different URL, update it in [apps/web/vercel.json](apps/web/vercel.json): the `/api` rewrite and the `connect-src` entries.
5. **Google OAuth:** add the Vercel URL to "Authorized JavaScript origins".

## License

MIT © 2026 Ravindra Kumar
