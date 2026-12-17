import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { type SqlQueryable, withTransaction } from '../../db/pool';
import type { ChatRole, ChatWithMembers } from '../../types/domain';
import { BadRequestError, NotFoundError } from '../../utils/errors';
import type { CreateGroupChatInput, IChatRepository } from '../interfaces';
import { ensureUsersExistWithClient } from './userRepository';

interface ChatRow {
  id: string;
  is_group: boolean;
  name: string | null;
  direct_key: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  member_ids: string[] | null;
}

function mapChatRow(row: ChatRow): ChatWithMembers {
  return {
    id: row.id,
    isGroup: row.is_group,
    name: row.name,
    directKey: row.direct_key,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    memberIds: row.member_ids ?? []
  };
}

export function buildDirectChatKey(userAId: string, userBId: string): string {
  const sorted = [userAId, userBId].sort((a, b) => a.localeCompare(b));
  return JSON.stringify(sorted);
}

const CHAT_WITH_MEMBERS_SELECT = `
  SELECT
    c.id,
    c.is_group,
    c.name,
    c.direct_key,
    c.created_by,
    c.created_at,
    c.updated_at,
    COALESCE(
      ARRAY_AGG(cm.user_id ORDER BY cm.joined_at ASC, cm.user_id ASC)
      FILTER (WHERE cm.user_id IS NOT NULL),
      '{}'::TEXT[]
    ) AS member_ids
  FROM chats c
  LEFT JOIN chat_members cm ON cm.chat_id = c.id
`;

async function verifyUsersOrProvision(
  db: SqlQueryable,
  userIds: string[],
  autoProvisionUsers: boolean
): Promise<void> {
  const uniqueIds = [...new Set(userIds)];
  if (autoProvisionUsers) {
    await ensureUsersExistWithClient(db, uniqueIds);
    return;
  }

  const found = await db.query<{ id: string }>(
    'SELECT id FROM users WHERE id = ANY($1::TEXT[])',
    [uniqueIds]
  );
  const foundSet = new Set(found.rows.map((r) => r.id));
  const missing = uniqueIds.filter((id) => !foundSet.has(id));
  if (missing.length > 0) {
    throw new NotFoundError(`Users not found: ${missing.join(', ')}`);
  }
}

export class PostgresChatRepository implements IChatRepository {
  constructor(private readonly pool: Pool) {}

  async createOrGetDirectChat(
    userAId: string,
    userBId: string,
    autoProvisionUsers: boolean
  ): Promise<{ chat: ChatWithMembers; created: boolean }> {
    if (userAId === userBId) {
      throw new BadRequestError('Cannot create a 1:1 chat with the same user');
    }

    const directKey = buildDirectChatKey(userAId, userBId);

    return withTransaction(this.pool, async (client) => {
      await verifyUsersOrProvision(client, [userAId, userBId], autoProvisionUsers);

      const newChatId = crypto.randomUUID();
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO chats (id, is_group, name, direct_key, created_by)
         VALUES ($1, FALSE, NULL, $2, $3)
         ON CONFLICT (direct_key) DO NOTHING
         RETURNING id`,
        [newChatId, directKey, userAId]
      );

      let chatId: string;
      let created = false;

      if (inserted.rows[0]) {
        chatId = inserted.rows[0].id;
        created = true;
        await client.query(
          `INSERT INTO chat_members (chat_id, user_id, role)
           VALUES ($1, $2, 'member'), ($1, $3, 'member')
           ON CONFLICT (chat_id, user_id) DO NOTHING`,
          [chatId, userAId, userBId]
        );
      } else {
        const existing = await client.query<{ id: string }>(
          'SELECT id FROM chats WHERE direct_key = $1',
          [directKey]
        );
        if (!existing.rows[0]) {
          throw new Error('Failed to load existing direct chat after conflict');
        }
        chatId = existing.rows[0].id;
      }

      const fullChat = await this.findChatByIdWithClient(client, chatId);
      if (!fullChat) {
        throw new Error('Created chat could not be loaded');
      }
      return { chat: fullChat, created };
    });
  }

  async createGroupChat(
    input: CreateGroupChatInput,
    autoProvisionUsers: boolean
  ): Promise<ChatWithMembers> {
    const allMembers = [...new Set([input.creatorId, ...input.memberIds])];
    if (allMembers.length < 2) {
      throw new BadRequestError('Group chat requires at least 2 distinct members');
    }

    return withTransaction(this.pool, async (client) => {
      await verifyUsersOrProvision(client, allMembers, autoProvisionUsers);

      const chatId = crypto.randomUUID();
      await client.query(
        `INSERT INTO chats (id, is_group, name, direct_key, created_by)
         VALUES ($1, TRUE, $2, NULL, $3)`,
        [chatId, input.name, input.creatorId]
      );

      for (const memberId of allMembers) {
        const role: ChatRole = memberId === input.creatorId ? 'owner' : 'member';
        await client.query(
          `INSERT INTO chat_members (chat_id, user_id, role)
           VALUES ($1, $2, $3)`,
          [chatId, memberId, role]
        );
      }

      const fullChat = await this.findChatByIdWithClient(client, chatId);
      if (!fullChat) {
        throw new Error('Created group chat could not be loaded');
      }
      return fullChat;
    });
  }

  async findChatById(chatId: string): Promise<ChatWithMembers | null> {
    return this.findChatByIdWithClient(this.pool, chatId);
  }

  private async findChatByIdWithClient(
    db: SqlQueryable,
    chatId: string
  ): Promise<ChatWithMembers | null> {
    const result = await db.query<ChatRow>(
      `${CHAT_WITH_MEMBERS_SELECT}
       WHERE c.id = $1
       GROUP BY c.id`,
      [chatId]
    );
    const row = result.rows[0];
    return row ? mapChatRow(row) : null;
  }

  async isMember(chatId: string, userId: string): Promise<boolean> {
    const result = await this.pool.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM chat_members WHERE chat_id = $1 AND user_id = $2
       ) AS exists`,
      [chatId, userId]
    );
    return result.rows[0]?.exists ?? false;
  }

  async getMemberRole(chatId: string, userId: string): Promise<ChatRole | null> {
    const result = await this.pool.query<{ role: ChatRole }>(
      `SELECT role FROM chat_members WHERE chat_id = $1 AND user_id = $2`,
      [chatId, userId]
    );
    return result.rows[0]?.role ?? null;
  }

  async listUserChats(userId: string): Promise<ChatWithMembers[]> {
    const result = await this.pool.query<ChatRow>(
      `${CHAT_WITH_MEMBERS_SELECT}
       WHERE c.id IN (
         SELECT chat_id FROM chat_members WHERE user_id = $1
       )
       GROUP BY c.id
       ORDER BY c.updated_at DESC, c.created_at DESC`,
      [userId]
    );
    return result.rows.map(mapChatRow);
  }

  async addGroupMembers(
    chatId: string,
    memberIds: string[],
    autoProvisionUsers: boolean
  ): Promise<ChatWithMembers> {
    const uniqueNewIds = [...new Set(memberIds)];
    return withTransaction(this.pool, async (client) => {
      const chat = await this.findChatByIdWithClient(client, chatId);
      if (!chat) {
        throw new NotFoundError(`Chat ${chatId} not found`);
      }
      if (!chat.isGroup) {
        throw new BadRequestError('Cannot add members to a 1:1 direct chat');
      }

      await verifyUsersOrProvision(client, uniqueNewIds, autoProvisionUsers);

      for (const userId of uniqueNewIds) {
        await client.query(
          `INSERT INTO chat_members (chat_id, user_id, role)
           VALUES ($1, $2, 'member')
           ON CONFLICT (chat_id, user_id) DO NOTHING`,
          [chatId, userId]
        );
      }

      await client.query('UPDATE chats SET updated_at = NOW() WHERE id = $1', [
        chatId
      ]);

      const updated = await this.findChatByIdWithClient(client, chatId);
      if (!updated) {
        throw new Error('Updated group chat could not be loaded');
      }
      return updated;
    });
  }

  async removeGroupMember(chatId: string, userId: string): Promise<ChatWithMembers> {
    return withTransaction(this.pool, async (client) => {
      const chat = await this.findChatByIdWithClient(client, chatId);
      if (!chat) {
        throw new NotFoundError(`Chat ${chatId} not found`);
      }
      if (!chat.isGroup) {
        throw new BadRequestError('Cannot remove members from a 1:1 direct chat');
      }

      const deleted = await client.query(
        'DELETE FROM chat_members WHERE chat_id = $1 AND user_id = $2 RETURNING user_id',
        [chatId, userId]
      );
      if (deleted.rows.length === 0) {
        throw new NotFoundError(`User ${userId} is not a member of chat ${chatId}`);
      }

      await client.query('UPDATE chats SET updated_at = NOW() WHERE id = $1', [
        chatId
      ]);

      const updated = await this.findChatByIdWithClient(client, chatId);
      if (!updated) {
        throw new Error('Updated group chat could not be loaded');
      }
      return updated;
    });
  }

  async renameGroupChat(chatId: string, name: string): Promise<ChatWithMembers> {
    return withTransaction(this.pool, async (client) => {
      const chat = await this.findChatByIdWithClient(client, chatId);
      if (!chat) {
        throw new NotFoundError(`Chat ${chatId} not found`);
      }
      if (!chat.isGroup) {
        throw new BadRequestError('Cannot rename a 1:1 direct chat');
      }

      await client.query(
        'UPDATE chats SET name = $2, updated_at = NOW() WHERE id = $1',
        [chatId, name]
      );

      const updated = await this.findChatByIdWithClient(client, chatId);
      if (!updated) {
        throw new Error('Renamed group chat could not be loaded');
      }
      return updated;
    });
  }

  async touchChatUpdatedAt(chatId: string): Promise<void> {
    await this.pool.query('UPDATE chats SET updated_at = NOW() WHERE id = $1', [
      chatId
    ]);
  }
}
