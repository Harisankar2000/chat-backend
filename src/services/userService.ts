import type { CreateUserInput, IUserRepository } from '../repositories/interfaces';
import type { User } from '../types/domain';
import { NotFoundError } from '../utils/errors';

export class UserService {
  constructor(private readonly userRepo: IUserRepository) {}

  async createUser(input: CreateUserInput): Promise<User> {
    return this.userRepo.createUser(input);
  }

  async getUser(userId: string): Promise<User> {
    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new NotFoundError(`User ${userId} not found`);
    }
    return user;
  }

  async listUsers(): Promise<User[]> {
    return this.userRepo.listUsers();
  }
}
