import {
  CanActivate,
  ExecutionContext,
  Injectable,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottleService } from './throttle.service';
import { THROTTLE_METADATA, ThrottleMetadata } from './throttle.decorator';

@Injectable()
export class ThrottleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly throttleService: ThrottleService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const metadata = this.reflector.getAllAndOverride<ThrottleMetadata | undefined>(THROTTLE_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!metadata) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const response = context.switchToHttp().getResponse();
    const user = request?.user;

    // Extract client information
    const userId = user?.userId || user?.sub || 'anonymous';
    const ipAddress = this.extractClientIp(request);

    // Perform throttle check
    try {
      const result = this.throttleService.checkThrottle(
        metadata.category,
        `${userId}:${ipAddress}`,
        metadata.config,
      );

      // Set headers for client
      response?.setHeader?.('X-Throttle-Remaining', String(result.remaining));
      response?.setHeader?.('X-Throttle-Reset', result.resetAt.toISOString());

      return true;
    } catch (error) {
      if (error instanceof HttpException) {
        // Add headers to throttle response
        const exception = error;
        const status = error.getStatus();

        if (status === HttpStatus.TOO_MANY_REQUESTS) {
          const response_obj = error.getResponse() as Record<string, any>;
          response?.setHeader?.('Retry-After', String(response_obj.retryAfterSeconds || 60));
        }

        throw error;
      }

      throw new HttpException('Throttle check failed', HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  private extractClientIp(request: any): string {
    const forwardedFor = request?.headers?.['x-forwarded-for'];
    if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
      return forwardedFor.split(',')[0].trim();
    }

    return request?.ip || request?.socket?.remoteAddress || 'unknown';
  }
}
