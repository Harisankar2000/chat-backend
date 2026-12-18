import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { BadRequestError } from '../utils/errors';

export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      next(new BadRequestError('Invalid request body', result.error.flatten()));
      return;
    }
    req.body = result.data as unknown;
    next();
  };
}

export function validateParams<T extends ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      next(new BadRequestError('Invalid route parameters', result.error.flatten()));
      return;
    }
    req.params = result.data as Record<string, string>;
    next();
  };
}

export function validateQuery<T extends ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      next(new BadRequestError('Invalid query parameters', result.error.flatten()));
      return;
    }
    Object.assign(req.query, result.data as Record<string, unknown>);
    next();
  };
}
