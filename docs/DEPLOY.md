# Deploying Teevrakarya on free tiers

| Part | Service | Free plan |
| --- | --- | --- |
| Web app | Vercel Hobby | Static site plus a rewrite that forwards `/api` to Render |
| API + worker | Render, one free web service | 512 MB, sleeps after 15 minutes without traffic |
| Database | MongoDB Atlas Free (M0), AWS Mumbai | 512 MB |
| Email | Brevo SMTP relay | 300 emails a day |

Nothing here needs a card. It takes about 45 minutes. Each service needs the other's address, so follow the steps in order.

**Before you start.** Push the latest `main` to GitHub, because Render and Vercel build from GitHub. Your local `.env` is never uploaded: every setting below is typed into the dashboards.

## 1. MongoDB Atlas (database)

1. Sign up at [cloud.mongodb.com](https://cloud.mongodb.com) and create a **Free** cluster. Choose **AWS** and **Mumbai (ap-south-1)**.
2. **Database Access → Add New Database User.** Choose password authentication, then **Autogenerate Secure Password** (it has letters and digits only, so it needs no URL encoding). Role: *Read and write to any database*. Save the password.
3. **Network Access → Add IP Address → Allow access from anywhere** (`0.0.0.0/0`). Render's free plan has no dedicated IP address, so the long password is what protects the database. You can narrow this later to the IP ranges shown in Render under your service's **Connect → Outbound**.
4. **Connect → Drivers** and copy the connection string. Add the database name `teevrakarya` before the `?`:

   ```text
   mongodb+srv://USER:PASSWORD@cluster0.abcde.mongodb.net/teevrakarya?retryWrites=true&w=majority
   ```

## 2. Brevo (email)

Render's free plan blocks outgoing SMTP on ports 465 and 587, so Gmail SMTP cannot send from there. Brevo's relay also listens on port 2525, which is open. The mailer insists on TLS for that port.

1. Sign up at [brevo.com](https://www.brevo.com) on the free plan and complete your profile. If Brevo asks you to activate transactional email, do that.
2. **Senders, domains & dedicated IPs → Senders → Add a sender.** Use the address emails should come from (your Gmail works), then click the confirmation link Brevo emails you.
3. Go to **SMTP & API → SMTP**. Copy the **Login**, which looks like `xxxx@smtp-brevo.com`.
4. Click **Generate a new SMTP key** and copy the key. Use the SMTP key, not an API key.

Free emails carry a small "Sent with Brevo" footer. Mail from a Gmail sender can land in spam: tell testers to check there. A domain of your own, verified in Brevo, fixes this later.

## 3. Google sign-in (your own client)

The Google client ID in your local `.env` is borrowed and temporary, so create your own:

1. In [console.cloud.google.com](https://console.cloud.google.com), create a project called *Teevrakarya*.
2. Open **Google Auth Platform → Branding** (also called the OAuth consent screen). Choose **External** and enter the app name and your support email. Keep the default scopes (`openid`, `email`, `profile`).
3. Under **Audience**, click **Publish app**. With only these basic scopes, no Google review is needed.
4. Go to **Clients → Create client → Web application** and add `http://localhost:5173` under **Authorized JavaScript origins**. The Vercel address is added in step 6. Leave redirect URIs empty: the app uses Google's sign-in button, which needs only origins.
5. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`). The same value goes into both Render and Vercel. Put it in your local `.env` too.

## 4. Render (API + worker)

1. Sign up at [render.com](https://render.com) with GitHub.
2. Click **New → Blueprint** and pick the `teevrakarya` repository, branch `main`. Render reads [render.yaml](../render.yaml) and shows one web service, `teevrakarya-api`, in Singapore (Render's closest region to India). Your data stays in Mumbai on Atlas.
3. Fill in the values it asks for:

   | Key | Value |
   | --- | --- |
   | `MONGODB_URI` | The connection string from step 1 |
   | `WEB_URL` | `https://teevrakarya.vercel.app`: the Vercel address you plan to use (fix it in step 6 if it turns out different) |
   | `CORS_ORIGINS` | The same address as `WEB_URL` |
   | `GOOGLE_CLIENT_ID` | The client ID from step 3 |
   | `EMAIL_FROM` | `Teevrakarya <your-verified-sender@gmail.com>` |
   | `SMTP_USER` | The Brevo login |
   | `SMTP_PASS` | The Brevo SMTP key |

   Leave the optional ones empty for now: Cloudinary, Groq, Gemini and the six GitHub App values. Empty counts as "off". Render generates `JWT_ACCESS_SECRET` itself.

4. Click **Apply**. The first build takes 5–10 minutes. When it shows **Live**, open `https://teevrakarya-api.onrender.com/healthz`, which should answer `{"status":"ok"}`.
5. **Check the address Render gave you.** If the name was taken, Render adds a suffix (for example `teevrakarya-api-x7k2.onrender.com`). In that case, update the old address in three places in [apps/web/vercel.json](../apps/web/vercel.json): the `/api` rewrite and the `https` and `wss` entries in `connect-src`. Then commit and push.

## 5. Vercel (web app)

1. Sign up at [vercel.com](https://vercel.com) with GitHub (Hobby plan).
2. Click **Add New → Project** and import `teevrakarya`.
3. Name the project `teevrakarya` to get `teevrakarya.vercel.app` if it is free.
4. Next to **Root Directory**, click **Edit** and choose `apps/web`. The framework (Vite), build command and output folder come from [apps/web/vercel.json](../apps/web/vercel.json): leave them as they are.
5. Add these **Environment Variables**:

   | Key | Value |
   | --- | --- |
   | `VITE_SOCKET_URL` | `https://teevrakarya-api.onrender.com` (your Render address). Live updates connect to it directly, because Vercel rewrites cannot forward WebSockets. |
   | `VITE_GOOGLE_CLIENT_ID` | The client ID from step 3 |

6. Click **Deploy**, then note the production address under **Settings → Domains**.

`VITE_*` values are baked in when the site is built. After changing one, run **Deployments → ⋯ → Redeploy**.

## 6. Connect the three

1. If the Vercel address differs from the one you entered in step 4, open Render → `teevrakarya-api` → **Environment**. Set `WEB_URL` and `CORS_ORIGINS` to the exact address (`https://`, no trailing slash) and save, which redeploys.
2. In Google Cloud, open **Clients →** your client and add the Vercel address to **Authorized JavaScript origins**. It can take a few minutes to take effect.

## 7. Check that it works

1. Open the Vercel address. The first visit after a quiet spell can take up to a minute while Render wakes up.
2. Sign up as a workspace owner (Indian mobile number) and click the link in the verification email (check spam).
3. Create a project and invite a second email address. Open the invite in a private window and accept it.
4. Keep both windows open and move a request on the board. If the other window updates by itself, live updates work.
5. In Render **Logs**, look for `API + worker ready on port … (queue: agenda, email: smtp …)` and no errors.

## Optional extras

- **AI drafts:** create a free key at [console.groq.com](https://console.groq.com). In `render.yaml`, set `AI_PROVIDER` to `groq` and push. Then set `GROQ_API_KEY` in Render. (Gemini works the same way with `gemini` and `GEMINI_API_KEY`.) Change Blueprint values in `render.yaml` rather than in the dashboard, so the next Blueprint sync does not undo them.
- **Screenshots in Cloudinary:** Atlas Free has only 512 MB, so do this before real use. Create a free [Cloudinary](https://cloudinary.com) account and copy the **API environment variable** (`cloudinary://…`). Set `FILE_STORAGE` to `cloudinary` in `render.yaml` and `CLOUDINARY_URL` in Render.
- **GitHub tracking:** create the GitHub App as described in [.env.example](../.env.example) with these URLs:
  - Callback and Setup URL: `https://teevrakarya.vercel.app/app/github/callback`
  - Webhook URL: `https://teevrakarya-api.onrender.com/api/v1/webhooks/github`

  Then set the six `GITHUB_APP_*` and `GITHUB_WEBHOOK_SECRET` values in Render. A push that arrives while the service sleeps can time out on GitHub's side. Each start runs a catch-up job that fetches missed commits, and GitHub's **Recent Deliveries** page can resend one.
- **Fewer cold starts:** a free uptime monitor (for example UptimeRobot) can open `/healthz` every 10 minutes. One service running all month uses about 744 of Render's 750 free hours, so skip this if you run other free Render services.
- **Demo data on Atlas:** in Atlas **Network Access**, click **Add Current IP Address**. Then run this from the repo in PowerShell:

  ```powershell
  $env:MONGODB_URI = "mongodb+srv://USER:PASSWORD@cluster0.abcde.mongodb.net/teevrakarya?retryWrites=true&w=majority"
  npm run seed -w @teevrakarya/worker -- --allow-remote
  Remove-Item Env:MONGODB_URI
  ```

  The demo password is printed in the README, so anyone can sign in to the demo agency. Keep real data out of it.
- **AI assistants (MCP):** in the assistant's configuration, set `TEEVRAKARYA_URL` to `https://teevrakarya.vercel.app`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Render deploy fails with "Invalid API settings" | The log names each wrong or missing variable. |
| No emails arrive | Check Brevo → **Transactional → Logs**, then check that the sender is verified, `SMTP_PASS` is an SMTP key and `EMAIL_FROM` uses the verified address. |
| Sign-in fails or you are signed out on reload | `WEB_URL` and `CORS_ORIGINS` must match the Vercel address exactly. |
| Board does not update live | Check that `VITE_SOCKET_URL` is set and redeployed, and that the Render address in `vercel.json` matches. |
| No Google button | Check that `VITE_GOOGLE_CLIENT_ID` is set and redeployed. "Origin not allowed" means you still need to add the address in Google Cloud. |
| Sign-in fails on a preview address (`teevrakarya-git-….vercel.app`) | This is by design: only the production address is allowed. |
