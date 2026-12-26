# Deploy (Neon + Render + Vercel)

Make two new secrets for production (run twice): `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`

1. **Neon:** create a separate database for production. Copy the direct (not pooled) connection string.
2. **Render:** New > Blueprint > this repo (reads `render.yaml`). Set `DATABASE_URL`, `JWT_SECRET`, and `WEB_ORIGIN` (the Vercel URL, no trailing slash; use a placeholder first and fix it after step 3). Migrations run on start.
3. **Vercel:** import the repo, Root Directory `apps/web`. Environment variables:
   - `NEXTAUTH_URL` = the Vercel URL
   - `NEXTAUTH_SECRET` = the second secret
   - `JWT_SECRET` = the same value as on Render
   - `AUTH_SERVER_URL` and `NEXT_PUBLIC_SERVER_URL` = the Render URL

   Redeploy after changing any of them.
4. Check: `<render-url>/health` shows `{"ok":true}`, and the Vercel URL shows the landing page.
5. Seed demo accounts (PowerShell):
   ```powershell
   $env:DEMO_PASSWORD="choose-one"; $env:SERVER_URL="<render-url>"; $env:WEB_URL="<vercel-url>"
   npm run seed:demo -w apps/server
   ```

Notes: Render's free plan sleeps when idle, so the first request can take up to a minute; open the site before a demo. Sign-ins all reach the server from the web host, so they share the login rate limit (20 at once, then 1 every 2 s). Demo accounts are public once you publish their password: anyone can edit their tables.
