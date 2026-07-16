import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, throwError } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { AuditService } from './audit.service';
import { AUDIT_METADATA, AuditMetadata } from './audit.decorator';
import { AuditActionType, AuditSeverity, AuditContext } from './audit.types';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditService: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const metadata = this.reflector.getAllAndOverride<AuditMetadata | undefined>(AUDIT_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);

    // If no audit metadata, skip
    if (!metadata) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest();
    const auditContext = this.extractAuditContext(request);

    return next.handle().pipe(
      tap(async (response) => {
        await this.auditService.logAudit({
          actionType: metadata.actionType,
          severity: metadata.severity || AuditSeverity.LOW,
          actor: auditContext,
          resource: metadata.resourceType
            ? {
                type: metadata.resourceType,
                details: metadata.includeRequest ? this.sanitizeRequest(request) : undefined,
              }
            : undefined,
          result: {
            success: true,
            code: 'SUCCESS',
            message: 'Operation completed successfully',
          },
          metadata: {
            endpoint: `${request.method} ${request.path}`,
            responseIncluded: metadata.includeResponse,
          },
        });
      }),
      catchError((error) => {
        this.auditService.logAudit({
          actionType: metadata.actionType,
          severity: metadata.severity || AuditSeverity.LOW,
          actor: auditContext,
          resource: metadata.resourceType
            ? {
                type: metadata.resourceType,
                details: metadata.includeRequest ? this.sanitizeRequest(request) : undefined,
              }
            : undefined,
          result: {
            success: false,
            code: 'ERROR',
            message: error?.message || 'Operation failed',
            error: error instanceof Error ? error.message : String(error),
          },
          metadata: {
            endpoint: `${request.method} ${request.path}`,
          },
        });

        return throwError(() => error);
      }),
    );
  }

  private extractAuditContext(request: any): AuditContext {
    const user = request?.user;
    const forwardedFor = request?.headers?.['x-forwarded-for'];
    const ip =
      (typeof forwardedFor === 'string' && forwardedFor.split(',')[0].trim()) ||
      request?.ip ||
      request?.socket?.remoteAddress ||
      'UNKNOWN';

    return {
      userId: user?.userId || user?.sub,
      username: user?.username || user?.email,
      ip,
      userAgent: request?.headers?.['user-agent'],
      requestId: request?.headers?.['x-request-id'],
    };
  }

  private sanitizeRequest(request: any): Record<string, any> {
    const { body, params, query } = request;
    return {
      method: request.method,
      path: request.path,
      body: this.removeSensitiveFields(body),
      params,
      query,
    };
  }

  private removeSensitiveFields(obj: any): any {
    if (!obj || typeof obj !== 'object') {
      return obj;
    }

    const sensitiveFields = [
      'password',
      'token',
      'secret',
      'apiKey',
      'privateKey',
      'securityCode',
    ];
    const result = { ...obj };

    for (const field of sensitiveFields) {
      delete result[field];
    }

    return result;
  }
}
