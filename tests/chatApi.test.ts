import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import {
  InMemoryChatRepository,
  InMemoryMessageStore,
  InMemoryUserRepository
} from './helpers/inMemoryStores';

describe('Chat Backend REST API', () => {
  let userRepo: InMemoryUserRepository;
  let chatRepo: InMemoryChatRepository;
  let messageStore: InMemoryMessageStore;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    userRepo = new InMemoryUserRepository();
    chatRepo = new InMemoryChatRepository(userRepo);
    messageStore = new InMemoryMessageStore();
    app = createApp({
      userRepo,
      chatRepo,
      messageStore,
      autoProvisionUsers: true
    });
  });

  it('returns health ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  describe('POST /chat/create (Create or Get 1:1 Chat)', () => {
    it('creates a 1:1 chat and returns the same chatId regardless of user order', async () => {
      const first = await request(app)
        .post('/chat/create')
        .send({ userAId: 'alice', userBId: 'bob' });

      expect(first.status).toBe(201);
      expect(first.body.chatId).toEqual(expect.any(String));
      expect(first.body.created).toBe(true);
      expect(first.body.memberIds).toEqual(['alice', 'bob']);

      const second = await request(app)
        .post('/chat/create')
        .send({ userAId: 'bob', userBId: 'alice' });

      expect(second.status).toBe(200);
      expect(second.body.chatId).toBe(first.body.chatId);
      expect(second.body.created).toBe(false);
    });

    it('rejects creating a 1:1 chat with the same user', async () => {
      const res = await request(app)
        .post('/chat/create')
        .send({ userAId: 'alice', userBId: 'alice' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
    });
  });

  describe('Messages, Ordering, Read Receipts & Last Seen', () => {
    it('sends messages, returns them ordered by timestamp with limit, tracks read receipts & last seen', async () => {
      const chatRes = await request(app)
        .post('/chat/create')
        .send({ userAId: 'alice', userBId: 'bob' });
      const chatId = chatRes.body.chatId as string;

      const m1 = await request(app)
        .post(`/chat/${chatId}/message/send`)
        .send({ senderId: 'alice', text: 'Hey Bob!' });
      const m2 = await request(app)
        .post(`/chat/${chatId}/message/send`)
        .send({ senderId: 'bob', text: 'Hi Alice!' });
      const m3 = await request(app)
        .post(`/chat/${chatId}/message/send`)
        .send({ senderId: 'alice', text: 'How is the backend coming along?' });

      expect(m1.status).toBe(201);
      expect(m2.status).toBe(201);
      expect(m3.status).toBe(201);

      // Fetch latest 2 messages in ascending chronological order
      const listRes = await request(app).get(
        `/chat/${chatId}/messages?limit=2`
      );
      expect(listRes.status).toBe(200);
      expect(listRes.body.count).toBe(2);
      expect(listRes.body.messages.map((m: { text: string }) => m.text)).toEqual([
        'Hi Alice!',
        'How is the backend coming along?'
      ]);

      // Fetch older page using beforeMessageId cursor
      const olderRes = await request(app).get(
        `/chat/${chatId}/messages?limit=10&beforeMessageId=${m2.body.messageId}`
      );
      expect(olderRes.status).toBe(200);
      expect(olderRes.body.messages.map((m: { text: string }) => m.text)).toEqual([
        'Hey Bob!'
      ]);

      // Mark message read
      const readRes = await request(app)
        .post(`/chat/${chatId}/message/${m3.body.messageId}/read`)
        .send({ userId: 'bob' });
      expect(readRes.status).toBe(200);
      expect(readRes.body).toMatchObject({
        chatId,
        messageId: m3.body.messageId,
        userId: 'bob'
      });

      // Verify read receipt appears on message fetch
      const afterRead = await request(app).get(`/chat/${chatId}/messages`);
      const targetMsg = afterRead.body.messages.find(
        (m: { id: string }) => m.id === m3.body.messageId
      );
      expect(targetMsg.readBy).toHaveProperty('alice');
      expect(targetMsg.readBy).toHaveProperty('bob');

      // Update last seen
      const seenRes = await request(app)
        .post(`/chat/${chatId}/lastseen`)
        .send({ userId: 'bob', messageId: m3.body.messageId });
      expect(seenRes.status).toBe(200);
      expect(seenRes.body).toMatchObject({
        chatId,
        userId: 'bob',
        messageId: m3.body.messageId
      });

      const getSeenRes = await request(app).get(`/chat/${chatId}/lastseen`);
      expect(getSeenRes.status).toBe(200);
      expect(getSeenRes.body.lastSeen).toHaveLength(1);
    });

    it('blocks non-members from sending, marking read, or updating last seen', async () => {
      const chatRes = await request(app)
        .post('/chat/create')
        .send({ userAId: 'alice', userBId: 'bob' });
      const chatId = chatRes.body.chatId as string;

      const msgRes = await request(app)
        .post(`/chat/${chatId}/message/send`)
        .send({ senderId: 'alice', text: 'Private' });

      const intruderSend = await request(app)
        .post(`/chat/${chatId}/message/send`)
        .send({ senderId: 'eve', text: 'Sneaky' });
      expect(intruderSend.status).toBe(403);

      const intruderRead = await request(app)
        .post(`/chat/${chatId}/message/${msgRes.body.messageId}/read`)
        .send({ userId: 'eve' });
      expect(intruderRead.status).toBe(403);

      const intruderSeen = await request(app)
        .post(`/chat/${chatId}/lastseen`)
        .send({ userId: 'eve', messageId: msgRes.body.messageId });
      expect(intruderSeen.status).toBe(403);
    });
  });

  describe('GET /user/:userId/chats', () => {
    it('lists chats with memberIds for a user and returns 404 for unknown users', async () => {
      await request(app)
        .post('/chat/create')
        .send({ userAId: 'alice', userBId: 'bob' });
      await request(app)
        .post('/chat/create')
        .send({ userAId: 'alice', userBId: 'charlie' });

      const res = await request(app).get('/user/alice/chats');
      expect(res.status).toBe(200);
      expect(res.body.userId).toBe('alice');
      expect(res.body.chats).toHaveLength(2);
      expect(res.body.chats[0].memberIds).toEqual(
        expect.arrayContaining(['alice'])
      );

      const missing = await request(app).get('/user/nobody/chats');
      expect(missing.status).toBe(404);
    });
  });

  describe('Bonus: Group Chats & Message Edit/Delete', () => {
    it('creates and manages group chats (add/remove/rename)', async () => {
      const groupRes = await request(app)
        .post('/chat/group')
        .send({
          name: 'Engineering',
          creatorId: 'alice',
          memberIds: ['bob', 'charlie']
        });

      expect(groupRes.status).toBe(201);
      expect(groupRes.body.isGroup).toBe(true);
      expect(groupRes.body.memberIds).toEqual(['alice', 'bob', 'charlie']);
      const chatId = groupRes.body.chatId as string;

      // Non-admin cannot add members
      const forbiddenAdd = await request(app)
        .post(`/chat/${chatId}/members`)
        .send({ requesterId: 'bob', memberIds: ['dave'] });
      expect(forbiddenAdd.status).toBe(403);

      // Owner can add members
      const addRes = await request(app)
        .post(`/chat/${chatId}/members`)
        .send({ requesterId: 'alice', memberIds: ['dave'] });
      expect(addRes.status).toBe(200);
      expect(addRes.body.memberIds).toEqual(['alice', 'bob', 'charlie', 'dave']);

      // Rename group
      const renameRes = await request(app)
        .patch(`/chat/${chatId}`)
        .send({ requesterId: 'alice', name: 'Backend Team' });
      expect(renameRes.status).toBe(200);
      expect(renameRes.body.name).toBe('Backend Team');

      // Member leaves voluntarily
      const leaveRes = await request(app)
        .delete(`/chat/${chatId}/members/dave`)
        .send({ requesterId: 'dave' });
      expect(leaveRes.status).toBe(200);
      expect(leaveRes.body.memberIds).toEqual(['alice', 'bob', 'charlie']);
    });

    it('edits and soft-deletes messages only by the original sender', async () => {
      const chatRes = await request(app)
        .post('/chat/create')
        .send({ userAId: 'alice', userBId: 'bob' });
      const chatId = chatRes.body.chatId as string;

      const msgRes = await request(app)
        .post(`/chat/${chatId}/message/send`)
        .send({ senderId: 'alice', text: 'Typo here' });
      const messageId = msgRes.body.messageId as string;

      const bobEdit = await request(app)
        .patch(`/chat/${chatId}/message/${messageId}`)
        .send({ senderId: 'bob', text: 'Hacked' });
      expect(bobEdit.status).toBe(403);

      const aliceEdit = await request(app)
        .patch(`/chat/${chatId}/message/${messageId}`)
        .send({ senderId: 'alice', text: 'Fixed text' });
      expect(aliceEdit.status).toBe(200);
      expect(aliceEdit.body.text).toBe('Fixed text');
      expect(aliceEdit.body.isEdited).toBe(true);

      const aliceDelete = await request(app)
        .delete(`/chat/${chatId}/message/${messageId}`)
        .send({ senderId: 'alice' });
      expect(aliceDelete.status).toBe(200);
      expect(aliceDelete.body.isDeleted).toBe(true);
      expect(aliceDelete.body.text).toBe('');

      // Editing a deleted message is rejected
      const editDeleted = await request(app)
        .patch(`/chat/${chatId}/message/${messageId}`)
        .send({ senderId: 'alice', text: 'Resurrect' });
      expect(editDeleted.status).toBe(400);
    });
  });
});
