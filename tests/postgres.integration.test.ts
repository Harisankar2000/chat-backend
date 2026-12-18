import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { runMigrations } from '../src/db/migrate';
import { createPgPool } from '../src/db/pool';
import { PostgresChatRepository } from '../src/repositories/postgres/chatRepository';
import { PostgresUserRepository } from '../src/repositories/postgres/userRepository';
import { InMemoryMessageStore } from './helpers/inMemoryStores';

const testDbUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!testDbUrl)('PostgreSQL Integration Tests', () => {
  const pool = createPgPool(testDbUrl);
  const userRepo = new PostgresUserRepository(pool);
  const chatRepo = new PostgresChatRepository(pool);

  beforeAll(async () => {
    await runMigrations(pool);
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE TABLE chat_members, chats, users CASCADE');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('prevents duplicate 1:1 chats under concurrent requests and reversed user order', async () => {
    const results = await Promise.all([
      chatRepo.createOrGetDirectChat('alice', 'bob', true),
      chatRepo.createOrGetDirectChat('bob', 'alice', true),
      chatRepo.createOrGetDirectChat('alice', 'bob', true)
    ]);

    const chatIds = new Set(results.map((r) => r.chat.id));
    expect(chatIds.size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
  });

  it('runs end-to-end HTTP requests backed by PostgreSQL', async () => {
    const messageStore = new InMemoryMessageStore();
    const app = createApp({
      userRepo,
      chatRepo,
      messageStore,
      autoProvisionUsers: true,
      checkHealth: async () => {
        await pool.query('SELECT 1');
      }
    });

    const health = await request(app).get('/health');
    expect(health.status).toBe(200);

    const u1 = await request(app)
      .post('/users')
      .send({ id: 'u1', username: 'alice', displayName: 'Alice' });
    expect(u1.status).toBe(201);

    const chatRes = await request(app)
      .post('/chat/create')
      .send({ userAId: 'u1', userBId: 'u2' });
    expect(chatRes.status).toBe(201);
    const chatId = chatRes.body.chatId as string;

    const msgRes = await request(app)
      .post(`/chat/${chatId}/message/send`)
      .send({ senderId: 'u1', text: 'Hello from Postgres!' });
    expect(msgRes.status).toBe(201);

    const userChatsRes = await request(app).get('/user/u1/chats');
    expect(userChatsRes.status).toBe(200);
    expect(userChatsRes.body.chats).toHaveLength(1);
    expect(userChatsRes.body.chats[0].memberIds).toEqual(['u1', 'u2']);

    const groupRes = await request(app)
      .post('/chat/group')
      .send({ name: 'Team', creatorId: 'u1', memberIds: ['u2', 'u3'] });
    expect(groupRes.status).toBe(201);
    expect(groupRes.body.memberIds).toEqual(['u1', 'u2', 'u3']);
  });
});
