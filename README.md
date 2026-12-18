# Chat Backend

Chat backend built with Node.js, TypeScript, PostgreSQL, and Firebase Firestore.

- **PostgreSQL** holds `users`, `chats`, and `chat_members` (with a unique `direct_key` constraint so 1:1 chats are never duplicated).
- **Firestore** holds messages (`chats/{chatId}/messages/{messageId}`), read receipts (`readBy` map on each message), and per-user last-seen pointers (`chats/{chatId}/lastSeen/{userId}`).

## Stack

- Node.js 20+ & TypeScript (strict mode)
- Express + Zod validation
- PostgreSQL (`pg`) with SQL migrations
- Firebase Admin SDK (`firebase-admin/firestore`)
- Vitest & Supertest

## Local Setup

1. Install packages and copy the example env file:

```bash
npm install
cp .env.example .env
```

2. Start PostgreSQL and run migrations + seed data:

```bash
docker compose up -d --wait
npm run db:migrate
npm run db:seed
```

3. Start the Firestore emulator (for local testing without a live Firebase project):

```bash
npx firebase-tools emulators:start --only firestore
```

4. Start the server:

```bash
npm run dev
```

To use a real Firebase project instead of the emulator, unset `FIRESTORE_EMULATOR_HOST` in `.env` and set `FIREBASE_SERVICE_ACCOUNT_PATH` (or `FIREBASE_SERVICE_ACCOUNT_JSON`).

## Environment Variables

- `PORT` - HTTP port (default `3000`)
- `DATABASE_URL` - Postgres connection string (default `postgres://postgres:postgres@localhost:5432/chat_backend`)
- `FIREBASE_PROJECT_ID` - Firebase project ID (default `chat-backend-local`)
- `FIRESTORE_EMULATOR_HOST` - Emulator host/port for local dev (e.g. `localhost:8080`)
- `FIREBASE_SERVICE_ACCOUNT_PATH` - Path to Firebase service account JSON
- `FIREBASE_SERVICE_ACCOUNT_JSON` - Inline service account JSON
- `AUTO_PROVISION_USERS` - Auto-create user rows in Postgres if `POST /chat/create` is called with new IDs (`true` by default)

## API Endpoints

### Create or Get 1:1 Chat
`POST /chat/create`

```json
{
  "userAId": "user-harisankar",
  "userBId": "user-harish"
}
```

Returns `201` on creation or `200` if the 1:1 chat already exists (order-independent):

```json
{
  "chatId": "5d29c4c2-...",
  "created": true,
  "isGroup": false,
  "memberIds": ["user-harisankar", "user-harish"],
  "createdAt": "2026-12-18T06:50:00.000Z"
}
```

### Send Message
`POST /chat/:chatId/message/send`

```json
{
  "senderId": "user-harisankar",
  "text": "Hey Harish, welcome!"
}
```

Checks chat membership in PostgreSQL and stores the message in Firestore with a server timestamp.

### Get Messages
`GET /chat/:chatId/messages?limit=50&order=asc`

Optional query params: `limit` (1-100, default `50`), `order` (`asc` or `desc`, default `asc`), and `beforeMessageId` for cursor pagination.

### Mark Message Read
`POST /chat/:chatId/message/:messageId/read`

```json
{
  "userId": "user-harish"
}
```

Updates the `readBy` receipt map on the Firestore message document.

### Update Last Seen Message
`POST /chat/:chatId/lastseen`

```json
{
  "userId": "user-harish",
  "messageId": "m9k2..."
}
```

Also exposed: `GET /chat/:chatId/lastseen` to inspect last-seen records for the chat.

### List User Chats
`GET /user/:userId/chats` (e.g. `/user/user-harisankar/chats`)

Returns all chats the user belongs to along with `memberIds` from PostgreSQL.

### Group Chats & Message Edit/Delete

- `POST /chat/group` - Create group chat (`{ name, creatorId, memberIds }`)
- `GET /chat/:chatId` - Get chat details and members
- `PATCH /chat/:chatId` - Rename group (`{ requesterId, name }`)
- `POST /chat/:chatId/members` - Add members (`{ requesterId, memberIds }`)
- `DELETE /chat/:chatId/members/:userId` - Remove member or leave group (`{ requesterId? }`)
- `PATCH /chat/:chatId/message/:messageId` - Edit message text (`{ senderId, text }`)
- `DELETE /chat/:chatId/message/:messageId` - Soft-delete message (`{ senderId }`)

### Users & Health

- `GET /health`
- `POST /users`, `GET /users`, `GET /users/:userId`

## Tests

```bash
# Run API and unit tests
npm test

# Run with real PostgreSQL integration tests
TEST_DATABASE_URL="postgres://postgres:postgres@localhost:5432/chat_backend" npm test

# Typecheck & build
npm run typecheck
npm run build
```

Author: Harisankar Sahoo
