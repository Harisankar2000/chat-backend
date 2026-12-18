import { Router } from 'express';
import { validateBody, validateParams } from '../middleware/validate';
import type { ChatService } from '../services/chatService';
import type { UserService } from '../services/userService';
import { asyncHandler } from '../utils/asyncHandler';
import { createUserBodySchema, userIdParamSchema } from '../validators/schemas';

export function createUserRoutes(
  userService: UserService,
  chatService: ChatService
): Router {
  const router = Router();

  // Basic user endpoints
  router.post(
    '/users',
    validateBody(createUserBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as {
        id?: string | undefined;
        username: string;
        displayName: string;
      };
      const user = await userService.createUser(body);
      res.status(201).json({ user });
    })
  );

  router.get(
    '/users',
    asyncHandler(async (_req, res) => {
      const users = await userService.listUsers();
      res.status(200).json({ users });
    })
  );

  router.get(
    '/users/:userId',
    validateParams(userIdParamSchema),
    asyncHandler(async (req, res) => {
      const { userId } = req.params as { userId: string };
      const user = await userService.getUser(userId);
      res.status(200).json({ user });
    })
  );

  // List all chats for a user along with member IDs
  router.get(
    '/user/:userId/chats',
    validateParams(userIdParamSchema),
    asyncHandler(async (req, res) => {
      const { userId } = req.params as { userId: string };
      const chats = await chatService.listUserChats(userId);
      res.status(200).json({
        userId,
        chats: chats.map((chat) => ({
          chatId: chat.id,
          isGroup: chat.isGroup,
          name: chat.name,
          memberIds: chat.memberIds,
          createdAt: chat.createdAt.toISOString(),
          updatedAt: chat.updatedAt.toISOString()
        }))
      });
    })
  );

  return router;
}
