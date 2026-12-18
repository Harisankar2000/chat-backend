import { Router } from 'express';
import {
  validateBody,
  validateParams,
  validateQuery
} from '../middleware/validate';
import type { ChatService } from '../services/chatService';
import { asyncHandler } from '../utils/asyncHandler';
import { BadRequestError } from '../utils/errors';
import {
  addGroupMembersBodySchema,
  chatIdParamSchema,
  chatMemberParamsSchema,
  createChatBodySchema,
  createGroupChatBodySchema,
  deleteMessageBodySchema,
  deleteMessageQuerySchema,
  editMessageBodySchema,
  getMessagesQuerySchema,
  markReadBodySchema,
  messageParamsSchema,
  removeGroupMemberBodySchema,
  removeGroupMemberQuerySchema,
  renameGroupBodySchema,
  sendMessageBodySchema,
  updateLastSeenBodySchema
} from '../validators/schemas';

export function createChatRoutes(chatService: ChatService): Router {
  const router = Router();

  // Create or get existing 1:1 chat
  router.post(
    '/chat/create',
    validateBody(createChatBodySchema),
    asyncHandler(async (req, res) => {
      const { userAId, userBId } = req.body as {
        userAId: string;
        userBId: string;
      };
      const { chat, created } = await chatService.createOrGetDirectChat(
        userAId,
        userBId
      );

      res.status(created ? 201 : 200).json({
        chatId: chat.id,
        created,
        isGroup: chat.isGroup,
        memberIds: chat.memberIds,
        createdAt: chat.createdAt.toISOString()
      });
    })
  );

  // Create a group chat
  router.post(
    '/chat/group',
    validateBody(createGroupChatBodySchema),
    asyncHandler(async (req, res) => {
      const { name, creatorId, memberIds } = req.body as {
        name: string;
        creatorId: string;
        memberIds: string[];
      };
      const chat = await chatService.createGroupChat({
        name,
        creatorId,
        memberIds
      });

      res.status(201).json({
        chatId: chat.id,
        isGroup: chat.isGroup,
        name: chat.name,
        createdBy: chat.createdBy,
        memberIds: chat.memberIds,
        createdAt: chat.createdAt.toISOString()
      });
    })
  );

  // Get single chat metadata + members
  router.get(
    '/chat/:chatId',
    validateParams(chatIdParamSchema),
    asyncHandler(async (req, res) => {
      const { chatId } = req.params as { chatId: string };
      const chat = await chatService.getChat(chatId);
      res.status(200).json({
        chatId: chat.id,
        isGroup: chat.isGroup,
        name: chat.name,
        createdBy: chat.createdBy,
        memberIds: chat.memberIds,
        createdAt: chat.createdAt.toISOString(),
        updatedAt: chat.updatedAt.toISOString()
      });
    })
  );

  // Rename group chat
  router.patch(
    '/chat/:chatId',
    validateParams(chatIdParamSchema),
    validateBody(renameGroupBodySchema),
    asyncHandler(async (req, res) => {
      const { chatId } = req.params as { chatId: string };
      const { requesterId, name } = req.body as {
        requesterId: string;
        name: string;
      };
      const chat = await chatService.renameGroupChat(chatId, requesterId, name);
      res.status(200).json({
        chatId: chat.id,
        isGroup: chat.isGroup,
        name: chat.name,
        memberIds: chat.memberIds,
        updatedAt: chat.updatedAt.toISOString()
      });
    })
  );

  // Add members to a group chat
  router.post(
    '/chat/:chatId/members',
    validateParams(chatIdParamSchema),
    validateBody(addGroupMembersBodySchema),
    asyncHandler(async (req, res) => {
      const { chatId } = req.params as { chatId: string };
      const { requesterId, memberIds } = req.body as {
        requesterId: string;
        memberIds: string[];
      };
      const chat = await chatService.addGroupMembers(
        chatId,
        requesterId,
        memberIds
      );
      res.status(200).json({
        chatId: chat.id,
        memberIds: chat.memberIds,
        updatedAt: chat.updatedAt.toISOString()
      });
    })
  );

  // Remove a member or leave a group chat
  router.delete(
    '/chat/:chatId/members/:userId',
    validateParams(chatMemberParamsSchema),
    validateBody(removeGroupMemberBodySchema),
    validateQuery(removeGroupMemberQuerySchema),
    asyncHandler(async (req, res) => {
      const { chatId, userId } = req.params as {
        chatId: string;
        userId: string;
      };
      const body = req.body as { requesterId?: string | undefined };
      const query = req.query as { requesterId?: string | undefined };
      const requesterId = body.requesterId ?? query.requesterId ?? userId;

      const chat = await chatService.removeGroupMember(
        chatId,
        requesterId,
        userId
      );
      res.status(200).json({
        chatId: chat.id,
        memberIds: chat.memberIds,
        updatedAt: chat.updatedAt.toISOString()
      });
    })
  );

  // Send a message to a chat
  router.post(
    '/chat/:chatId/message/send',
    validateParams(chatIdParamSchema),
    validateBody(sendMessageBodySchema),
    asyncHandler(async (req, res) => {
      const { chatId } = req.params as { chatId: string };
      const { senderId, text } = req.body as { senderId: string; text: string };
      const message = await chatService.sendMessage(chatId, senderId, text);
      res.status(201).json({
        messageId: message.id,
        ...message
      });
    })
  );

  // Fetch chat messages ordered by timestamp
  router.get(
    '/chat/:chatId/messages',
    validateParams(chatIdParamSchema),
    validateQuery(getMessagesQuerySchema),
    asyncHandler(async (req, res) => {
      const { chatId } = req.params as { chatId: string };
      const { limit, order, beforeMessageId } = req.query as unknown as {
        limit: number;
        order: 'asc' | 'desc';
        beforeMessageId?: string | undefined;
      };

      const messages = await chatService.getMessages(chatId, {
        limit: Number(limit),
        order,
        beforeMessageId
      });

      res.status(200).json({
        chatId,
        count: messages.length,
        messages
      });
    })
  );

  // Mark a message as read by a user
  router.post(
    '/chat/:chatId/message/:messageId/read',
    validateParams(messageParamsSchema),
    validateBody(markReadBodySchema),
    asyncHandler(async (req, res) => {
      const { chatId, messageId } = req.params as {
        chatId: string;
        messageId: string;
      };
      const { userId } = req.body as { userId: string };
      const receipt = await chatService.markMessageRead(
        chatId,
        messageId,
        userId
      );
      res.status(200).json(receipt);
    })
  );

  // Edit message text (sender only)
  router.patch(
    '/chat/:chatId/message/:messageId',
    validateParams(messageParamsSchema),
    validateBody(editMessageBodySchema),
    asyncHandler(async (req, res) => {
      const { chatId, messageId } = req.params as {
        chatId: string;
        messageId: string;
      };
      const { senderId, text } = req.body as { senderId: string; text: string };
      const message = await chatService.editMessage(
        chatId,
        messageId,
        senderId,
        text
      );
      res.status(200).json({
        messageId: message.id,
        ...message
      });
    })
  );

  // Soft-delete a message (sender only)
  router.delete(
    '/chat/:chatId/message/:messageId',
    validateParams(messageParamsSchema),
    validateBody(deleteMessageBodySchema),
    validateQuery(deleteMessageQuerySchema),
    asyncHandler(async (req, res) => {
      const { chatId, messageId } = req.params as {
        chatId: string;
        messageId: string;
      };
      const body = req.body as { senderId?: string | undefined };
      const query = req.query as { senderId?: string | undefined };
      const senderId = body.senderId ?? query.senderId;
      if (!senderId) {
        throw new BadRequestError('senderId is required in body or query');
      }

      const message = await chatService.deleteMessage(
        chatId,
        messageId,
        senderId
      );
      res.status(200).json({
        messageId: message.id,
        ...message
      });
    })
  );

  // Update last seen message for a user in a chat
  router.post(
    '/chat/:chatId/lastseen',
    validateParams(chatIdParamSchema),
    validateBody(updateLastSeenBodySchema),
    asyncHandler(async (req, res) => {
      const { chatId } = req.params as { chatId: string };
      const { userId, messageId } = req.body as {
        userId: string;
        messageId: string;
      };
      const lastSeen = await chatService.updateLastSeen(
        chatId,
        userId,
        messageId
      );
      res.status(200).json(lastSeen);
    })
  );

  // Get last seen records for all members in a chat
  router.get(
    '/chat/:chatId/lastseen',
    validateParams(chatIdParamSchema),
    asyncHandler(async (req, res) => {
      const { chatId } = req.params as { chatId: string };
      const records = await chatService.getLastSeen(chatId);
      res.status(200).json({
        chatId,
        lastSeen: records
      });
    })
  );

  return router;
}
