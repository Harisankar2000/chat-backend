import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type { SqlQueryable } from '../../db/pool';
import type { User } from '../../types/domain';
import { ConflictError } from '../../utils/errors';
import type { CreateUserInput, IUserRepository } from '../interfaces';

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  created_at: Date;
}

function mapUserRow(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at
  };
}

export async function ensureUsersExistWithClient(
  db: SqlQueryable,
  userIds: string[]
): Promise<void> {
  const uniqueIds = [...new Set(userIds)];
  for (const userId of uniqueIds) {
    const existing = await db.query<{ id: string }>(
      'SELECT id FROM users WHERE id = $1',
      [userId]
    );
    if (existing.rows.length > 0) {
      continue;
    }

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO users (id, username, display_name)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [userId, userId, userId]
    );

    if (inserted.rows.length === 0) {
      // Fallback in case another user already claimed the same lowercase username
      const checkAgain = await db.query<{ id: string }>(
        'SELECT id FROM users WHERE id = $1',
        [userId]
      );
      if (checkAgain.rows.length === 0) {
        const suffix = crypto.randomUUID().slice(0, 6);
        await db.query(
          `INSERT INTO users (id, username, display_name)
           VALUES ($1, $2, $3)
           ON CONFLICT (id) DO NOTHING`,
          [userId, `${userId}_${suffix}`, userId]
        );
      }
    }
  }
}

export class PostgresUserRepository implements IUserRepository {
  constructor(private readonly pool: Pool) {}

  async createUser(input: CreateUserInput): Promise<User> {
    const id = input.id ?? crypto.randomUUID();
    try {
      const result = await this.pool.query<UserRow>(
        `INSERT INTO users (id, username, display_name)
         VALUES ($1, $2, $3)
         RETURNING id, username, display_name, created_at`,
        [id, input.username, input.displayName]
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error('Failed to insert user');
      }
      return mapUserRow(row);
    } catch (err: unknown) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        err.code === '23505'
      ) {
        throw new ConflictError('User with this ID or username already exists');
      }
      throw err;
    }
  }

  async findById(userId: string): Promise<User | null> {
    const result = await this.pool.query<UserRow>(
      `SELECT id, username, display_name, created_at
       FROM users
       WHERE id = $1`,
      [userId]
    );
    const row = result.rows[0];
    return row ? mapUserRow(row) : null;
  }

  async listUsers(): Promise<User[]> {
    const result = await this.pool.query<UserRow>(
      `SELECT id, username, display_name, created_at
       FROM users
       ORDER BY created_at ASC`
    );
    return result.rows.map(mapUserRow);
  }

  async ensureUsersExist(userIds: string[]): Promise<void> {
    await ensureUsersExistWithClient(this.pool, userIds);
  }
}
