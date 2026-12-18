import type {
  CreateGroupChatInput,
  GetMessagesOptions,
  IChatRepository,
  IMessageStore,
  IUserRepository
} from '../repositories/interfaces';
import type {
  ChatWithMembers,
  LastSeenRecord,
  Message,
  ReadReceiptResult
} from '../types/domain';
import { ForbiddenError, NotFoundError } from '../utils/errors';

export interface ChatServiceOptions {
  autoProvisionUsers: boolean;
}

export class ChatService {
  constructor(
    private readonly chatRepo: IChatRepository,
    private readonly userRepo: IUserRepository,
    private readonly messageStore: IMessageStore,
    private readonly options: ChatServiceOptions
  ) {}

  private async assertChatAndMember(
    chatId: string,
    userId: string
  ): Promise<ChatWithMembers> {
    const chat = await this.chatRepo.findChatById(chatId);
    if (!chat) {
      throw new NotFoundError(`Chat ${chatId} not found`);
    }

    const isMember = await this.chatRepo.isMember(chatId, userId);
    if (!isMember) {
      throw new ForbiddenError(`User ${userId} is not a member of chat ${chatId}`);
    }

    return chat;
  }

  private async assertGroupAdminOrOwner(
    chatId: string,
    requesterId: string
  ): Promise<void> {
    const role = await this.chatRepo.getMemberRole(chatId, requesterId);
    if (!role) {
      throw new ForbiddenError(
        `User ${requesterId} is not a member of chat ${chatId}`
      );
    }
    if (role !== 'owner' && role !== 'admin') {
      throw new ForbiddenError(
        'Only group owners or admins can manage group settings or members'
      );
    }
  }

  async createOrGetDirectChat(
    userAId: string,
    userBId: string
  ): Promise<{ chat: ChatWithMembers; created: boolean }> {
    return this.chatRepo.createOrGetDirectChat(
      userAId,
      userBId,
      this.options.autoProvisionUsers
    );
  }

  async createGroupChat(input: CreateGroupChatInput): Promise<ChatWithMembers> {
    return this.chatRepo.createGroupChat(input, this.options.autoProvisionUsers);
  }

  async getChat(chatId: string): Promise<ChatWithMembers> {
    const chat = await this.chatRepo.findChatById(chatId);
    if (!chat) {
      throw new NotFoundError(`Chat ${chatId} not found`);
    }
    return chat;
  }

  async addGroupMembers(
    chatId: string,
    requesterId: string,
    memberIds: string[]
  ): Promise<ChatWithMembers> {
    await this.assertGroupAdminOrOwner(chatId, requesterId);
    return this.chatRepo.addGroupMembers(
      chatId,
      memberIds,
      this.options.autoProvisionUsers
    );
  }

  async removeGroupMember(
    chatId: string,
    requesterId: string,
    targetUserId: string
  ): Promise<ChatWithMembers> {
    if (requesterId !== targetUserId) {
      await this.assertGroupAdminOrOwner(chatId, requesterId);
    } else {
      await this.assertChatAndMember(chatId, requesterId);
    }
    return this.chatRepo.removeGroupMember(chatId, targetUserId);
  }

  async renameGroupChat(
    chatId: string,
    requesterId: string,
    name: string
  ): Promise<ChatWithMembers> {
    await this.assertGroupAdminOrOwner(chatId, requesterId);
    return this.chatRepo.renameGroupChat(chatId, name);
  }

  async sendMessage(
    chatId: string,
    senderId: string,
    text: string
  ): Promise<Message> {
    await this.assertChatAndMember(chatId, senderId);
    const message = await this.messageStore.sendMessage(chatId, senderId, text);
    await this.chatRepo.touchChatUpdatedAt(chatId);
    return message;
  }

  async getMessages(
    chatId: string,
    options: GetMessagesOptions
  ): Promise<Message[]> {
    const chat = await this.chatRepo.findChatById(chatId);
    if (!chat) {
      throw new NotFoundError(`Chat ${chatId} not found`);
    }
    return this.messageStore.getMessages(chatId, options);
  }

  async markMessageRead(
    chatId: string,
    messageId: string,
    userId: string
  ): Promise<ReadReceiptResult> {
    await this.assertChatAndMember(chatId, userId);
    return this.messageStore.markMessageRead(chatId, messageId, userId);
  }

  async updateLastSeen(
    chatId: string,
    userId: string,
    messageId: string
  ): Promise<LastSeenRecord> {
    await this.assertChatAndMember(chatId, userId);
    return this.messageStore.updateLastSeen(chatId, userId, messageId);
  }

  async getLastSeen(chatId: string): Promise<LastSeenRecord[]> {
    const chat = await this.chatRepo.findChatById(chatId);
    if (!chat) {
      throw new NotFoundError(`Chat ${chatId} not found`);
    }
    return this.messageStore.getLastSeen(chatId);
  }

  async listUserChats(userId: string): Promise<ChatWithMembers[]> {
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new NotFoundError(`User ${userId} not found`);
    }
    return this.chatRepo.listUserChats(userId);
  }

  async editMessage(
    chatId: string,
    messageId: string,
    senderId: string,
    text: string
  ): Promise<Message> {
    await this.assertChatAndMember(chatId, senderId);
    return this.messageStore.editMessage(chatId, messageId, senderId, text);
  }

  async deleteMessage(
    chatId: string,
    messageId: string,
    senderId: string
  ): Promise<Message> {
    await this.assertChatAndMember(chatId, senderId);
    return this.messageStore.deleteMessage(chatId, messageId, senderId);
  }
}
