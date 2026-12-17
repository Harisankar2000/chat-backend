import type {
  ChatRole,
  ChatWithMembers,
  LastSeenRecord,
  Message,
  ReadReceiptResult,
  User
} from '../types/domain';

export interface CreateUserInput {
  id?: string | undefined;
  username: string;
  displayName: string;
}

export interface CreateGroupChatInput {
  name: string;
  creatorId: string;
  memberIds: string[];
}

export interface IUserRepository {
  createUser(input: CreateUserInput): Promise<User>;
  findById(userId: string): Promise<User | null>;
  listUsers(): Promise<User[]>;
  ensureUsersExist(userIds: string[]): Promise<void>;
}

export interface IChatRepository {
  createOrGetDirectChat(
    userAId: string,
    userBId: string,
    autoProvisionUsers: boolean
  ): Promise<{ chat: ChatWithMembers; created: boolean }>;
  createGroupChat(
    input: CreateGroupChatInput,
    autoProvisionUsers: boolean
  ): Promise<ChatWithMembers>;
  findChatById(chatId: string): Promise<ChatWithMembers | null>;
  isMember(chatId: string, userId: string): Promise<boolean>;
  getMemberRole(chatId: string, userId: string): Promise<ChatRole | null>;
  listUserChats(userId: string): Promise<ChatWithMembers[]>;
  addGroupMembers(
    chatId: string,
    memberIds: string[],
    autoProvisionUsers: boolean
  ): Promise<ChatWithMembers>;
  removeGroupMember(chatId: string, userId: string): Promise<ChatWithMembers>;
  renameGroupChat(chatId: string, name: string): Promise<ChatWithMembers>;
  touchChatUpdatedAt(chatId: string): Promise<void>;
}

export interface GetMessagesOptions {
  limit: number;
  order: 'asc' | 'desc';
  beforeMessageId?: string | undefined;
}

export interface IMessageStore {
  sendMessage(chatId: string, senderId: string, text: string): Promise<Message>;
  getMessages(chatId: string, options: GetMessagesOptions): Promise<Message[]>;
  getMessageById(chatId: string, messageId: string): Promise<Message | null>;
  markMessageRead(
    chatId: string,
    messageId: string,
    userId: string
  ): Promise<ReadReceiptResult>;
  updateLastSeen(
    chatId: string,
    userId: string,
    messageId: string
  ): Promise<LastSeenRecord>;
  getLastSeen(chatId: string): Promise<LastSeenRecord[]>;
  editMessage(
    chatId: string,
    messageId: string,
    senderId: string,
    text: string
  ): Promise<Message>;
  deleteMessage(
    chatId: string,
    messageId: string,
    senderId: string
  ): Promise<Message>;
}
