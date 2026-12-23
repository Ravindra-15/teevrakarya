# Teevrakarya — rules for every Claude session

**Name:** Teevrakarya, from Hindi *teevra* (fast) + *karya* (work): fast work. **Author:** Ravindra Kumar. Use this author in every `package.json`, the README and the LICENSE (MIT). Request IDs use the prefix `TK-` (TK-1, TK-2, ...).

Teevrakarya is a client-progress tracker for software agencies. Clients send feedback (notes, screenshots, voice), AI splits it into requests, the team builds them, and GitHub commits/PRs prove what is done. Full spec: `docs/PROJECT_PLAN.md`. Read it before starting any phase. This file and `docs/` are the only sources of truth; ignore any other copy of the plan.

This is a portfolio project for interviews. Quality, security and clean UI matter more than speed.

## Non-negotiables

1. **Free only.** No paid APIs or services. Every dependency must be open source or have a free tier that needs no card. If a task seems to need something paid, stop and ask.
2. **India-only agencies for now.** Workspace creators must be in India; invited clients and team members can be anywhere. See "India rules" below.
3. **Security first.** Every permission rule is enforced on the server (API, Socket.io rooms, MCP tools, background jobs). UI hiding is never the only protection.
4. **Never commit secrets.** All keys go in `.env` (gitignored). Keep `.env.example` up to date with every variable, no real values.
5. **Ask when a product decision is unclear.** Do not guess business rules.
6. **Do not commit or push unless I ask.** Leave changes for my review.
7. **Work phase by phase** (see Build plan in `docs/PROJECT_PLAN.md`). At the start of a phase, show a short plan; at the end, run lint, type-check and tests, and summarise what was built and what is left.

## Stack (do not change without asking)

- Monorepo with npm workspaces: `apps/web`, `apps/api`, `apps/worker`, `apps/mcp`, `packages/shared` (Zod schemas, types, role/permission map shared by all apps).
- **Web:** React + Vite + TypeScript, Tailwind CSS, shadcn/ui, Framer Motion, TanStack Query, React Router, React Hook Form + Zod, Socket.io client, React Three Fiber + drei (3D map), Recharts.
- **API:** Node + Express + TypeScript, Zod validation on every input, Mongoose + MongoDB Atlas, Socket.io, Helmet, CORS allow-list, express-rate-limit, pino logging.
- **Worker:** one queue interface with two working drivers, chosen by env var: BullMQ (Redis via Docker Desktop locally) and Agenda (MongoDB). The app must run fully without Redis on the Agenda driver.
- **AI:** one adapter interface (`packages/shared` types, implementation in API/worker) with providers: Ollama (local dev), Groq free tier, Google Gemini free tier. Embeddings via Transformers.js (all-MiniLM-L6-v2) locally. OCR via Tesseract.js. All model output validated with Zod.
- **MCP:** official MCP TypeScript SDK; the MCP server calls the API with the user's personal token. It holds no data and no extra rights.
- **Tests:** Vitest (unit), Supertest (API), Playwright (main flows).
- **Hosting:** Vercel (web), Render (api + worker), MongoDB Atlas M0 (Mumbai region), Cloudinary free, Resend free or Nodemailer.

## Roles and permissions (summary — full matrix in the spec)

Roles per workspace: `owner`, `admin`, `member` (separate from project roles). Anyone who signs up without an invite gets their own workspace as `owner`. Owners and admins create projects and invite people. A user can belong to several workspaces.

Roles per project: `project_manager`, `tech_lead`, `developer`, `client_owner`, `client_member`.

- Clients cannot create anything without an invite. Invited people (clients and team members) join only the project they were invited to.
- Workspace owners and admins act as project managers on every project in their workspace; a project's creator is also added as its PM. Workspace members see only projects where they hold a project role.
- On accepting an invite, team roles join the workspace as `member`; clients stay linked to their project only.
- Account download and deletion exist from Phase 1. Deletion wipes personal data and keeps history as "Deleted user"; owners of workspaces with other people must transfer ownership first.
- Full list of workspace rules: `docs/PROJECT_PLAN.md` section 2.

- Developers and tech leads **never** receive estimates, budget status or change-request cost. Strip these fields in the API serializer per role, so they never reach the browser.
- Clients never see code (commits/PRs/files), team-only comments, or other projects. They see progress summaries.
- Invoices, payments and bank details are **out of scope**. Teevrakarya never stores them.
- Any request for a resource in another project returns **404**, not 403.
- One permission map in `packages/shared` is the single source of truth; API middleware, socket handlers, worker jobs and MCP tools all use it.
- Write a test for every row of the permission matrix.

## India rules

- **Workspace creators (agencies):** country fixed to India, mobile number must be a valid Indian number (+91, 10 digits starting 6–9), stored in E.164. This also applies when an invited user later creates their own workspace.
- **Invited clients and team members:** any country. Phone is optional, any country code (validated, stored in E.164). They set their own timezone.
- **Google sign-in:** a profile step after Google login asks for the phone number: required (Indian) for workspace creators, optional for invited users.
- Currency is **INR (₹)** for everyone, formatted with the Indian numbering system (`en-IN`: ₹1,23,456.00).
- Times are shown in the viewer's own timezone (default **Asia/Kolkata (IST)** for Indian users); dates shown as DD MMM YYYY (e.g. 23 Dec 2026). Store all times in UTC.
- Host data in India where the free tier allows (MongoDB Atlas AWS Mumbai `ap-south-1`).
- Follow India's DPDP Act 2023 basics: clear consent at sign-up, a privacy notice, purpose-limited data, user can download and delete their data, and breach logging.
- Show a polite "Teevrakarya is currently available in India only" message to workspace creators who fail these checks. Do not block by IP (unreliable, not free to do well).

## Security checklist (apply in every phase)

- Passwords: bcrypt (cost ≥ 12) or argon2; strong-password rule; account lockout/backoff after repeated failures.
- Auth: short-lived access token (15 min) + rotating refresh token in an httpOnly, Secure, SameSite cookie; refresh-token reuse detection; logout revokes.
- Google sign-in allowed (free OAuth), still subject to India rules for workspace creators.
- Email verification before joining a project; invite links single-use, 7-day expiry, bound to the invited email.
- Validate and sanitise every input (Zod); escape user content in the UI; no `dangerouslySetInnerHTML`.
- Rate-limit auth, uploads, AI and MCP endpoints.
- GitHub webhooks: verify `X-Hub-Signature-256` with a timing-safe compare; dedupe by delivery ID; respond fast and queue work.
- Uploads: size and MIME checks, images only for OCR, files stored in Cloudinary, never served from the API's disk.
- MCP tokens: hashed at rest, scoped read-only/read-write, 30-day expiry, revocable, every call logged as "via MCP".
- Audit log for every change (who, what, when, before/after), append-only.
- Optimistic concurrency (version field) on requests to stop silent overwrites.
- No stack traces or internal errors sent to clients in production.

## UI standards

- Clean, modern, consistent: shadcn/ui components, one colour system, light and dark mode, 8-px spacing scale.
- Every list has loading skeletons, empty states and error states. Every form shows inline validation.
- Modals: focus trap, Esc to close, return focus, no layout shift.
- Responsive from 360 px phones to wide desktops. Keyboard accessible, visible focus rings, WCAG AA contrast.
- Subtle motion with Framer Motion; respect `prefers-reduced-motion`.
- The 3D feature map loads lazily and falls back to a 2D list on weak devices.

## Code standards

- TypeScript `strict`. No `any` unless commented why.
- ESLint + Prettier; fix lint before finishing a phase.
- Small modules: routes → controllers → services → models. Business rules live in services, not routes.
- Shared Zod schemas in `packages/shared` used by both web and API.
- Meaningful commit-ready changes; update `README.md` and `.env.example` when setup changes.
