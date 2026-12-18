import { z } from 'zod';

const nonEmptyId = z.string().trim().min(1, 'ID must be a non-empty string').max(128);

export const createUserBodySchema = z.object({
  id: nonEmptyId.optional(),
  username: z.string().trim().min(2).max(64),
  displayName: z.string().trim().min(1).max(120)
});

export const userIdParamSchema = z.object({
  userId: nonEmptyId
});

export const chatIdParamSchema = z.object({
  chatId: nonEmptyId
});

export const messageParamsSchema = z.object({
  chatId: nonEmptyId,
  messageId: nonEmptyId
});

export const chatMemberParamsSchema = z.object({
  chatId: nonEmptyId,
  userId: nonEmptyId
});

export const createChatBodySchema = z
  .object({
    userAId: nonEmptyId,
    userBId: nonEmptyId
  })
  .refine((data) => data.userAId !== data.userBId, {
    message: 'userAId and userBId must be different users',
    path: ['userBId']
  });

export const createGroupChatBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  creatorId: nonEmptyId,
  memberIds: z.array(nonEmptyId).min(1, 'Provide at least one memberId')
});

export const addGroupMembersBodySchema = z.object({
  requesterId: nonEmptyId,
  memberIds: z.array(nonEmptyId).min(1, 'Provide at least one memberId')
});

export const removeGroupMemberBodySchema = z.object({
  requesterId: nonEmptyId.optional()
});

export const removeGroupMemberQuerySchema = z.object({
  requesterId: nonEmptyId.optional()
});

export const renameGroupBodySchema = z.object({
  requesterId: nonEmptyId,
  name: z.string().trim().min(1).max(120)
});

export const sendMessageBodySchema = z.object({
  senderId: nonEmptyId,
  text: z.string().trim().min(1, 'Message text cannot be empty').max(4000)
});

export const getMessagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  order: z.enum(['asc', 'desc']).default('asc'),
  beforeMessageId: nonEmptyId.optional()
});

export const markReadBodySchema = z.object({
  userId: nonEmptyId
});

export const updateLastSeenBodySchema = z.object({
  userId: nonEmptyId,
  messageId: nonEmptyId
});

export const editMessageBodySchema = z.object({
  senderId: nonEmptyId,
  text: z.string().trim().min(1, 'Message text cannot be empty').max(4000)
});

export const deleteMessageBodySchema = z.object({
  senderId: nonEmptyId.optional()
});

export const deleteMessageQuerySchema = z.object({
  senderId: nonEmptyId.optional()
});
