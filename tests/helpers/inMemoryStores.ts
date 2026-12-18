import crypto from 'node:crypto';
import type {
  CreateGroupChatInput,
  CreateUserInput,
  GetMessagesOptions,
  IChatRepository,
  IMessageStore,
  IUserRepository
} from '../../src/repositories/interfaces';
import { buildDirectChatKey } from '../../src/repositories/postgres/chatRepository';
import type {
  ChatRole,
  ChatWithMembers,
  LastSeenRecord,
  Message,
  ReadReceiptResult,
  User
} from '../../src/types/domain';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError
} from '../../src/utils/errors';

export class InMemoryUserRepository implements IUserRepository {
  private readonly users = new Map<string, User>();

  async createUser(input: CreateUserInput): Promise<User> {
    const id = input.id ?? crypto.randomUUID();
    if (this.users.has(id)) {
      throw new ConflictError('User with this ID already exists');
    }
    for (const u of this.users.values()) {
      if (u.username.toLowerCase() === input.username.toLowerCase()) {
        throw new ConflictError('User with this username already exists');
      }
    }
    const user: User = {
      id,
      username: input.username,
      displayName: input.displayName,
      createdAt: new Date()
    };
    this.users.set(id, user);
    return user;
  }

  async findById(userId: string): Promise<User | null> {
    return this.users.get(userId) ?? null;
  }

  async listUsers(): Promise<User[]> {
    return [...this.users.values()];
  }

  async ensureUsersExist(userIds: string[]): Promise<void> {
    for (const userId of userIds) {
      if (!this.users.has(userId)) {
        this.users.set(userId, {
          id: userId,
          username: userId,
          displayName: userId,
          createdAt: new Date()
        });
      }
    }
  }
}

interface StoredChat {
  id: string;
  isGroup: boolean;
  name: string | null;
  directKey: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
  members: Map<string, ChatRole>;
}

export class InMemoryChatRepository implements IChatRepository {
  private readonly chats = new Map<string, StoredChat>();
  private readonly directIndex = new Map<string, string>();

  constructor(private readonly userRepo: IUserRepository) {}

  private toChatWithMembers(stored: StoredChat): ChatWithMembers {
    return {
      id: stored.id,
      isGroup: stored.isGroup,
      name: stored.name,
      directKey: stored.directKey,
      createdBy: stored.createdBy,
      createdAt: stored.createdAt,
      updatedAt: stored.updatedAt,
      memberIds: [...stored.members.keys()]
    };
  }

  private async verifyOrProvision(
    userIds: string[],
    autoProvisionUsers: boolean
  ): Promise<void> {
    if (autoProvisionUsers) {
      await this.userRepo.ensureUsersExist(userIds);
      return;
    }
    for (const id of userIds) {
      const user = await this.userRepo.findById(id);
      if (!user) {
        throw new NotFoundError(`Users not found: ${id}`);
      }
    }
  }

  async createOrGetDirectChat(
    userAId: string,
    userBId: string,
    autoProvisionUsers: boolean
  ): Promise<{ chat: ChatWithMembers; created: boolean }> {
    if (userAId === userBId) {
      throw new BadRequestError('Cannot create a 1:1 chat with the same user');
    }

    await this.verifyOrProvision([userAId, userBId], autoProvisionUsers);

    const directKey = buildDirectChatKey(userAId, userBId);
    const existingId = this.directIndex.get(directKey);
    if (existingId) {
      const existing = this.chats.get(existingId);
      if (existing) {
        return { chat: this.toChatWithMembers(existing), created: false };
      }
    }

    const now = new Date();
    const id = crypto.randomUUID();
    const stored: StoredChat = {
      id,
      isGroup: false,
      name: null,
      directKey,
      createdBy: userAId,
      createdAt: now,
      updatedAt: now,
      members: new Map([
        [userAId, 'member'],
        [userBId, 'member']
      ])
    };
    this.chats.set(id, stored);
    this.directIndex.set(directKey, id);
    return { chat: this.toChatWithMembers(stored), created: true };
  }

  async createGroupChat(
    input: CreateGroupChatInput,
    autoProvisionUsers: boolean
  ): Promise<ChatWithMembers> {
    const unique = [...new Set([input.creatorId, ...input.memberIds])];
    if (unique.length < 2) {
      throw new BadRequestError('Group chat requires at least 2 distinct members');
    }

    await this.verifyOrProvision(unique, autoProvisionUsers);

    const now = new Date();
    const id = crypto.randomUUID();
    const members = new Map<string, ChatRole>();
    for (const memberId of unique) {
      members.set(memberId, memberId === input.creatorId ? 'owner' : 'member');
    }

    const stored: StoredChat = {
      id,
      isGroup: true,
      name: input.name,
      directKey: null,
      createdBy: input.creatorId,
      createdAt: now,
      updatedAt: now,
      members
    };
    this.chats.set(id, stored);
    return this.toChatWithMembers(stored);
  }

  async findChatById(chatId: string): Promise<ChatWithMembers | null> {
    const stored = this.chats.get(chatId);
    return stored ? this.toChatWithMembers(stored) : null;
  }

  async isMember(chatId: string, userId: string): Promise<boolean> {
    return this.chats.get(chatId)?.members.has(userId) ?? false;
  }

  async getMemberRole(chatId: string, userId: string): Promise<ChatRole | null> {
    return this.chats.get(chatId)?.members.get(userId) ?? null;
  }

  async listUserChats(userId: string): Promise<ChatWithMembers[]> {
    return [...this.chats.values()]
      .filter((c) => c.members.has(userId))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .map((c) => this.toChatWithMembers(c));
  }

  async addGroupMembers(
    chatId: string,
    memberIds: string[],
    autoProvisionUsers: boolean
  ): Promise<ChatWithMembers> {
    const stored = this.chats.get(chatId);
    if (!stored) {
      throw new NotFoundError(`Chat ${chatId} not found`);
    }
    if (!stored.isGroup) {
      throw new BadRequestError('Cannot add members to a 1:1 direct chat');
    }
    await this.verifyOrProvision(memberIds, autoProvisionUsers);
    for (const id of memberIds) {
      if (!stored.members.has(id)) {
        stored.members.set(id, 'member');
      }
    }
    stored.updatedAt = new Date();
    return this.toChatWithMembers(stored);
  }

  async removeGroupMember(
    chatId: string,
    userId: string
  ): Promise<ChatWithMembers> {
    const stored = this.chats.get(chatId);
    if (!stored) {
      throw new NotFoundError(`Chat ${chatId} not found`);
    }
    if (!stored.isGroup) {
      throw new BadRequestError('Cannot remove members from a 1:1 direct chat');
    }
    if (!stored.members.delete(userId)) {
      throw new NotFoundError(`User ${userId} is not a member of chat ${chatId}`);
    }
    stored.updatedAt = new Date();
    return this.toChatWithMembers(stored);
  }

  async renameGroupChat(
    chatId: string,
    name: string
  ): Promise<ChatWithMembers> {
    const stored = this.chats.get(chatId);
    if (!stored) {
      throw new NotFoundError(`Chat ${chatId} not found`);
    }
    if (!stored.isGroup) {
      throw new BadRequestError('Cannot rename a 1:1 direct chat');
    }
    stored.name = name;
    stored.updatedAt = new Date();
    return this.toChatWithMembers(stored);
  }

  async touchChatUpdatedAt(chatId: string): Promise<void> {
    const stored = this.chats.get(chatId);
    if (stored) {
      stored.updatedAt = new Date();
    }
  }
}

export class InMemoryMessageStore implements IMessageStore {
  private readonly messagesByChat = new Map<string, Message[]>();
  private readonly lastSeenByChat = new Map<string, Map<string, LastSeenRecord>>();
  private tick = 0;

  private nextTimestamp(): string {
    this.tick += 1;
    return new Date(Date.UTC(2026, 0, 1, 0, 0, this.tick)).toISOString();
  }

  async sendMessage(
    chatId: string,
    senderId: string,
    text: string
  ): Promise<Message> {
    const now = this.nextTimestamp();
    const message: Message = {
      id: crypto.randomUUID(),
      chatId,
      senderId,
      text,
      createdAt: now,
      updatedAt: null,
      isEdited: false,
      isDeleted: false,
      deletedAt: null,
      readBy: {
        [senderId]: now
      }
    };
    const list = this.messagesByChat.get(chatId) ?? [];
    list.push(message);
    this.messagesByChat.set(chatId, list);
    return structuredClone(message);
  }

  async getMessages(
    chatId: string,
    options: GetMessagesOptions
  ): Promise<Message[]> {
    const list = [...(this.messagesByChat.get(chatId) ?? [])].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );

    let sliced = list;
    if (options.beforeMessageId) {
      const idx = list.findIndex((m) => m.id === options.beforeMessageId);
      if (idx === -1) {
        throw new NotFoundError(
          `Cursor message ${options.beforeMessageId} not found in chat ${chatId}`
        );
      }
      sliced = list.slice(idx + 1);
    }

    const window = sliced.slice(0, options.limit);
    if (options.order === 'asc') {
      window.reverse();
    }
    return window.map((m) => structuredClone(m));
  }

  async getMessageById(
    chatId: string,
    messageId: string
  ): Promise<Message | null> {
    const list = this.messagesByChat.get(chatId) ?? [];
    const found = list.find((m) => m.id === messageId);
    return found ? structuredClone(found) : null;
  }

  async markMessageRead(
    chatId: string,
    messageId: string,
    userId: string
  ): Promise<ReadReceiptResult> {
    const list = this.messagesByChat.get(chatId) ?? [];
    const msg = list.find((m) => m.id === messageId);
    if (!msg) {
      throw new NotFoundError(`Message ${messageId} not found in chat ${chatId}`);
    }
    const readAt = this.nextTimestamp();
    msg.readBy[userId] = readAt;
    return {
      chatId,
      messageId,
      userId,
      readAt
    };
  }

  async updateLastSeen(
    chatId: string,
    userId: string,
    messageId: string
  ): Promise<LastSeenRecord> {
    const list = this.messagesByChat.get(chatId) ?? [];
    const msg = list.find((m) => m.id === messageId);
    if (!msg) {
      throw new NotFoundError(`Message ${messageId} not found in chat ${chatId}`);
    }

    const record: LastSeenRecord = {
      chatId,
      userId,
      messageId,
      seenAt: this.nextTimestamp()
    };
    const chatSeen =
      this.lastSeenByChat.get(chatId) ?? new Map<string, LastSeenRecord>();
    chatSeen.set(userId, record);
    this.lastSeenByChat.set(chatId, chatSeen);
    return structuredClone(record);
  }

  async getLastSeen(chatId: string): Promise<LastSeenRecord[]> {
    const chatSeen = this.lastSeenByChat.get(chatId);
    return chatSeen ? [...chatSeen.values()].map((r) => structuredClone(r)) : [];
  }

  async editMessage(
    chatId: string,
    messageId: string,
    senderId: string,
    text: string
  ): Promise<Message> {
    const list = this.messagesByChat.get(chatId) ?? [];
    const msg = list.find((m) => m.id === messageId);
    if (!msg) {
      throw new NotFoundError(`Message ${messageId} not found in chat ${chatId}`);
    }
    if (msg.senderId !== senderId) {
      throw new ForbiddenError('Only the message sender can edit this message');
    }
    if (msg.isDeleted) {
      throw new BadRequestError('Cannot edit a deleted message');
    }
    msg.text = text;
    msg.isEdited = true;
    msg.updatedAt = this.nextTimestamp();
    return structuredClone(msg);
  }

  async deleteMessage(
    chatId: string,
    messageId: string,
    senderId: string
  ): Promise<Message> {
    const list = this.messagesByChat.get(chatId) ?? [];
    const msg = list.find((m) => m.id === messageId);
    if (!msg) {
      throw new NotFoundError(`Message ${messageId} not found in chat ${chatId}`);
    }
    if (msg.senderId !== senderId) {
      throw new ForbiddenError('Only the message sender can delete this message');
    }
    if (!msg.isDeleted) {
      msg.text = '';
      msg.isDeleted = true;
      msg.deletedAt = this.nextTimestamp();
    }
    return structuredClone(msg);
  }
}
