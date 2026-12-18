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
      { id: 'user-harisankar', username: 'harisankar', displayName: 'Harisankar Sahoo' },
      { id: 'user-harish', username: 'harish', displayName: 'Harish' },
      { id: 'user-rajeeb', username: 'rajeeb', displayName: 'Rajeeb' },
      { id: 'user-priya', username: 'priya', displayName: 'Priya' },
      { id: 'user-ananya', username: 'ananya', displayName: 'Ananya' }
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

    const directChatHarish = await chatRepo.createOrGetDirectChat(
      'user-harisankar',
      'user-harish',
      env.AUTO_PROVISION_USERS
    );

    const directChatRajeeb = await chatRepo.createOrGetDirectChat(
      'user-harisankar',
      'user-rajeeb',
      env.AUTO_PROVISION_USERS
    );

    const existingChats = await chatRepo.listUserChats('user-harisankar');
    const existingGroup = existingChats.find(
      (c) => c.isGroup && c.name === 'Engineering Chat'
    );

    const groupChat =
      existingGroup ??
      (await chatRepo.createGroupChat(
        {
          name: 'Engineering Chat',
          creatorId: 'user-harisankar',
          memberIds: ['user-harish', 'user-rajeeb', 'user-priya', 'user-ananya']
        },
        env.AUTO_PROVISION_USERS
      ));

    console.log('Seed complete:', {
      users: seedUsers.map((u) => u.id),
      directChatHarishId: directChatHarish.chat.id,
      directChatRajeebId: directChatRajeeb.chat.id,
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
