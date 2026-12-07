# BudgetPilot

Personal **Zero-Database / BYOS (Bring Your Own Storage)** budget analysis web app built with **Angular**, **Tailwind CSS**, **Chart.js**, **PapaParse**, **PWA (`@angular/pwa`)**, and **Vercel Serverless Functions** for secure OAuth 2.0 authentication.

All of your financial data stays exclusively in your **personal Google Drive**: no external database, and no server stores your transactions.

---

## Architecture & Google Drive Structure

The app uses the restricted `https://www.googleapis.com/auth/drive.file` scope: it can only access folders and files that it creates itself.

Structure automatically created in your Drive:

```text
Budget_App_Projects/
 └── <Project_Name>/            (e.g., Budget_2026)
      ├── rules.json            (Categories + IBAN rules + keyword/regex rules)
      ├── transactions.json     (Consolidated and SHA-256 deduplicated transactions)
      └── raw_exports/          (Timestamped archive of your raw Fortis CSV files)
```

> Legacy French Drive names (`Budget_App_Projets/`, `regles.json`, `exports_bruts/`) are automatically detected as a fallback and migrated in-place to English names on open/save.

### Key Features
- **Persistent OAuth 2.0 Authentication (Authorization Code Flow)**: server-side code exchange via `/api/auth/login`, `refresh_token` stored in an `HttpOnly; Secure; SameSite=Lax; Path=/api/auth` cookie, transparent refresh on `401` errors via `authInterceptor` with a shared queue.
- **BNP Paribas Fortis Belgium CSV Import**: automatic UTF-8 / ISO-8859-1 (Windows-1252) detection, `;` delimiter, European amounts (`-12,50`, `1.250,00`), `DD/MM/YYYY` dates, incremental SHA-256 deduplication (based on sequence number or fingerprint + daily counter `#1/#2`), automatic archiving of raw CSV files.
- **Categorization Engine & 80/20 Pareto Workflow**: priority `manualOverride > ibanRules > keywordRules > Uncategorized`, grouping uncategorized transactions by descending absolute volume to categorize 80% of spending in just a few clicks.
- **Interactive Dashboard**: filters by month / quarter / year / custom range, exclusion of internal transfers, 5 KPIs, clickable category Donut chart, monthly stacked bar chart + income line, Top 10 merchants.
- **Drive Conflict Protection**: optimistic `modifiedTime` check before every `PATCH` with a resolution modal (reload or force overwrite).
- **Mobile-First PWA**: installable on Android / iOS with a dedicated bottom navigation bar.

---

## 1. Google Cloud Console Setup

1. Go to [Google Cloud Console](https://console.cloud.google.com/) and create a new project (e.g., `BudgetPilot`).
2. **Enable the Google Drive API**:
   - Menu **APIs & Services → Library**
   - Search for **Google Drive API** and click **Enable**.
3. **Configure the OAuth Consent Screen**:
   - Menu **Google Auth Platform** (or **APIs & Services → OAuth consent screen**)
   - Choose **External** (for a personal Gmail account).
   - Fill in the app name (`BudgetPilot`) and your email address.
   - Under **Scopes**, add:
     `https://www.googleapis.com/auth/drive.file`
   - Under **Test users**, add your own Google email address (while the app remains in *Testing* mode, only authorized test users can sign in; note: in Testing mode, Google expires `refresh_token` after 7 days — switch to *In production* for a persistent `refresh_token` without weekly re-authentication).
4. **Create the OAuth 2.0 Client ID**:
   - Menu **Credentials → Create Credentials → OAuth client ID**
   - Application type: **Web application**
   - **Authorized JavaScript origins**:
     - `http://localhost:3000` (for local development with `vercel dev`)
     - `https://your-project.vercel.app` (your Vercel production domain)
   - **Authorized redirect URIs**:
     - `postmessage` (or leave empty if rejected by the console; Google Identity Services popup flow `initCodeClient` uses `postmessage` implicitly with the authorized JavaScript origin).
   - Copy the **Client ID** (`GOOGLE_CLIENT_ID`) and **Client Secret** (`GOOGLE_CLIENT_SECRET`).

---

## 2. Running Locally with `vercel dev`

> **Important:** Do not use `ng serve` alone to test Google sign-in, as the `/api/auth/*` Serverless endpoints are executed by Vercel. Use `vercel dev` to run Angular and the `/api` functions together on `http://localhost:3000`.

1. Install dependencies:
   ```bash
   npm install
   ```
2. Install the Vercel CLI if needed:
   ```bash
   npm install -g vercel
   ```
3. Create a `.env.local` file at the project root by copying `.env.example`:
   ```bash
   cp .env.example .env.local
   ```
   Then fill in your Google Cloud credentials:
   ```env
   GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-your-client-secret
   GOOGLE_REDIRECT_URI=postmessage
   ```
4. Start the full environment (Angular + `/api/auth/*`):
   ```bash
   vercel dev
   ```
5. Open **http://localhost:3000** in Chrome, Edge, or Firefox (these browsers treat `localhost` as a secure context allowing `Secure` + `HttpOnly` cookies).

---

## 3. Deploying to Vercel

1. Push this repository to GitHub, GitLab, or Bitbucket.
2. Import the repository from your [Vercel dashboard](https://vercel.com/new).
3. Vercel will automatically detect `vercel.json`:
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist/budget-pilot/browser`
   - **Serverless Functions**: `/api` folder
4. In **Project Settings → Environment Variables**, add the following 3 variables (for *Production* and *Preview*):
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REDIRECT_URI` = `postmessage`
5. Deploy, then add the final URL (`https://your-app.vercel.app`) to the **Authorized JavaScript origins** of your OAuth Client ID in Google Cloud Console.

---

## 4. Installing the PWA on Mobile

- **Android (Chrome)**: open your Vercel URL → `⋮` menu → **Install app** (or **Add to Home screen**).
- **iOS (Safari)**: open your Vercel URL → **Share** button → **Add to Home Screen**.

---

## Useful Scripts

- `npm run build`: Angular production build + PWA Service Worker (`ngsw`).
- `npm test`: runs unit tests (Vitest) for the BNP Paribas Fortis CSV parser and the Pareto categorization engine.
- `vercel dev`: full local dev server (Angular frontend + Vercel Serverless Functions `/api`).
