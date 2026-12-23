# RelayDesk Security Specification (Phase 0)

## Data Invariants

1. **Identity Isolation**: Every `/users/{userId}` document contains PII (`email`) and may only be read, created, or updated by the authenticated user matching `userId` (with `email_verified == true`).
2. **Chatbot Ownership**: Every `/chatbots/{botId}` document must declare `ownerId == request.auth.uid` on creation. `ownerId` and `createdAt` are immutable.
3. **Master Gate Subcollections**: Every `/chatbots/{botId}/knowledge/{entryId}`, `/conversations/{convId}`, and `/messages/{msgId}` document requires parent chatbot ownership verified via `get()` on `/chatbots/{botId}` matching `request.auth.uid`.
4. **Validation Blueprints & Temporal Integrity**: All writes validate required and allowed keys (`hasAll`/`hasOnly` on create, `affectedKeys().hasOnly(...)` on update), enforce explicit `.size()` limits on every string and array, guard ID format via `isValidId()`, and enforce `createdAt == request.time` / `updatedAt == request.time`.
5. **Query Security**: Every `allow list` rule evaluates `resource.data.ownerId == request.auth.uid` directly rather than trusting client-side `where` clauses.
6. **Cloud Chat Threads**: Every `/users/{userId}/threads/{threadId}` document is strictly isolated to `userId == request.auth.uid` and `ownerId == request.auth.uid`, with bounded message history (`<= 40` entries).
7. **Server-Managed Published Widgets**: `/published_widgets/{botId}` denies all direct client reads and writes (`allow read, write: if false`). Only the authenticated backend server (via Google Cloud ADC or `FIREBASE_SERVICE_ACCOUNT_JSON`) manages snapshots, and `POST /api/widget/publish` / `DELETE /api/widget/:botId` cryptographically verify Firebase ID tokens and enforce `ownerId` ownership.

## Dirty Dozen Attack Payloads (Expected: `PERMISSION_DENIED`)

1. Unauthenticated write to `/chatbots/bot1`.
2. Spoofed `ownerId` on create (`ownerId: "victim-uid"` when caller is `attacker-uid`).
3. Shadow field injection on create (`isAdmin: true` or `extraFlag: 1`).
4. Oversized document ID (`130+` chars or special characters like `../x`).
5. Oversized string field (`systemPrompt` > 1500 chars or `content` > 2400 chars).
6. Unverified email write (`request.auth.token.email_verified == false`).
7. Cross-user `list` query omitting `where('ownerId', '==', uid)`.
8. Changing immutable `ownerId` or `createdAt` during `update`.
9. Client-forged timestamp (`createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`).
10. Unbounded array attack (`quickReplies` with 20 items or integer first element).
11. Orphaned knowledge entry created under another user's `botId`.
12. Invalid hex color injection (`primaryColor: "red;background:url(...)"`).
