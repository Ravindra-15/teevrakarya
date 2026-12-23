# Prompt to paste in the first Claude Code session

Open the `D:\Teevrakarya` folder in VS Code, start a new Claude Code session there, and paste everything between the lines.

---

I'm building Teevrakarya, a portfolio project for job interviews (I'm a full-stack developer with 2 years' experience). Read `CLAUDE.md` and `docs/PROJECT_PLAN.md` fully before doing anything. They are the rules and the spec; follow them exactly. The files in this repo (`CLAUDE.md` and `docs/`) are the only source of truth; ignore any other copy of the plan.

What I want:
- A production-quality app: secure, well-structured, with a clean and modern UI (polished modals, loading/empty/error states, responsive, light and dark mode).
- The core features done properly: AI feedback intake (notes, screenshots, voice → draft requests the client confirms), GitHub commit and PR tracking across multiple repos (commits prove what is done), the client portal with live progress, the MCP server, and the 3D feature map.
- Correct role-based authorization for the workspace roles (owner, admin, member) and all 5 project roles, enforced on the server, with tests for every permission rule. Developers must never receive estimates or budget data; clients must never see code or team-only comments.
- India-only agencies for now: whoever creates a workspace needs an Indian mobile number and India as country. Invited clients and team members can be from any country. INR for money, data in the Mumbai region, DPDP Act basics, as described in CLAUDE.md.
- Every edge case in section 12 of the spec handled, each in the phase where its feature is built.
- Only free tools and free tiers. Nothing that needs payment.

How to work:
1. Start with **Phase 1 (Foundation)** only. First give me a short plan: folder structure, packages you'll install, data models for this phase, and the screens you'll build. Wait for my OK before writing code.
2. In Phase 1, run `git init` and add a `.gitignore` that excludes `.env`, so I can review every change as a diff. Also deploy a skeleton (web on Vercel, API on Render, database on MongoDB Atlas Mumbai) as early as possible, as the spec says.
3. Build the phase, then run lint, type-check and tests, and fix everything until they pass.
4. At the end of each phase, tell me: what was built, how to run it, what I need to set up myself (accounts, env values), and what's next.
5. Ask me whenever a product decision is unclear. Don't guess.
6. Don't commit or push unless I ask.

Before starting, list anything you need from me (for example Docker Desktop for local Redis, MongoDB Atlas, Google OAuth, Cloudinary and Groq accounts) and tell me which I can set up later.

---

## Prompts for later phases

When a phase is finished and checked, start the next one with:

> Phase N is done. Re-read `CLAUDE.md` and the Phase N+1 part of `docs/PROJECT_PLAN.md`, then give me the plan for Phase N+1 and wait for my OK.

Useful checks to ask for at any time:

- "Run a security review of everything built so far against the security checklist in CLAUDE.md, and list what's missing."
- "Check every row of the permission matrix has a passing test."
- "Review the UI on a 360 px phone width and on desktop, and fix layout problems."
