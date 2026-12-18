import { env } from './config/env';
import { runMigrations } from './db/migrate';
import { createPgPool } from './db/pool';
import { createFirestoreClient } from './firebase/firestoreClient';
import { FirestoreMessageStore } from './repositories/firestore/messageStore';
import { PostgresChatRepository } from './repositories/postgres/chatRepository';
import { PostgresUserRepository } from './repositories/postgres/userRepository';
import { createApp } from './app';

async function bootstrap(): Promise<void> {
  const pool = createPgPool(env.DATABASE_URL);
  await runMigrations(pool);

  const firestore = createFirestoreClient();

  const userRepo = new PostgresUserRepository(pool);
  const chatRepo = new PostgresChatRepository(pool);
  const messageStore = new FirestoreMessageStore(firestore);

  const app = createApp({
    userRepo,
    chatRepo,
    messageStore,
    autoProvisionUsers: env.AUTO_PROVISION_USERS,
    checkHealth: async () => {
      await pool.query('SELECT 1');
    }
  });

  const server = app.listen(env.PORT, () => {
    console.log(`Chat backend listening on port ${env.PORT} (${env.NODE_ENV})`);
  });

  const shutdown = async (signal: string): Promise<void> => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
