/**
 * Validation Middleware - Zod-based request validation for Fastify
 *
 * CVE-006 Fix: Provides type-safe validation middleware that returns
 * detailed error messages for invalid requests
 */

import { FastifyRequest, FastifyReply } from 'fastify';
import { z, ZodError } from 'zod';
import { logger } from '../utils/logger.js';
import { redactReaderFileUrl } from '../utils/redact-reader-file-url';
import { sendError } from '../utils/response';

/**
 * Creates a validation middleware for Fastify routes
 *
 * @param schema - Zod schema with optional body, params, query, and headers fields
 * @returns Fastify preValidation handler
 */
export function createValidationMiddleware(schema: z.ZodType<any>) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      // Build validation input from request
      const validationInput: any = {};

      if (request.body) {
        validationInput.body = request.body;
      }
      if (request.params) {
        validationInput.params = request.params;
      }
      if (request.query) {
        validationInput.query = request.query;
      }
      if (request.headers) {
        validationInput.headers = request.headers;
      }

      // Validate against schema
      await schema.parseAsync(validationInput);
    } catch (error) {
      if (error instanceof ZodError) {
        // Format Zod errors into user-friendly messages
        const errors = error.issues.map((err) => ({
          field: err.path.join('.'),
          message: err.message,
          code: err.code
        }));

        logger.warn('Validation error', {
          path: redactReaderFileUrl(request.url),
          method: request.method,
          errors
        });

        const [first] = errors;
        sendError(reply, 400, 'Request validation failed', {
          code: 'VALIDATION_ERROR',
          message: first ? `${first.field}: ${first.message}` : undefined,
          violations: errors.map(({ field, message }) => ({ path: field, message }))
        });
        return reply;
      }

      // Re-throw non-Zod errors
      throw error;
    }
  };
}

/**
 * Validates Socket.IO event data against a schema
 *
 * @param schema - Zod schema for the event data
 * @param data - Event data to validate
 * @returns Validation result with parsed data or error
 */
export type SocketValidationResult<T> =
  | { success: true; data: T }
  | { success: false; error: string; details?: any[] };

export type SocketValidationFailure = { success: false; error: string; details?: any[] };

export function isValidationFailure<T>(
  result: SocketValidationResult<T>
): result is SocketValidationFailure {
  return !result.success;
}

export function validateSocketEvent<T>(
  schema: z.ZodType<T>,
  data: unknown
): SocketValidationResult<T> {
  try {
    const parsed = schema.parse(data);
    return { success: true, data: parsed };
  } catch (error) {
    if (error instanceof ZodError) {
      const details = error.issues.map((err) => ({
        field: err.path.join('.'),
        message: err.message,
        code: err.code
      }));

      return {
        success: false,
        error: `Validation failed: ${error.issues[0]?.message /* istanbul ignore next -- ZodError with no issues is structurally impossible */ ?? 'Invalid data'}`,
        details
      };
    }

    return {
      success: false,
      error: 'Validation failed: Unknown error'
    };
  }
}
