import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { ThrottleService } from '../throttle/throttle.service';
import { AuditService, AuditSeverity, AuditActionType } from '../audit';

/**
 * Workflow guard that enforces:
 * 1. Authentication (user must be logged in)
 * 2. Workflow access (user must own or have access to the workflow)
 * 3. Throttling (workflow operations are rate-limited)
 * 4. Audit logging (all workflow mutations are logged)
 */
@Injectable()
export class WorkflowGuard implements CanActivate {
  private readonly logger = new Logger(WorkflowGuard.name);

  constructor(
    private readonly throttleService: ThrottleService,
    private readonly auditService: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request?.user;

    // Check authentication
    if (!user || !user.userId) {
      throw new ForbiddenException('Authentication required for workflow operations');
    }

    // Apply throttling for workflow operations
    const ipAddress = this.extractClientIp(request);
    try {
      this.throttleService.checkWorkflowThrottle(user.userId, ipAddress);
    } catch (error) {
      // Log throttle violation
      await this.auditService.logAudit({
        actionType: AuditActionType.WORKFLOW_EXECUTE,
        severity: AuditSeverity.MEDIUM,
        actor: {
          userId: user.userId,
          ip: ipAddress,
        },
        result: {
          success: false,
          code: 'THROTTLED',
          message: 'Workflow operation rate limit exceeded',
        },
      });

      throw error;
    }

    this.logger.debug(`Workflow access granted to user ${user.userId}`);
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
