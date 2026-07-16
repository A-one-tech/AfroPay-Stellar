import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ThrottleService } from '../throttle/throttle.service';
import { AuditService, AuditSeverity, AuditActionType } from '../audit';

/**
 * Admin guard that enforces:
 * 1. Authentication (user must be logged in)
 * 2. Authorization (user must have admin role)
 * 3. Throttling (admin operations are rate-limited)
 * 4. Audit logging (all admin mutations are logged)
 */
@Injectable()
export class AdminGuard implements CanActivate {
  private readonly logger = new Logger(AdminGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly throttleService: ThrottleService,
    private readonly auditService: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request?.user;

    // Check authentication
    if (!user || !user.userId) {
      throw new ForbiddenException('Authentication required for admin operations');
    }

    // Check admin role
    const isAdmin = user.roles?.includes('ADMIN') || user.role === 'ADMIN';
    if (!isAdmin) {
      // Log unauthorized admin access attempt
      await this.auditService.logAudit({
        actionType: AuditActionType.ADMIN_CREATE,
        severity: AuditSeverity.HIGH,
        actor: {
          userId: user.userId,
          ip: this.extractClientIp(request),
        },
        result: {
          success: false,
          code: 'FORBIDDEN',
          message: 'User does not have admin privileges',
        },
      });

      // Signal anomaly
      this.auditService.recordAnomalySignal({
        type: 'PRIVILEGE_ESCALATION_ATTEMPT',
        severity: AuditSeverity.CRITICAL,
        description: `User ${user.userId} attempted admin operation without proper role`,
        metadata: {
          userId: user.userId,
          ip: this.extractClientIp(request),
          operation: `${request.method} ${request.path}`,
        },
      });

      throw new ForbiddenException('Admin privileges required');
    }

    // Apply throttling
    const ipAddress = this.extractClientIp(request);
    try {
      this.throttleService.checkAdminThrottle(user.userId, ipAddress);
    } catch (error) {
      // Log throttle violation
      await this.auditService.logAudit({
        actionType: AuditActionType.ADMIN_CREATE,
        severity: AuditSeverity.HIGH,
        actor: {
          userId: user.userId,
          ip: ipAddress,
        },
        result: {
          success: false,
          code: 'THROTTLED',
          message: 'Admin operation rate limit exceeded',
        },
      });

      throw error;
    }

    this.logger.debug(`Admin access granted to user ${user.userId}`);
    return true;
  }

  private extractClientIp(request: any): string {
    const forwardedFor = request?.headers?.['x-forwarded-for'];
    if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
      return forwardedFor.split(',')[0].trim();
    }

    return request?.ip || request?.socket?.remoteAddress || 'unknown';
  }
}
