# @nicescribe/n8n-nodes-nicescribe

This is the official n8n community node for [NiceScribe](https://nicescribe.com) — AI audio and video transcription with speaker labels, timestamps, multi-format exports, and AI summaries.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow automation platform.

- **Website:** [https://nicescribe.com](https://nicescribe.com)
- **Documentation:** [https://nicescribe.com/docs/n8n](https://nicescribe.com/docs/n8n)
- **Source code:** [https://github.com/nicescribe/n8n-nodes-nicescribe](https://github.com/nicescribe/n8n-nodes-nicescribe)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation, or install `@nicescribe/n8n-nodes-nicescribe` directly from n8n **Settings → Community Nodes**.

## Credentials

Both **NiceScribe** and **NiceScribe Trigger** authenticate with **OAuth 2.1 (PKCE)** using the built-in **NiceScribe OAuth2 API** credential — no client secrets or manual API keys are needed:

1. Add a **NiceScribe** or **NiceScribe Trigger** node to your workflow and create a new **NiceScribe OAuth2 API** credential.
2. Click **Connect my account**.
3. Sign in to [NiceScribe](https://nicescribe.com) and approve the requested scopes (`transcripts:read` and `transcripts:create`) on the consent screen.
4. Access tokens expire every 15 minutes and are refreshed automatically by n8n.

### Supported deployments

- **n8n Cloud** (`https://oauth.n8n.cloud/oauth2/callback`) — supported (read & create)
- **Local n8n** (`http://localhost:<port>/rest/oauth2-credential/callback` and `http://127.0.0.1:<port>/rest/oauth2-credential/callback`, including `n8n-node dev` and local Docker) — supported (read & create)
- **Custom-domain self-hosted n8n** — **not supported in v1** because OAuth callback URLs are strictly allowlisted for security. See the [NiceScribe n8n documentation](https://nicescribe.com/docs/n8n#supported-deployments) for details.

### Revoking access

To disconnect n8n at any time, open **Account Settings → Connected apps** in [NiceScribe](https://nicescribe.com/app/account) and click **Disconnect** next to **NiceScribe for n8n**. Access and refresh tokens are revoked immediately.

## Operations

### NiceScribe Trigger

- **Transcript Ready** (polling trigger): Fires whenever a new NiceScribe file reaches `ready` status.
  - Optional folder filter (All Folders, Uncategorized Only, or any NiceScribe folder).
  - Optional transcript attachment in Markdown, Plain Text, SRT, VTT, or structured JSON.
  - Optional saved AI summary attachment.
  - Automatic deduplication across polls using workflow static data (retaining up to 200 recent file IDs).

### NiceScribe (Action Node)

- **Transcript**
  - **Get Many**: List files with optional status, folder, sort field, sort direction, and pagination limits.
  - **Get Metadata**: Retrieve metadata, status, progress, duration, language, and speaker count for a file.
  - **Get Content**: Export a completed transcript as JSON, Markdown, Plain Text, SRT, VTT, CSV, DOCX, or PDF, with optional binary output and subtitle cue options.
  - **Search**: Full-text and filename search across completed transcripts with timestamped snippets and cursor pagination.
  - **Transcribe File**: Upload a binary audio file (up to 100 MB) or video file (up to 500 MB) via multipart presigned upload and queue a transcription. Available on all plans (including Free monthly hours).
  - **Transcribe URL**: Submit a public **YouTube** URL (`youtube.com` or `youtu.be`) for transcription with optional folder, language, speaker labels, English translation, and audio restoration. Available on all plans (including Free monthly hours).
- **Folder**
  - **Get Many**: List folders and file counts.
- **AI Summary**
  - **Get Saved Outputs**: Retrieve saved AI summaries, detailed summaries, and Q&A outputs for a file.

## Quotas, concurrency, and rate limits

- **Concurrency:** Up to **1 active transcription or upload at a time** per account on the n8n channel. In batch workflows, wait for the previous transcription to finish before submitting the next item.
- **Upload & link caps:** Audio up to 100 MB, video up to 500 MB; **Transcribe URL** accepts public YouTube links only.
- **Rate limits:** 60 read requests per minute and 10 create requests per minute per account.

## Compatibility

- Requires n8n `>= 1.113.0` (PKCE public OAuth2 clients without a client secret).
- Zero third-party runtime dependencies.

## Development

```bash
npm ci
npm run lint
npm test
npm run build
npx @n8n/scan-community-package .
```

## License

[MIT](LICENSE)
