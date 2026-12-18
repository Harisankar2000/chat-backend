import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import type {
  IChatRepository,
  IMessageStore,
  IUserRepository
} from './repositories/interfaces';
import { createChatRoutes } from './routes/chatRoutes';
import { createUserRoutes } from './routes/userRoutes';
import { ChatService } from './services/chatService';
import { UserService } from './services/userService';

export interface AppDependencies {
  userRepo: IUserRepository;
  chatRepo: IChatRepository;
  messageStore: IMessageStore;
  autoProvisionUsers: boolean;
  checkHealth?: () => Promise<void>;
}

export function createApp(deps: AppDependencies): Express {
  const app = express();

  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', async (_req, res, next) => {
    try {
      if (deps.checkHealth) {
        await deps.checkHealth();
      }
      res.status(200).json({ status: 'ok' });
    } catch (err) {
      next(err);
    }
  });

  const userService = new UserService(deps.userRepo);
  const chatService = new ChatService(
    deps.chatRepo,
    deps.userRepo,
    deps.messageStore,
    { autoProvisionUsers: deps.autoProvisionUsers }
  );

  app.use(createUserRoutes(userService, chatService));
  app.use(createChatRoutes(chatService));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
