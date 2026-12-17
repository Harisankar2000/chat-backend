export type ChatRole = 'owner' | 'admin' | 'member';

export interface User {
  id: string;
  username: string;
  displayName: string;
  createdAt: Date;
}

export interface Chat {
  id: string;
  isGroup: boolean;
  name: string | null;
  directKey: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatMember {
  chatId: string;
  userId: string;
  role: ChatRole;
  joinedAt: Date;
}

export interface ChatWithMembers extends Chat {
  memberIds: string[];
}

export type ReadReceiptMap = Record<string, string>;

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  text: string;
  createdAt: string;
  updatedAt: string | null;
  isEdited: boolean;
  isDeleted: boolean;
  deletedAt: string | null;
  readBy: ReadReceiptMap;
}

export interface LastSeenRecord {
  chatId: string;
  userId: string;
  messageId: string;
  seenAt: string;
}

export interface ReadReceiptResult {
  chatId: string;
  messageId: string;
  userId: string;
  readAt: string;
}
