HEAD
# Deebot AI (Cloud-Native)

Deebot AI is a fully cloud-based web application for **desktop** and **Android mobile** with two focused dashboards:

1. **AI Chat** — Fast streaming Gemini assistant with image/PDF/file analysis, live web search grounding, Markdown & code blocks, text-to-speech, and **Cloud Firestore thread sync** across devices.
2. **Support Bots** — Build custom AI customer support chatbots with FAQs, live desktop/Android preview frames, a **Cloud Inbox** of live embedded website conversations, and a one-line Shadow-DOM embed widget that dynamically pulls updates from Cloud Firestore.

## Cloud Architecture

- **Frontend:** React 19, Vite 8, Tailwind CSS 4, Firebase Auth (Google Sign-In), Cloud Firestore client SDK.
- **Backend:** Express server bundled with `esbuild` (`dist-server/server.js`), `@google/genai` (streaming SSE + structured JSON support responses), and zero-dependency Cloud Firestore REST + Google OAuth2/ADC adapter (`server/cloudDb.ts`).
- **Security:**
  - `POST /api/widget/publish` and `DELETE /api/widget/:botId` cryptographically verify Firebase ID tokens and enforce bot ownership (`ownerId`).
  - `/published_widgets/{botId}` is server-only (`allow read, write: if false` in `firestore.rules`), keeping `systemPrompt` and `escalationEmail` private while serving safe public widget config via `GET /api/widget/config/:botId`.
  - `/users/{userId}/threads/{threadId}` isolates AI Chat history strictly per owner.
- **Storage Modes:**
  - **Production cloud (`firestore`):** Uses Google Cloud Run ADC metadata tokens automatically, or `FIREBASE_SERVICE_ACCOUNT_JSON` / `GOOGLE_APPLICATION_CREDENTIALS` on any other cloud host.
  - **Local dev fallback (`local-fallback`):** Falls back to `server/localDb.ts` only when `NODE_ENV !== 'production'` and no cloud credentials are present.

Check live status anytime at `GET /api/health`.

## Local Development

```bash
cp .env.example .env
# Add your GEMINI_API_KEY in .env
npm install
npm run dev
```

## Production Build

```bash
npm run build
NODE_ENV=production npm start
```

## Deploy to Google Cloud Run (Recommended)

1. Store your Gemini API key in Secret Manager:
   ```bash
   printf '%s' 'YOUR_GEMINI_API_KEY' | gcloud secrets create GEMINI_API_KEY --data-file=-
   ```
2. Grant your Cloud Run runtime service account Firestore access (`roles/datastore.user`).
3. Deploy with Cloud Build:
   ```bash
   gcloud builds submit --config cloudbuild.yaml
   ```
4. Deploy updated Firestore security rules:
   ```bash
   npm run deploy:rules
   ```

## Embed a Bot on Any Website

1. Sign in with Google, open **Support Bots**, configure your bot and FAQs, and click **Save**.
2. Copy the one-line `<script>` snippet and paste it before `</body>` on any website.
3. Future updates to colors, greeting, theme, corner position, quick replies, or FAQs sync automatically from the cloud without re-pasting the script.

# deebot-ai
chatbot
 959d6999da1a44b0b5981a10b1c749900006cebe
