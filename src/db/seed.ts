import { env } from '../config/env';
import { PostgresChatRepository } from '../repositories/postgres/chatRepository';
import { PostgresUserRepository } from '../repositories/postgres/userRepository';
import { ConflictError } from '../utils/errors';
import { runMigrations } from './migrate';
import { createPgPool } from './pool';

async function seed(): Promise<void> {
  const pool = createPgPool();
  try {
    await runMigrations(pool);
    const userRepo = new PostgresUserRepository(pool);
    const chatRepo = new PostgresChatRepository(pool);

    const seedUsers = [
      { id: 'user-alice', username: 'alice', displayName: 'Alice Johnson' },
      { id: 'user-bob', username: 'bob', displayName: 'Bob Smith' },
      { id: 'user-charlie', username: 'charlie', displayName: 'Charlie Brown' }
    ];

    for (const u of seedUsers) {
      const existing = await userRepo.findById(u.id);
      if (!existing) {
        try {
          await userRepo.createUser(u);
        } catch (err) {
          if (!(err instanceof ConflictError)) {
            throw err;
          }
        }
      }
    }

    const directChat = await chatRepo.createOrGetDirectChat(
      'user-alice',
      'user-bob',
      env.AUTO_PROVISION_USERS
    );

    const existingChats = await chatRepo.listUserChats('user-alice');
    const existingGroup = existingChats.find(
      (c) => c.isGroup && c.name === 'Engineering Chat'
    );

    const groupChat =
      existingGroup ??
      (await chatRepo.createGroupChat(
        {
          name: 'Engineering Chat',
          creatorId: 'user-alice',
          memberIds: ['user-bob', 'user-charlie']
        },
        env.AUTO_PROVISION_USERS
      ));

    console.log('Seed complete:', {
      users: seedUsers.map((u) => u.id),
      directChatId: directChat.chat.id,
      directChatCreated: directChat.created,
      groupChatId: groupChat.id
    });
  } finally {
    await pool.end();
  }
}

seed().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
