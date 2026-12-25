# Teevrakarya — project specification

Source of truth for what to build. This file and `../CLAUDE.md` (rules for how to build) are the only sources of truth; any other copy of the plan is out of date and must be ignored.

---

## 1. What Teevrakarya is

A shared workspace where clients send feedback and watch it get built. AI turns messy notes into tasks, and the code itself proves what is done.

- **Problem:** after every client demo someone rewrites screenshots and notes as tasks by hand, and later answers "is point 6 done yet?" by hand. Feedback lives in WhatsApp/email/PDFs, progress lives in Git.
- **Fix:** client drops feedback in; AI splits it into requests; the team builds; every commit and pull request links back to its request; the client sees live progress.
- **Users:** small software agencies and freelancers in India, and their clients and team members anywhere in the world.
- **Constraint:** runs entirely on free tools.

---

## 2. Organisation model

- **Workspace** = one agency account. Has many **projects** (one per client product).
- **Creating a workspace:** anyone who signs up directly (without an invite) gets their own workspace and becomes its **owner**. They must pass the India rules (section 10).
- **Workspace roles:** `owner`, `admin`, `member`. These are separate from the 5 project roles (section 3). Owners and admins create projects and invite people.
- **Several workspaces:** a person can belong to more than one workspace (for example a freelancer working with two agencies, or a client of two agencies).
- **Invites:** clients cannot create anything without an invite. An invited person (client or team member) joins only the project they were invited to. If someone signs up without an invite, they get a normal agency workspace.

**Workspace decisions (confirmed in Phase 1):**
- **Owners and admins act as project managers on every project in their workspace.** Whoever creates a project is also added to it as project manager.
- **Workspace `member`s see only the projects where they hold a project role.** They cannot create projects or manage workspace members.
- **When an invite is accepted, team roles (PM, tech lead, developer) join the workspace as `member`.** Clients are linked only to their project and never see the workspace.
- **Only the owner changes workspace roles (admin ↔ member) and transfers ownership.** There is exactly one owner. Admins can remove members, but not admins or the owner. The owner cannot leave without transferring ownership first.
- **Removing someone from a workspace (or them leaving) removes all their project roles in it at once.**
- **Managing project members follows invite rights:** you can change the role of, or remove, only someone whose role you could invite. Anyone can leave a project. Nobody changes their own role.
- **Accepting an invite from the emailed link also verifies that email address.**
- **An agency account may create more than one workspace.**

- **Project** links any number of **repositories** (e.g. `web` React, `api` Node, `mobile` Flutter, `admin` React), each tagged with its tech stack.
- **Members** join a project with one project role. Developers can optionally be limited to specific repos.
- **Meeting** = a group of feedback items (e.g. "19 Dec demo").
- **Request** = one unit of work. Can need one or more repos. Has a human ID per project: `TK-1`, `TK-2`, …

---

## 3. Roles and permissions

| Action | Project manager | Tech lead | Developer | Client owner | Client member |
| --- | --- | --- | --- | --- | --- |
| See requests, board and progress | Yes | Yes | Yes | Yes | Yes |
| Send feedback and new requests | Yes | Yes | No (internal tasks only) | Yes | Yes |
| Approve scope and set priority | Yes | No | No | Confirms | No |
| Move cards and link commits | Yes | Yes | Own assigned work | No | No |
| Connect repositories and webhooks | Yes | Yes | No | No | No |
| See commits, pull requests and files | Yes | Yes | Yes | Summary only | Summary only |
| Write and read team-only comments | Yes | Yes | Yes | No | No |
| See estimates, budget and change cost | Yes | No | No | Yes | No |
| Accept or reopen finished work | No | No | No | Yes | No |
| Invite people | Team and client | Developers | No | Client members | No |
| See full change history | Yes | Code events | Own actions | Client actions | No |

Rules:
- Enforced on the server for every API route, Socket.io room, worker job and MCP tool.
- Hidden fields are removed by the API serializer per role, so they never reach the browser.
- Cross-project access returns 404.
- AI summaries, reports and MCP answers are built only from the reader's allowed data.
- Budget status and estimates: the project manager edits them; the client owner can see them but not edit them.
- Member lists: everyone in a project sees names and roles; only team roles see email addresses.

**Request rules (decided in Phase 2):**
- **Approval:** a new request starts in *Requested*. Requests from a client member wait for the client owner to confirm them. Requests from the client owner or the team count as confirmed. Only the project manager approves (*Requested → Approved*), and can send an approved request back.
- **Moving work:** PMs and tech leads move any approved card between *Approved, In progress, In review* and *Done*. Developers move only cards assigned to them.
- **Accepting and reopening:** only the client owner accepts (*Done → Client accepted*) or reopens (*Done/Client accepted → In progress*). Reopening needs a reason, which is posted as a shared comment, and is counted.
- **Internal tasks:** created by the team (developers can create only these). They start in *Approved* and skip client acceptance. Clients never see them, their comments, or their history.
- **Editing:**
  - PMs and tech leads edit any request.
  - The creator edits their request while it is still *Requested*, and their own internal tasks at any time.
  - The client owner edits client requests while they are still *Requested*.
  - Only the PM sets priority. PMs and tech leads assign people (team members only) and due dates.
- **Commercial:** only the PM sets the paid-change flag and the estimate (hours and/or ₹). The client owner sees them. Tech leads and developers see only "Approved change". Client members see nothing.
- **Archiving:** requests are archived by the PM, never deleted, and can be restored.
- **Comments:** each comment is *shared* (everyone who can see the request) or *team-only* (team roles). Authors edit and remove their own comments; the PM can remove any (the text is erased). Comment text never goes into the audit log.
- **Meetings:** PMs, tech leads and client owners create and edit them; everyone sees them.
- **History:**
  - PM: everything.
  - Tech lead: code events and their own actions.
  - Developer: their own actions.
  - Client owner: client actions (never internal or team-only events).
  - Client member: none.
  - Commercial values are removed for roles without commercial access.
- **Edit conflicts:** every change names the version it started from. A stale save gets 409 "changed by someone else".

**Live updates and notifications (decided in Phase 3):**
- **Live updates:** Socket.io connections authenticate with the access token (never a cookie) and a live session. Joining a project's room runs the same access check as the API, every time.
- **Rooms:** each project has a team room and a client room, plus a room per user and per session. Events about internal tasks or team-only comments go to the team room only. Events carry only IDs; the browser re-fetches through the API, which applies the viewer's role.
- **Losing access:** removal from a project or workspace drops the person from its rooms at once, and a role change makes them rejoin with the new role. Logging out ends that session's connection; "sign out everywhere", password changes and account deletion end all of them.
- **Presence:** the people currently viewing a project (names only, which members can already see).
- **Notifications:**
  - assignment (to the assignee)
  - a client member's request (to the client owner, to confirm)
  - approval (to the creator)
  - done (to the client owner and the creator; never for internal tasks)
  - reopened and accepted (to the assignees and PMs)
  - new comments (to the creator, assignees and earlier commenters, but only those allowed to read that comment)
  - The person who acted is never notified. Each person sees and marks only their own notifications.
- **Notification emails:** sent for assignment, confirmation needed, done, reopened and new comments. Everyone can turn them off in Account; in-app notifications stay on. Notifications are deleted after 180 days.

**Feedback intake (decided in Phase 4):**
- **Who sends feedback:** project managers, tech leads, client owners and client members (the same people who send requests). Developers do not.
- **Who sees a batch:** its author; project managers see every batch; the client owner also sees batches from the client side. Nobody else (other people get 404).
- **Drafts:** only the author turns drafts into requests, edits them first, or discards and restores them. The normal request rules then apply, so a client member's request still waits for the client owner. Only a project manager's priority is used as the real priority; anyone else's choice is kept as the request's *suggested priority* for the PM. The author or a project manager can delete a batch or a screenshot (requests already created stay).
- **Screenshots:** PNG, JPEG or WebP only, checked by their bytes (not the name or label), at most 5 MB each and 6 per batch. Each image is re-saved (EXIF/GPS removed, at most 2400 px, WebP) before it is stored, and shown only through signed links that last about an hour.
- **Invoices and bank details:** screenshots whose text looks like an invoice, bank details, a card or a PAN/GSTIN are held back: never sent to AI, their text not kept, visible to project managers only (who are notified and can delete or release a false alarm). Card numbers, bank account numbers, IFSC codes and PANs are removed from typed notes before anything is saved.
- **AI:** off by default. When on (Ollama, Groq or Gemini, all free), it runs only in the worker; its answer is validated with Zod, retried once, and replaced by a plain line-by-line split when unusable. A busy provider makes the job retry later; on the last try the plain split is used. Answers are cached for 30 days. Each project may send 20 batches per hour.
- **Voice:** the browser's Web Speech API (English (India), Hindi, English (US)); only the text reaches Teevrakarya.
- **Duplicates:** each draft is compared with the project's open requests the author can see; a close match is shown as "Looks like TK-12" (by title words; by meaning too since Phase 6).

**Code tracking (decided in Phase 5):**
- **Connecting GitHub:** through a GitHub App with read-only permissions (Contents, Metadata, Pull requests), never personal tokens. Project managers and tech leads install it; an installation is linked to the workspace only after GitHub confirms, with the person's own sign-in, that they can manage it. Each GitHub repository can be connected to one project at a time, so a key like `TK-12` is never ambiguous.
- **Linking:** any commit message, pull request title or body, or branch name mentioning a request's key links to that request in the repository's project. One commit may link to several requests. A person can link or unlink code by hand (PMs and tech leads on any request, developers on their own assigned work); an unlinked item is never linked again automatically.
- **Automatic moves (forward only):** the first linked commit moves *Approved* → *In progress*; an open, non-draft pull request moves *Approved/In progress* → *In review*; a pull request merged into the repository's done branch moves the request to *Done* once every needed repository has a merged pull request. Requests waiting for approval, done or accepted are never moved; nothing ever moves backwards. Moves use the version field like a person's move and notify as usual ("the code was merged").
- **Needed repositories:** every repository with linked code counts as needed; a lead can add a repository as needed or mark one not needed (which can finish the request). Disconnected repositories no longer hold a request back.
- **Edge cases:** force-pushed commits are marked removed (cards stay where they are; leads get a notification); a pull request closed without merging is marked closed; renamed or transferred repositories are followed by GitHub's numeric id; uninstalling the app or removing a repository from it disconnects the repository and keeps its links read-only; the first connect imports the last 100 commits and 50 pull requests (links only, no moves); after a restart, or on "Sync now", each repository catches up from its last seen commit.
- **Who sees code:** PMs, tech leads and developers see commits, pull requests and changed files; developers may be limited to some repositories by a lead. Clients see only per-repository progress and counts, never commit messages, titles, authors or links. Code events are team-only in the history; tech leads see code events and moves made by GitHub.

**AI matching and assistant (decided in Phase 6):**
- **Embeddings:** Transformers.js with `all-MiniLM-L6-v2` (quantised, 384 dimensions) in the worker, downloaded once (about 23 MB) into `MODELS_DIR`; `EMBEDDINGS=local|hashing|off` (hashing is a word-hashing fallback for small servers and tests). A request is embedded when it is created and when its title, description or done-when checks change (unchanged text is skipped by hash). Each vector records its model, so vectors from different models are never compared; the worker backfills missing ones when it starts. Texts are cut to about 1,000 characters (the model reads about 256 tokens) and embedded 8 at a time to keep memory flat.
- **Vector search:** `VECTOR_SEARCH=memory` (cosine similarity in the worker) or `atlas` (`$vectorSearch` with the index in `docs/atlas-vector-search.md`). Every search is filtered by project and model, and by `internal: false` for clients.
- **Suggested links:** after a push or a catch-up (not the first import), commits that mention no key are compared with requests that are approved, in progress or in review. If the best match reaches the cutoff (0.5 for the local model, 0.45 for hashing; `AI_SUGGEST_THRESHOLD` overrides), a code link in state `suggested` is created with its score. PMs and tech leads decide on any request, developers only on their assigned work. Confirming turns it into a manual link and runs the usual forward-only moves; rejecting dismisses it for good. Suggestions and their history are team-only.
- **Duplicates by meaning:** a feedback draft with no title-word match is compared by embedding with the requests its author can see (internal tasks only for team authors). From 0.65 (local model) or 0.6 (hashing) it is flagged as a likely duplicate. If embedding fails, word matches still apply.
- **Ask the project:** every project role may ask (`assistant.ask`), up to 500 characters. The worker checks access again, finds up to 10 requests the person may see (keys named in the question, meeting titles, vector search, then words), and writes their facts with that person's rules: money only for PMs and client owners, code titles for the team and counts for clients, comments by visibility, no internal tasks for clients. The AI answers in JSON (at most 1,500 characters plus cited keys); keys outside the facts are dropped. With AI off or failing, the closest requests are listed instead. Answers are visible only to the person who asked, kept 30 days, clearable, and part of the data export.
- **Daily reports:** every project role (`report.daily`). *Today's priorities* starts with the person's own section (PM: waiting for approval; client owner: waiting for their confirmation and ready to check; developer: their assigned work; tech lead: in review; client member: their requests in progress), then overdue, due today, and urgent or high priority; at most 8 items a section, each request once. *Today's progress* lists what was accepted, done, reopened, moved to review, approved or created today in the viewer's timezone, and for the team how many commits were linked. Reports come from a template; the AI may rephrase them (at most 14 lines), but one line naming an unknown key rejects the whole reply. They are WhatsApp-ready (`*bold*` and bullets) with Copy and a `wa.me` share link.
- **Limits:** 40 questions and reports per person per hour (`RATE_LIMIT_ASSISTANT`) and 100 per project per hour (`AI_ASK_PER_HOUR`); valid AI replies are cached for 7 days.

**Client portal and 3D map (decided in Phase 7):**
- **Progress portal (Overview):** counts per meeting (plus "Not from a meeting"): waiting, in progress, done, accepted; clients never count internal tasks. "Waiting for you" uses the same role rules as the daily report (client owner: to confirm, ready to check; PM: to approve; developer: their work; tech lead: in review; client member: their requests), plus overdue work, at most 8 each. Paid-change totals (count, hours, ₹) only for the PM and client owner. The latest published release notes are linked.
- **Accepting and reopening:** accepting may carry a note, reopening needs a reason; both become a shared comment, and the move returns its id so up to three screenshots can be attached to it.
- **Replies:** one level deep, on top-level comments only; a reply keeps its thread's visibility.
- **Mentions:** the browser suggests people who can read the comment; the server keeps only project members whose role can read it (and see the request), drops anyone else silently, and stores them on the comment. Mentioned people get a "mentioned you" notification (and email) instead of the usual "new comment" one.
- **Comment screenshots:** PNG, JPEG or WebP, 5 MB each, at most three per comment, added by the comment's author within an hour of writing it. Same byte checks and re-encoding as feedback. The `comment.check_attachments` job reads each file (Tesseract.js) and holds back anything that looks like an invoice or bank document (PMs only, PMs notified; a PM can release a false alarm); the text is never kept. Until checked, only the author and PMs can open them. Removing a comment deletes its screenshots. Comments and their screenshots are part of the data export.
- **Release notes:** project managers only (`release.manage`); everyone reads published notes (`release.view`). A draft is built from client-visible requests that are done or accepted, with their finish date inside the period (up to 92 days, in the PM's timezone), grouped New / Improved / Fixed. The PM edits the title, intro and lines and may remove lines (never add requests). AI polishing runs in the worker and is used only if it returns exactly the same requests, one line each, with no other keys; if the draft was edited meanwhile, the PM's text wins. Publishing re-checks visibility, notifies everyone in the project (in-app and email), and freezes the notes.
- **3D feature map:** `GET /map` returns nodes (requests, repositories, and for the team commits and files) and links, capped at 300 requests, 400 commits and 150 files. Clients get requests and repositories only; developers limited to some repositories see only those. The web app lays it out deterministically (repositories inside, requests on a ring near their repositories, height = progress, commits between, files under their repository) and draws it with React Three Fiber, loaded only when shown. Labels are plain HTML positioned from the 3D scene. Without WebGL, with data saver, on fewer than 4 cores or 4 GB, or on screens under 640 px, the 2D list is shown first (and is always one click away).

---

## 4. Money and commercial info

- **Out of scope:** invoices, payment receipts, bank details. Never stored.
- **In scope (PM + client owner only):** optional estimate on a change request (hours or ₹ amount, INR), project budget status (on track / at risk / over), in-scope vs paid-change flag.
- **Developers see:** request, priority, deadline, progress; a change request shows only "Approved change".
- If an upload looks like an invoice or bank document, the intake job flags it and makes it visible to the PM only.

---

## 5. Features (v1)

1. **Feedback intake** — paste notes, upload screenshots, record voice (browser Web Speech API); group by meeting; single-request form.
2. **AI request extraction** — split notes into requests (title, type: bug/change/feature, suggested priority, done-when checklist); flag duplicates; client confirms each before work starts.
3. **Work board** — columns: Requested → Approved → In progress → In review → Done → Client accepted. Drag and drop, assignees, deadlines, filters (meeting, type, person, repo). Live updates.
4. **Code tracking (GitHub)** — connect one or more repos per project; webhooks for push and pull_request; `TK-12` in a commit links automatically; AI suggests links for commits without IDs, a developer confirms; merged PR on the configured branch moves the request toward Done.
5. **Client portal** — progress per meeting ("19 Dec demo: 8 of 11 done"); accept or reopen with comment and screenshot; threaded comments, mentions, in-app + email notifications.
6. **Reports and AI assistant** — one click "Today's priorities" / "Today's progress" as short points ready for WhatsApp; client-friendly release notes; "ask the project" Q&A over the project's own data.
7. **3D feature map** — requests, commits and files as connected nodes, coloured by repo; click a request to see the code that delivered it.
8. **MCP server** — see section 9.

Later (v2): learned time estimates, Slack/Discord notifications, GitLab.

---

## 6. End-to-end flow

1. Client sends notes/screenshots.
2. AI splits them into draft requests.
3. Client confirms each request.
4. PM approves and assigns; team builds.
5. Push / PR arrives by webhook.
6. Commit is linked to the request (by ID or confirmed AI suggestion).
7. When every needed repo has a merged, linked PR (or a lead marks a repo not needed), the card moves to Done.
8. Client accepts (closed) or reopens (back to In progress with their comment).

---

## 7. How data is fetched

**GitHub (push, not polling)**
1. Lead connects a repo → Teevrakarya registers a webhook.
2. GitHub POSTs push / pull_request events to `/webhooks/github`.
3. API verifies the signature, stores the raw event with its delivery ID, replies < 1 s.
4. Worker job parses commits, links IDs, asks AI to match the rest.
5. First connect: one-time import of the last 100 commits via Octokit. After downtime: catch-up job from the last seen commit per repo.

**Client uploads**
1. File → Cloudinary; only the URL is stored.
2. Worker runs Tesseract.js on screenshots and sends text to the AI adapter.
3. AI returns JSON; Zod validates; retry once; on failure keep as a plain draft.
4. Drafts wait for client confirmation.

**Live updates**
- REST + TanStack Query for loading; Socket.io room per project for changes (`request.moved`, `request.updated`, `comment.added`, …). Room join is permission-checked; events are filtered per role.

---

## 8. AI (free)

| Job | Input | Output | Free option |
| --- | --- | --- | --- |
| Split feedback into requests | Notes, screenshot text, voice transcript | Requests as JSON | Groq or Gemini free tier; Ollama locally |
| Read screenshots | Image | Text | Tesseract.js |
| Match commits to requests | Commit message + changed files | Best request + score | Transformers.js embeddings + Atlas Vector Search |
| Daily priorities, progress, release notes | Today's changes | Short points | Same text model |
| Ask the project | Question + retrieved requests/commits | Answer with links | Same text model |

- One adapter; provider chosen by env var.
- Cache results; AI only in background jobs; rate-limit per project.
- Confidence cutoff for commit matching: below it, suggest nothing; above it, a person confirms.
- If the free limit is hit, jobs wait and retry; the app keeps working without AI.
- Providers (Phase 4): `AI_PROVIDER=none|ollama|groq|gemini`; default models `llama3.2`, `openai/gpt-oss-120b` (Groq retired `llama-3.3-70b-versatile` in 2026), `gemini-2.5-flash` (override with `AI_MODEL`). The Gemini key is sent in a header, never in the URL.
- Prompt safety: feedback is fenced as data and the model is told to ignore instructions inside it; its output can only become drafts that a person checks.
- OCR: Tesseract.js with the English data bundled in `node_modules` (no download at runtime), one image at a time per worker.
- Phase 6: embeddings and vector search as described in section 3; the assistant's prompts fence the facts as data, and the facts hold only what the reader may see. Every reply is validated with Zod and only valid replies are cached.

---

## 9. MCP server

Teevrakarya ships an MCP server so MCP-compatible assistants (Claude Desktop, VS Code, Cursor, or Teevrakarya's own chat on Ollama/Groq) can work with the project in plain language.

- Calls the normal API with the person's personal access token; no data, no extra rights.

| Tool | What it does | Allowed roles |
| --- | --- | --- |
| `list_projects` | My projects, my role in each, their ids | All roles |
| `list_my_requests` | Requests assigned to me (clients: requests I sent), with status | All roles |
| `get_request` | One request with comments, repos, linked commits | Anyone who can see it |
| `get_progress` | Done/pending per meeting or repo | All roles |
| `update_status` | Move a request | PM, tech lead, assigned developer |
| `add_comment` | Comment (team-only or shared) | All; team-only for team |
| `link_commit` | Link a commit to a request | PM, tech lead, developer |
| `draft_requests_from_notes` | Notes → draft requests | PM, client owner, client member |
| `write_daily_report` | Today's priorities/progress | All roles (shaped by role, as decided in Phase 6) |

Resources: project summary, today's report.
Safety: personal tokens (hashed, read-only or read-write, 30-day expiry, revocable); write tools flagged so assistants confirm; per-token rate limit; every call logged "via MCP".

**Decided in Phase 8:**
- **Transport:** stdio (Claude Desktop, VS Code, Cursor start it as a local process with `TEEVRAKARYA_URL` and `TEEVRAKARYA_TOKEN`). The server sends the token only over HTTPS, or to localhost.
- **Tokens:** `tkp_` + 32 random bytes; only the SHA-256 hash and the first characters (to recognise it) are stored. Created on the Account page by a verified user, at most 10 active; optional project limit (only projects the owner can open; other projects answer 404 and are left out of the project list). Read-only tokens may read and write private daily reports; read-write tokens may also move cards, comment, link code and send notes as feedback. A password change or reset revokes all tokens; account deletion deletes them; they appear in the data export without their secret.
- **Allow-list:** a token may call only the endpoints its tools need (projects, requests, comments, code, meetings, progress, release notes, repositories, feedback, assistant reports). Everything else, including accounts, sessions, tokens, invites, workspaces and settings, is refused with 403 whatever the owner's role. The normal permission checks then apply on top.
- **Accountability:** every call with a token, allowed or refused, is stored for 90 days and shown in the token's activity; changes are audited `via: mcp` and shown "via MCP" in the history; refused, expired or revoked tokens are logged in the security log; 300 calls per token per 15 minutes by default (`RATE_LIMIT_MCP`).
- **Drafts stay drafts:** `draft_requests_from_notes` sends the notes as feedback and returns the drafts with a link; only the author turns drafts into requests, in the web app.

---

## 10. India-specific requirements

- **Workspace creators (agencies) only:** country = India, mobile +91 (10 digits, starts 6–9), E.164 storage; friendly "India only for now" message otherwise. No IP blocking. An invited user who later creates their own workspace must pass these checks at that point.
- **Invited users (clients and team members):** any country. Phone number optional, with any country code (validated, stored in E.164). They choose their own timezone.
- **Google sign-in:** after Google login, a profile step asks for the phone number. Required (Indian mobile) for workspace creators; optional for invited users.
- INR currency with `en-IN` formatting for everyone, whatever their country; UTC storage; DD MMM YYYY dates.
- Times are shown in the viewer's own timezone. Default is Asia/Kolkata (IST) for Indian users; invited users from other countries pick theirs (pre-filled from the browser).
- MongoDB Atlas in AWS Mumbai (ap-south-1).
- DPDP Act 2023 basics: consent checkbox + privacy notice at sign-up, purpose-limited data, data export and account deletion, breach log.
- Optional Hindi labels later (v2); English first.

---

## 11. Security requirements

- Passwords bcrypt ≥ 12 / argon2, strong-password rule, lockout with backoff.
- Access token 15 min + rotating refresh token (httpOnly, Secure, SameSite cookie), reuse detection, server-side revoke.
- Email verification; invite links single-use, 7 days, bound to email.
- Zod on every input; no raw HTML rendering of user content.
- Helmet, strict CORS allow-list, rate limits on auth/uploads/AI/MCP.
- Webhook signature (timing-safe), delivery-ID dedupe.
- Upload size/type checks; Cloudinary storage.
- Append-only audit log.
- Optimistic concurrency on requests.
- Generic errors to clients in production; detailed logs server-side only.
- Tests for every permission rule and for webhook verification.

---

## 12. Edge cases

| Area | Case | How it is handled |
| --- | --- | --- |
| GitHub | Same webhook delivered twice | Store delivery ID; repeat ignored |
| GitHub | Wrong or missing signature | 401, logged, not processed |
| GitHub | Teevrakarya was down during pushes | Catch-up job from last seen commit per repo |
| GitHub | Force-push rewrites history | Missing commits marked "removed"; card not moved back automatically; lead notified |
| GitHub | Repo renamed, moved, disconnected | Match by GitHub numeric repo ID; disconnected repo keeps links read-only |
| GitHub | One commit mentions two requests | Linked to both |
| GitHub | PR closed without merge | Request stays in review; link marked "closed" |
| GitHub | Events arrive late or out of order | A pull request keeps its newest state (by GitHub's `updated_at`; a merge is final); one repository's events are processed one at a time |
| Requests | Needs two repos, one merged | Per-repo status; stays In review until all needed repos merged |
| Requests | Client reopens finished work | Back to In progress with comment (and up to 3 screenshots); reopen count tracked |
| Comments | Screenshot of an invoice on a comment | OCR check holds it back for PMs only; text never kept; PM can release a false alarm |
| Comments | @mention of someone who can't read the comment | Dropped silently on the server; no notification, nothing revealed |
| Release notes | Request archived or hidden after drafting | Dropped when publishing; published notes never change |
| Requests | Two people edit the same card | Version field; second save gets "changed by someone else" |
| Requests | Deleted after commits link to it | Archive, never hard-delete |
| AI | Broken JSON | Zod rejects, retry once, then plain draft |
| AI | Free limit reached | Jobs wait and retry; app works without AI |
| AI | Weak commit match | Below cutoff nothing suggested; above it a person confirms |
| Access | Developer removed from project | Sessions for that project end; socket rooms drop them |
| Access | Client calls another project's API | Scoped queries; 404 |
| Access | Invite link forwarded | Single-use, 7-day, bound to invited email |
| Files | Huge or unsafe upload | Size/type checks; resize images before OCR |
| Time | Different time zones | UTC storage; shown in each viewer's own timezone (IST default for Indian users) |
| India | Non-Indian phone when creating a workspace | Clear "India only for now" message |
| India | Invited client or team member outside India | Allowed; optional phone with any country code; own timezone |
| Access | Signs up without an invite | Gets a new agency workspace (India rules apply); never sees other workspaces |
| Access | Invited person already has an account | Accepts with the same email; joins only that project |

---

## 13. Data model (refined in Phase 1)

Built in Phase 1:

- `User` — name, email (unique), emailVerifiedAt?, passwordHash? (argon2id), googleId? (unique), phoneE164? (required and Indian for agency accounts), country? ("IN" for agency accounts), timezone (IANA, default "Asia/Kolkata"), accountType (agency/invited), consentAt, consentVersion, failedLoginCount, lockedUntil?, lastLoginAt?, deletedAt? (personal fields wiped on deletion), createdAt.
- `Workspace` — name, ownerId.
- `WorkspaceMembership` — workspaceId, userId, role (owner/admin/member). A user can have many.
- `Project` — workspaceId, name, description, keyPrefix ("TK"), counter, budgetStatus? (PM/client owner only), createdBy, archivedAt?, createdAt.
- `ProjectMembership` — projectId, workspaceId, userId, role, repoIds[] (developer limits, used from Phase 5), addedBy.
- `Invite` — workspaceId, projectId, email, role, tokenHash (unique), invitedBy, expiresAt (7 days), usedAt?, usedBy?, revokedAt?.
- `Session` — userId, expiresAt (30 days), lastUsedAt, revokedAt?, revokedReason?, userAgent, ip.
- `RefreshToken` — sessionId, userId, tokenHash (unique), expiresAt, usedAt? (a used token presented again revokes the session).
- `EmailToken` — userId, purpose (verify_email/reset_password), tokenHash (unique), expiresAt, usedAt?.
- `AuditEvent` — workspaceId?, projectId?, actorId, via (web/mcp/webhook/system), action, targetType, targetId, before, after, ip, at. Append-only.
- `SecurityEvent` — type, userId?, ip, userAgent, details, at. Append-only; the DPDP breach log.

Later phases:

- `Repository` — projectId, workspaceId, installationId, githubRepoId (number; unique among connected repositories), fullName, label, techTags[], defaultBranch, doneBranch, lastSeenCommitSha, lastEventAt, importStatus, importSummary, connectedBy, connectedAt, disconnectedAt?, disconnectReason?. *(Built in Phase 5: webhooks belong to the GitHub App, so no per-repository webhookId.)*
- `GithubInstallation` *(Phase 5)* — installationId, workspaceId, account login/id/type, linkedBy, suspendedAt?, deletedAt?.
- `GithubState` *(Phase 5)* — one-time install state: tokenHash, userId, projectId, expiresAt (10 minutes), usedAt?.
- `Commit` *(Phase 5)* — repositoryId, sha, message, authorName, authorLogin (no email), committedAt, branches[], files[] (≤100), requestNumbers[], removedAt?.
- `PullRequest` *(Phase 5)* — repositoryId, number, title, state (open/closed/merged), draft, base/head branch, authorLogin, requestNumbers[], mergedAt?, closedAt?.
- `Meeting` — projectId, title, date.
- `Request` — projectId, key ("TK-12"), title, description, type, priority, status, assigneeIds[], repoIds[] (needed), perRepoStatus, meetingId?, isChange, estimate? (PM/client only), confirmedByClientAt?, acceptedAt?, reopenCount, archivedAt?, version, embedding.
- `CodeLink` *(built as CommitLink's successor in Phase 5)* — requestId, repositoryId, kind (commit/pull_request), ref (SHA or PR number), state (linked/removed/open/merged/closed/dismissed/suggested), source (commit_message/pull_request/branch/manual), title, url, author, occurredAt, baseBranch?, linkedBy? (null = automatic).
- `Comment` — requestId, authorId, body, visibility (team/shared); Phase 7 added `parentId` (one level of replies) and `mentionIds[]`. Screenshots are `Upload` documents with `kind: attachment` and a `commentId`.
- `Upload` — projectId, workspaceId, feedbackId, uploadedBy, kind ("screenshot"), name, storage (database/cloudinary), storageKey, mimeType, width, height, bytes, ocrStatus, ocrText? (financial details removed; never kept for flagged files), flaggedSensitive, sensitiveReasons[], releasedBy?, deletedAt?. *(Built in Phase 4: the URL is signed per viewer instead of stored.)*
- `Feedback` *(Phase 4)* — projectId, workspaceId, meetingId?, authorId, authorRole, notes (redacted), redactions, status (queued/processing/ready/failed/cancelled), source (ai/plain), fallbackReason?, aiProvider?, aiModel?, drafts[] (title, description, type, suggested priority, doneWhen[], status pending/created/discarded, requestKey?, duplicateOf?), processedAt?.
- `StoredFile` *(Phase 4)* — screenshot bytes for the database storage driver.
- `AiCacheEntry` *(Phase 4)* — key (SHA-256 of prompt version, provider, model and input), drafts; expires after 30 days.
- `RealtimeEvent` *(Phase 4)* — outbox for live events raised by the worker; the API relays them to Socket.io through a change stream; expires after an hour.
- `Request` gained `doneWhen[]`, `suggestedPriority?` and `feedbackId?` in Phase 4, and `repoIds[]` (needed) and `reposNotNeeded[]` in Phase 5 (per-repository progress is computed from its code links). Phase 6 added `embedding` (384 numbers, never sent to the browser), `embeddingModel` and `embeddingHash`.
- `Commit` gained `embedding` and `embeddingModel` in Phase 6; `CodeLink` gained `score` and the `suggestion` source.
- `AiAnswer` *(Phase 6)* — projectId, workspaceId, userId, role, kind (question/priorities/progress), question, status (queued/thinking/ready/failed), answer, sources[] (key, title), source (ai/search/template), provider?, model?, error?, readyAt?; deleted after 30 days.
- `ReplyCache` *(Phase 6)* — key (SHA-256 of prompt version, provider, model and prompt), reply (only replies that passed validation), provider, model; deleted after 7 days.
- `WebhookDelivery` — deliveryId (unique), event, action?, installationId?, githubRepoId?, payload (cleared once processed), status (queued/processed/ignored/failed), error?, receivedAt (expires after 90 days), processedAt?.
- `ReleaseNote` *(Phase 7)* — projectId, workspaceId, title, intro, from, to (calendar dates), status (draft/published), items[] (requestId, key, type, line), source (template/ai), polishing, polishError?, createdBy, publishedBy?, publishedAt?, version.
- `McpToken` *(Phase 8)* — userId, name, tokenHash (SHA-256, unique), hint, scope (read/write), projectIds[] (empty = all), expiresAt (30 days), lastUsedAt?, revokedAt?, revokedReason?.
- `McpCall` *(Phase 8)* — tokenId, userId, method, path, status, at; deleted after 90 days.
- `Notification` — userId, type, payload, readAt?.

---

## 14. Build plan (8 phases)

1. **Foundation** — `git init` + `.gitignore` (excludes `.env`), monorepo, TypeScript, lint/test setup, auth (email + Google, with the profile step for phone), India rules for workspace creators, workspace roles and project roles, workspaces/projects, invites, queue interface with BullMQ and Agenda drivers. Deploy a skeleton on day 1.
2. **Requests and board** — request model, Kanban with drag and drop, comments, team-only notes, audit log, permission middleware + tests.
3. **Live updates and notifications** — Socket.io rooms, presence, in-app + email notifications.
4. **AI intake** — uploads, OCR, AI adapter, Zod-checked extraction, client confirmation screen.
5. **GitHub tracking** — multi-repo connect, webhook endpoint, queue, ID linking, catch-up import, per-repo progress.
6. **AI matching and assistant** — embeddings, vector search, suggested links, ask-the-project, daily reports.
7. **Client portal and 3D map** — per-meeting progress, accept/reopen, role-gated estimates, release notes, React Three Fiber graph.
8. **MCP server and polish** — MCP server with personal tokens, full permission test suite, seed demo data, README with diagrams, demo video.

Each phase ends with something demo-able, passing lint, type-check and tests.

---

## 15. Free services

| Need | Free option |
| --- | --- |
| Frontend hosting | Vercel Hobby |
| Backend + worker | Render free (sleeps when idle) |
| Database + vectors | MongoDB Atlas M0, Mumbai |
| Queue | BullMQ + Redis (Docker Desktop) locally; Agenda (MongoDB) kept working as a second driver, chosen by env var, so the app can run without Redis; Upstash free or Agenda when deployed |
| Files | Cloudinary free |
| Text AI | Ollama local; Groq / Gemini free tier |
| Embeddings | Transformers.js |
| OCR | Tesseract.js |
| Email | Resend free or Nodemailer + Gmail locally; Nodemailer + Brevo's free relay on port 2525 on Render free (which blocks SMTP ports 465 and 587) |
| Login | Own JWT auth + Google OAuth |
| GitHub | Webhooks + REST API (Octokit) |
| Local webhooks | smee.io / ngrok free |
| UI / 3D | Tailwind, shadcn/ui, Framer Motion, Recharts, Three.js, React Three Fiber, drei |

Total cost: ₹0. Free-tier limits change; check each when signing up.
