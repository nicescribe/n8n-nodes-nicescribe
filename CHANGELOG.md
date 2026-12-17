# Changelog

## 1.0.0

- Initial public release of `@nicescribe/n8n-nodes-nicescribe`.
- Added **NiceScribe OAuth2 API** credential using OAuth 2.1 with PKCE (secretless public client) for n8n Cloud and local n8n.
- Added **NiceScribe** action node supporting Transcript (`Get Many`, `Get Metadata`, `Get Content`, `Search`, `Transcribe File`, `Transcribe URL` for public audio/video links), Folder (`Get Many`), and AI Summary (`Get Saved Outputs`).
- Added **NiceScribe Trigger** polling node (`Transcript Ready`) with folder filtering, optional transcript and AI summary attachments, and deduplication.
