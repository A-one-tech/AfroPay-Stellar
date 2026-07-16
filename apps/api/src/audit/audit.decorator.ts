import { SetMetadata } from '@nestjs/common';
import { AuditActionType, AuditSeverity } from './audit.types';

export const AUDIT_METADATA = 'audit:metadata';

export interface AuditMetadata {
  actionType: AuditActionType;
  severity?: AuditSeverity;
  resourceType?: string;
  includeResponse?: boolean;
  includeRequest?: boolean;
}

/**
 * Decorator to mark methods for audit logging
 * Usage:
 * @Audit({
 *   actionType: AuditActionType.LOGIN_ATTEMPT,
 *   severity: AuditSeverity.LOW,
 *   resourceType: 'USER'
 * })
 * async login(@Body() loginDto: LoginDto) { ... }
 */
export const Audit = (metadata: AuditMetadata) => SetMetadata(AUDIT_METADATA, metadata);
