# Demo walkthrough (about 6 minutes)

A script for recording a demo video of Teevrakarya. It uses the demo data from `npm run seed`.

## Before recording

1. `npm run dev`, then in a second terminal `npm run seed`.
2. Open three browser profiles (or one normal and two private windows) at http://localhost:5173 and sign in as:
   - **Asha Verma**, workspace owner and project manager: `asha@demo.test`
   - **Fatima Ali**, client owner in Dubai: `fatima@demo.test`
   - **Neha Gupta**, developer: `neha@demo.test`

   Password for all: `DemoTeevra2026`.
3. Optional: build the MCP server (`npm run build -w @teevrakarya/mcp`) and connect Claude Desktop with a token (see the README).

## Script

| Time | Who | Show | Say |
| --- | --- | --- | --- |
| 0:00 | Fatima | Overview of *Shopkart*: progress per meeting, "Waiting for you" | "Clients see progress per meeting, in their own timezone, without asking the agency." |
| 0:40 | Fatima | Feedback tab: paste two lines of notes, attach a screenshot | "Notes, voice or screenshots become draft requests. Screenshots that look like invoices never reach the AI." |
| 1:20 | Asha | Board: approve a request, assign Neha, drag a card | "Every move is checked on the server; edits from two people never overwrite each other." |
| 2:00 | Neha | The same board updates live; open TK-1, team-only comment | "Team notes never reach the client's browser: the API filters them, not the UI." |
| 2:40 | Asha | Code tab and the 3D Map: click a request, see its commits and files | "A commit that mentions TK-12 links itself and moves the card. Clients see only summaries." |
| 3:20 | Fatima | Open TK-7 (reopened): reason, screenshot, accept TK-2 with a note | "Accept or reopen with a reason and screenshots." |
| 3:50 | Asha | Assistant: "What is still open for the 19 Dec demo?", then Today's priorities → Share on WhatsApp | "Answers use only what this person may see." |
| 4:30 | Asha | Release notes: build a draft, polish, publish; Fatima sees it | "Client-friendly notes from finished work, never internal tasks or money." |
| 5:10 | Asha | Account → AI assistants: token; Claude Desktop: "Start TK-6 and leave a comment for the client" | "Claude works through the same API and permissions; the history says via MCP." |
| 5:50 | Fatima | Account → Privacy: download my data | "Built for India's DPDP Act: consent, export, deletion, breach log." |

## Points worth saying in an interview

- One permission map shared by the API, sockets, jobs and the MCP server, with a test that walks every row for every role.
- 404 instead of 403 for other projects, and commercial fields removed in the serializer for roles that may not see them.
- AI output is validated with Zod, has a fallback for every job, and only ever proposes: people confirm drafts and suggested links.
- Free stack: MongoDB Atlas M0 (Mumbai), Render, Vercel, local embeddings, Tesseract.js OCR, free AI tiers.
