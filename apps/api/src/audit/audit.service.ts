import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  AuditEntry,
  AuditActionType,
  AuditSeverity,
  AuditContext,
  AnomalySignal,
} from './audit.types';

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  private readonly auditLogs: AuditEntry[] = [];
  private readonly anomalySignals: Map<string, AnomalySignal[]> = new Map();

  constructor(private readonly prismaService: PrismaService) {}

  /**
   * Log an audit entry for a sensitive operation
   */
  async logAudit(entry: Omit<AuditEntry, 'timestamp' | 'immutable'>): Promise<AuditEntry> {
    const auditEntry: AuditEntry = {
      ...entry,
      timestamp: new Date(),
      immutable: true, // Immutable audit records
    };

    // Store in memory cache
    this.auditLogs.push(auditEntry);

    // Persist to database if enabled
    try {
      // Using raw query to ensure immutability
      const result = await this.prismaService.$executeRaw`
        INSERT INTO "AuditLog" 
        (id, "timestamp", "actionType", severity, actor, resource, result, metadata, immutable)
        VALUES (
          gen_random_uuid(),
          ${auditEntry.timestamp},
          ${entry.actionType},
          ${entry.severity},
          ${JSON.stringify(entry.actor)},
          ${entry.resource ? JSON.stringify(entry.resource) : null},
          ${JSON.stringify(entry.result)},
          ${entry.metadata ? JSON.stringify(entry.metadata) : null},
          true
        )
      `;

      this.logger.debug(`Audit logged: ${entry.actionType} by ${entry.actor?.userId || 'SYSTEM'}`);
    } catch (error) {
      this.logger.error(`Failed to persist audit entry: ${error instanceof Error ? error.message : String(error)}`);
      // Continue anyway - in-memory log is maintained
    }

    return auditEntry;
  }

  /**
   * Record a failed login attempt and check for anomalies
   */
  async recordLoginAttempt(
    username: string,
    success: boolean,
    context: AuditContext,
  ): Promise<void> {
    const actionType = success ? AuditActionType.LOGIN_SUCCESS : AuditActionType.LOGIN_FAILURE;
    const severity = success ? AuditSeverity.LOW : AuditSeverity.MEDIUM;

    await this.logAudit({
      actionType,
      severity,
      actor: { username, ...context },
      result: {
        success,
        code: success ? 'LOGIN_SUCCESS' : 'LOGIN_FAILED',
        message: success ? 'Login successful' : 'Login failed',
      },
    });

    // Check for failed login spike
    if (!success) {
      this.checkFailedLoginSpike(username, context);
    }
  }

  /**
   * Record admin action
   */
  async recordAdminAction(
    actionType: AuditActionType,
    userId: string,
    resource: { type: string; id?: string; details?: Record<string, any> },
    result: { success: boolean; code?: string; message?: string; error?: string },
    context: AuditContext,
  ): Promise<void> {
    await this.logAudit({
      actionType,
      severity: result.success ? AuditSeverity.MEDIUM : AuditSeverity.HIGH,
      actor: { userId, ...context },
      resource,
      result,
      metadata: {
        isAdminAction: true,
      },
    });

    // Check for admin action spike
    if (result.success) {
      this.checkAdminActionSpike(userId, context);
    }
  }

  /**
   * Record workflow execution
   */
  async recordWorkflowExecution(
    actionType: AuditActionType,
    userId: string,
    workflowId: string,
    result: { success: boolean; code?: string; message?: string; error?: string },
    context: AuditContext,
  ): Promise<void> {
    await this.logAudit({
      actionType,
      severity: AuditSeverity.MEDIUM,
      actor: { userId, ...context },
      resource: {
        type: 'WORKFLOW',
        id: workflowId,
      },
      result,
      metadata: {
        isWorkflowAction: true,
      },
    });

    // Check for workflow execution spike
    if (result.success) {
      this.checkWorkflowExecutionSpike(userId, context);
    }
  }

  /**
   * Emit an anomaly signal
   */
  recordAnomalySignal(signal: Omit<AnomalySignal, 'timestamp'>): void {
    const anomalySignal: AnomalySignal = {
      ...signal,
      timestamp: new Date(),
    };

    const signalKey = `${signal.type}:${signal.metadata?.userId || 'SYSTEM'}`;
    const signals = this.anomalySignals.get(signalKey) || [];
    signals.push(anomalySignal);

    // Keep only last 1000 signals per key
    if (signals.length > 1000) {
      signals.shift();
    }

    this.anomalySignals.set(signalKey, signals);

    this.logger.warn(`Anomaly detected: ${signal.type} - ${signal.description}`, {
      severity: signal.severity,
      metadata: signal.metadata,
    });
  }

  /**
   * Get audit logs for a user
   */
  getAuditLogsForUser(userId: string, limit: number = 100): AuditEntry[] {
    return this.auditLogs
      .filter((log) => log.actor?.userId === userId)
      .slice(-limit)
      .reverse();
  }

  /**
   * Get recent anomaly signals
   */
  getRecentAnomalies(timeWindowMs: number = 60000, limit: number = 50): AnomalySignal[] {
    const now = new Date();
    const anomalies: AnomalySignal[] = [];

    for (const signals of this.anomalySignals.values()) {
      for (const signal of signals) {
        if (now.getTime() - signal.timestamp.getTime() <= timeWindowMs) {
          anomalies.push(signal);
        }
      }
    }

    return anomalies.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime()).slice(0, limit);
  }

  /**
   * Check for failed login spike
   */
  private checkFailedLoginSpike(username: string, context: AuditContext): void {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const recentFailedLogins = this.auditLogs.filter(
      (log) =>
        log.actor?.username === username &&
        log.actionType === AuditActionType.LOGIN_FAILURE &&
        log.timestamp > fiveMinutesAgo,
    );

    if (recentFailedLogins.length >= 5) {
      this.recordAnomalySignal({
        type: 'FAILED_LOGIN_SPIKE',
        severity: AuditSeverity.HIGH,
        description: `${recentFailedLogins.length} failed login attempts for user ${username} in the last 5 minutes`,
        metadata: {
          username,
          ip: context.ip,
          attemptCount: recentFailedLogins.length,
        },
      });
    }
  }

  /**
   * Check for admin action spike
   */
  private checkAdminActionSpike(userId: string, context: AuditContext): void {
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000);
    const adminActions = this.auditLogs.filter(
      (log) =>
        log.actor?.userId === userId &&
        [AuditActionType.ADMIN_CREATE, AuditActionType.ADMIN_UPDATE, AuditActionType.ADMIN_DELETE].includes(
          log.actionType,
        ) &&
        log.timestamp > oneMinuteAgo,
    );

    if (adminActions.length >= 10) {
      this.recordAnomalySignal({
        type: 'ADMIN_ACTION_SPIKE',
        severity: AuditSeverity.HIGH,
        description: `${adminActions.length} admin actions by user ${userId} in the last minute`,
        metadata: {
          userId,
          ip: context.ip,
          actionCount: adminActions.length,
        },
      });
    }
  }

  /**
   * Check for workflow execution spike
   */
  private checkWorkflowExecutionSpike(userId: string, context: AuditContext): void {
    const oneMinuteAgo = new Date(Date.now() - 60 * 1000);
    const workflowActions = this.auditLogs.filter(
      (log) =>
        log.actor?.userId === userId &&
        [
          AuditActionType.WORKFLOW_CREATE,
          AuditActionType.WORKFLOW_UPDATE,
          AuditActionType.WORKFLOW_DELETE,
          AuditActionType.WORKFLOW_EXECUTE,
        ].includes(log.actionType) &&
        log.timestamp > oneMinuteAgo,
    );

    if (workflowActions.length >= 20) {
      this.recordAnomalySignal({
        type: 'WORKFLOW_EXECUTION_SPIKE',
        severity: AuditSeverity.HIGH,
        description: `${workflowActions.length} workflow actions by user ${userId} in the last minute`,
        metadata: {
          userId,
          ip: context.ip,
          actionCount: workflowActions.length,
        },
      });
    }
  }

  /**
   * Clear in-memory logs (for testing)
   */
  clearLogs(): void {
    this.auditLogs.length = 0;
    this.anomalySignals.clear();
  }

  /**
   * Get all audit logs (for testing/analytics)
   */
  getAllAuditLogs(limit: number = 1000): AuditEntry[] {
    return this.auditLogs.slice(-limit);
  }
}
