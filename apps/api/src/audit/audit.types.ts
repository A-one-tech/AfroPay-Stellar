/**
 * Audit logging types for tracking sensitive operations
 */

export enum AuditActionType {
  // Authentication events
  LOGIN_ATTEMPT = 'LOGIN_ATTEMPT',
  LOGIN_SUCCESS = 'LOGIN_SUCCESS',
  LOGIN_FAILURE = 'LOGIN_FAILURE',
  LOGOUT = 'LOGOUT',
  REGISTER = 'REGISTER',

  // Admin operations
  ADMIN_CREATE = 'ADMIN_CREATE',
  ADMIN_UPDATE = 'ADMIN_UPDATE',
  ADMIN_DELETE = 'ADMIN_DELETE',
  ADMIN_GRANT_ROLE = 'ADMIN_GRANT_ROLE',
  ADMIN_REVOKE_ROLE = 'ADMIN_REVOKE_ROLE',

  // Workflow mutations
  WORKFLOW_CREATE = 'WORKFLOW_CREATE',
  WORKFLOW_UPDATE = 'WORKFLOW_UPDATE',
  WORKFLOW_DELETE = 'WORKFLOW_DELETE',
  WORKFLOW_EXECUTE = 'WORKFLOW_EXECUTE',

  // Other sensitive operations
  DATA_EXPORT = 'DATA_EXPORT',
  CONFIG_CHANGE = 'CONFIG_CHANGE',
  SECURITY_EVENT = 'SECURITY_EVENT',
}

export enum AuditSeverity {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL',
}

export interface AuditContext {
  userId?: string;
  username?: string;
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export interface AuditEntry {
  id?: string;
  timestamp: Date;
  actionType: AuditActionType;
  severity: AuditSeverity;
  actor: AuditContext;
  resource?: {
    type: string;
    id?: string;
    details?: Record<string, any>;
  };
  result: {
    success: boolean;
    code?: string;
    message?: string;
    error?: string;
  };
  metadata?: Record<string, any>;
  immutable: boolean;
}

export interface AnomalySignal {
  type:
    | 'HIGH_FREQUENCY_ATTEMPTS'
    | 'RATE_LIMIT_EXCEEDED'
    | 'FAILED_LOGIN_SPIKE'
    | 'ADMIN_ACTION_SPIKE'
    | 'WORKFLOW_EXECUTION_SPIKE'
    | 'UNUSUAL_LOCATION'
    | 'UNUSUAL_USER_AGENT'
    | 'IMPOSSIBLE_TRAVEL'
    | 'CONCURRENT_SESSIONS'
    | 'PRIVILEGE_ESCALATION_ATTEMPT';
  severity: AuditSeverity;
  timestamp: Date;
  description: string;
  metadata?: Record<string, any>;
  triggeredBy?: AuditEntry;
}

export interface ThrottleConfig {
  enabled: boolean;
  windowMs: number;
  maxAttempts: number;
  backoffMs: number;
  exponentialBackoff: boolean;
}

export interface AbuseProtectionConfig {
  enabled: boolean;
  throttling: ThrottleConfig;
  auditLogging: {
    enabled: boolean;
    persistToDb: boolean;
  };
  anomalyDetection: {
    enabled: boolean;
    thresholds: {
      failedLoginAttempts: number;
      adminActionsPerMinute: number;
      workflowExecutionsPerMinute: number;
      rateLimitExceededCount: number;
    };
  };
}
