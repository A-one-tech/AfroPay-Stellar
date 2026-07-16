# Abuse Protection & Security Implementation

## Overview

This document describes the comprehensive abuse protection, audit logging, and anomaly detection systems implemented in AfroPay-Stellar to strengthen security for authentication, admin, and workflow mutations.

## Architecture

### Components

The abuse protection system consists of three main components:

1. **Audit Logging Module** (`src/audit/`)
   - Immutable audit records for all sensitive operations
   - Actor and request context tracking
   - Anomaly signal emission
   - Configurable persistence to database

2. **Throttle Service** (`src/throttle/`)
   - Sophisticated rate-limiting with exponential backoff
   - Category-based configuration (auth, admin, workflow)
   - Real-time throttle status tracking
   - Configurable limits and windows

3. **Guards & Decorators**
   - `@Throttle()` decorator for route-level throttling
   - `@Audit()` decorator for audit logging
   - `ThrottleGuard` for enforcing rate limits
   - `AdminGuard` for admin operation protection
   - `WorkflowGuard` for workflow operation protection

## Throttling Configuration

### Default Limits

#### Authentication Throttle
- **Window**: 15 minutes
- **Max Attempts**: 5 failed attempts
- **Initial Backoff**: 1 minute
- **Backoff Strategy**: Exponential (doubles each time)

```typescript
const authConfig: ThrottleConfig = {
  enabled: true,
  windowMs: 15 * 60 * 1000,      // 15 minutes
  maxAttempts: 5,                 // Max 5 attempts
  backoffMs: 60 * 1000,          // 1 minute initial backoff
  exponentialBackoff: true,       // Enable exponential backoff
};
```

#### Admin Operation Throttle
- **Window**: 1 minute
- **Max Attempts**: 20 operations
- **Initial Backoff**: 30 seconds
- **Backoff Strategy**: Exponential

```typescript
const adminConfig: ThrottleConfig = {
  enabled: true,
  windowMs: 60 * 1000,            // 1 minute
  maxAttempts: 20,                // Max 20 operations
  backoffMs: 30 * 1000,          // 30 seconds initial backoff
  exponentialBackoff: true,
};
```

#### Workflow Throttle
- **Window**: 1 minute
- **Max Attempts**: 50 executions
- **Initial Backoff**: 5 seconds
- **Backoff Strategy**: Linear (no exponential backoff)

```typescript
const workflowConfig: ThrottleConfig = {
  enabled: true,
  windowMs: 60 * 1000,            // 1 minute
  maxAttempts: 50,                // Max 50 operations
  backoffMs: 5 * 1000,           // 5 seconds backoff
  exponentialBackoff: false,      // Linear backoff
};
```

### Exponential Backoff Calculation

When exponential backoff is enabled:

```
backoff_ms = backoffMs * (2 ^ exponent)
```

Example with auth throttle (backoffMs = 60000):
- 1st breach: 60 seconds (2^0 = 1)
- 2nd breach: 120 seconds (2^1 = 2)
- 3rd breach: 240 seconds (2^2 = 4)
- 4th breach: 480 seconds (2^3 = 8)
- 5th breach: 960 seconds (2^4 = 16) → capped at 5, max 32x

**Maximum backoff capped at exponent 5 = 32x (2,048 seconds ≈ 34 minutes)**

## Audit Logging

### Audit Entry Structure

```typescript
interface AuditEntry {
  id?: string;
  timestamp: Date;
  actionType: AuditActionType;
  severity: AuditSeverity;
  actor: {
    userId?: string;
    username?: string;
    ip?: string;
    userAgent?: string;
    requestId?: string;
  };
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
  immutable: boolean;  // Always true - cannot be modified
}
```

### Tracked Action Types

#### Authentication Events
- `LOGIN_ATTEMPT` - Login attempt made
- `LOGIN_SUCCESS` - Successful login
- `LOGIN_FAILURE` - Failed login
- `LOGOUT` - User logout
- `REGISTER` - User registration

#### Admin Operations
- `ADMIN_CREATE` - Create admin resource
- `ADMIN_UPDATE` - Update admin resource
- `ADMIN_DELETE` - Delete admin resource
- `ADMIN_GRANT_ROLE` - Grant user role
- `ADMIN_REVOKE_ROLE` - Revoke user role

#### Workflow Operations
- `WORKFLOW_CREATE` - Create workflow
- `WORKFLOW_UPDATE` - Update workflow
- `WORKFLOW_DELETE` - Delete workflow
- `WORKFLOW_EXECUTE` - Execute workflow

### Severity Levels

- `LOW` - Non-sensitive operations (successful login)
- `MEDIUM` - Administrative operations (role changes)
- `HIGH` - Failed auth attempts, unauthorized access
- `CRITICAL` - Privilege escalation attempts, system compromise

## Anomaly Detection

### Anomaly Types

The system detects and signals the following anomalies:

1. **HIGH_FREQUENCY_ATTEMPTS**
   - Multiple rapid attempts within time window
   - Threshold: Configurable per category

2. **RATE_LIMIT_EXCEEDED**
   - Operation rate limit exceeded
   - Indicates abuse attempt or misconfiguration

3. **FAILED_LOGIN_SPIKE**
   - Multiple failed login attempts
   - Threshold: 5 failed attempts in 5 minutes

4. **ADMIN_ACTION_SPIKE**
   - Rapid admin operations
   - Threshold: 10+ admin operations in 1 minute

5. **WORKFLOW_EXECUTION_SPIKE**
   - Rapid workflow executions
   - Threshold: 20+ executions in 1 minute

6. **PRIVILEGE_ESCALATION_ATTEMPT**
   - Non-admin user attempting admin operations
   - Severity: CRITICAL

7. **UNUSUAL_LOCATION** (Future)
   - Login from new geographic location
   - Requires IP geolocation

8. **UNUSUAL_USER_AGENT** (Future)
   - Login from new browser/device
   - Requires user agent tracking

9. **IMPOSSIBLE_TRAVEL** (Future)
   - Logins from geographically impossible locations
   - Requires location and time tracking

10. **CONCURRENT_SESSIONS** (Future)
    - Multiple concurrent sessions detected
    - Possible account compromise

## Integration Examples

### Using Audit Decorator

```typescript
import { Audit, AuditActionType, AuditSeverity } from '../audit';

@Post('create-resource')
@Audit({
  actionType: AuditActionType.ADMIN_CREATE,
  severity: AuditSeverity.MEDIUM,
  resourceType: 'RESOURCE',
  includeRequest: true,
})
async createResource(@Body() dto: CreateResourceDto) {
  // Logic here
}
```

### Using Throttle Decorator

```typescript
import { Throttle, ThrottleGuard } from '../throttle';

@Post('login')
@UseGuards(ThrottleGuard)
@Throttle({ category: 'auth' })
async login(@Body() loginDto: LoginDto) {
  // Logic here
}
```

### Using Admin Guard

```typescript
import { AdminGuard } from '../guards';

@Post('admin-operation')
@UseGuards(AdminGuard)
async adminOperation(@Body() dto: AdminOperationDto) {
  // Logic here - only accessible to users with ADMIN role
}
```

### Using Workflow Guard

```typescript
import { WorkflowGuard } from '../guards';

@Post('workflows/:id/execute')
@UseGuards(WorkflowGuard)
async executeWorkflow(@Param('id') workflowId: string) {
  // Logic here - subject to workflow throttling
}
```

## Environment Configuration

### Rate Limit Overrides

You can override default throttle limits via environment variables:

```bash
# Auth throttle (e.g., allow only 3 login attempts in 10 minutes)
AUTH_THROTTLE_MAX_ATTEMPTS=3
AUTH_THROTTLE_WINDOW_MS=600000
AUTH_THROTTLE_BACKOFF_MS=120000

# Admin throttle (e.g., max 30 admin ops per minute)
ADMIN_THROTTLE_MAX_ATTEMPTS=30
ADMIN_THROTTLE_WINDOW_MS=60000
ADMIN_THROTTLE_BACKOFF_MS=30000

# Workflow throttle
WORKFLOW_THROTTLE_MAX_ATTEMPTS=100
WORKFLOW_THROTTLE_WINDOW_MS=60000
WORKFLOW_THROTTLE_BACKOFF_MS=5000
```

### Audit Configuration

```bash
# Enable/disable audit logging
AUDIT_ENABLED=true
AUDIT_PERSIST_TO_DB=true

# Anomaly detection thresholds
ANOMALY_FAILED_LOGIN_THRESHOLD=5
ANOMALY_ADMIN_ACTIONS_PER_MINUTE=10
ANOMALY_WORKFLOW_EXECUTIONS_PER_MINUTE=20
ANOMALY_RATE_LIMIT_EXCEEDED_COUNT=3
```

## HTTP Response Headers

The throttle and rate-limit services set standard HTTP headers:

### Throttle Response (429 Too Many Requests)

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 60
X-Throttle-Remaining: 0
X-Throttle-Reset: 2024-07-16T15:45:00.000Z

{
  "code": "THROTTLED",
  "message": "Too many auth requests. Please retry after 60 seconds.",
  "retryAfterSeconds": 60,
  "limit": 5,
  "window": 900000
}
```

### Backoff Response (429 Too Many Requests)

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 120
X-Throttle-Remaining: 0
X-Throttle-Reset: 2024-07-16T15:47:00.000Z

{
  "code": "THROTTLED_BACKOFF",
  "message": "Too many requests. Please wait before retrying.",
  "retryAfterSeconds": 120,
  "backoffActive": true
}
```

### Success Response

```http
HTTP/1.1 200 OK
X-Throttle-Remaining: 3
X-Throttle-Reset: 2024-07-16T15:45:00.000Z

{
  "access_token": "...",
  "refresh_token": "...",
  "token_type": "Bearer",
  "expires_in": "15m"
}
```

## Testing

### Running Abuse Protection Tests

```bash
# Run all E2E tests including RBAC tests
npm run test:e2e

# Run only RBAC tests
npm run test:e2e -- --testNamePattern="RBAC"

# Run with verbose output
npm run test:e2e -- --verbose
```

### Test Coverage

The `rbac.e2e-spec.ts` test suite covers:

1. **Authentication Throttling**
   - Normal login flow
   - Multiple failed attempts
   - Throttle enforcement
   - Spike detection

2. **Admin Operations**
   - Authorization verification
   - Operation logging
   - Privilege escalation detection

3. **Workflow Operations**
   - Throttle enforcement
   - Operation logging

4. **Audit Logging**
   - Immutable records
   - Actor tracking
   - Context preservation

5. **Anomaly Detection**
   - Rate limit anomalies
   - Login spike detection
   - Admin action anomalies

6. **Integration**
   - Combined throttle, audit, and anomaly workflows
   - Configuration management

## Monitoring & Analytics

### Accessing Audit Logs

```typescript
// Get all audit logs
const logs = auditService.getAllAuditLogs();

// Get logs for specific user
const userLogs = auditService.getAuditLogsForUser(userId);

// Get recent anomalies (last 60 seconds)
const anomalies = auditService.getRecentAnomalies(60000);
```

### Throttle Status

```typescript
// Check throttle status for a user
const status = throttleService.getThrottleStatus('auth', `${userId}:${ipAddress}`);

// Output:
{
  throttled: false,
  attempts: 3,
  limit: 5,
  resetAt: Date,
  backoffActive: false,
  backoffUntil: null,
  backoffExponent: 0
}
```

### Configuration Query

```typescript
// Get current throttle configuration
const config = throttleService.getConfig('auth');

// Update configuration dynamically
throttleService.updateConfig('auth', {
  maxAttempts: 3,
  windowMs: 600000,
  backoffMs: 120000,
});
```

## Security Considerations

### Immutable Audit Records

All audit records are created with `immutable: true` flag. This prevents accidental or malicious modification after creation. In production, audit logs should be stored in write-once storage or database with row-level security policies preventing updates/deletes.

### Sensitive Data Filtering

Audit interceptors automatically remove sensitive fields from logged requests:
- `password`
- `token`
- `secret`
- `apiKey`
- `privateKey`
- `securityCode`

### IP-Based Throttling

Throttle buckets are keyed by both user ID and IP address:
```
key = "${userId}:${ipAddress}"
```

This allows detection of:
- Same user from multiple IPs (account compromise)
- Multiple users from same IP (botnet/proxy abuse)

### Rate Limit Headers

Always respect `Retry-After` header before making next request:
- Indicates seconds to wait before retry
- Set for all 429 responses
- Clients should implement exponential backoff

## Troubleshooting

### Issue: Users getting throttled too quickly

**Solution**: Adjust throttle configuration

```typescript
throttleService.updateConfig('auth', {
  maxAttempts: 10,      // Increase from 5
  windowMs: 30 * 60 * 1000,  // Extend to 30 minutes
  backoffMs: 30 * 1000,  // Reduce backoff to 30 seconds
});
```

### Issue: Anomalies not being detected

**Check**:
1. Anomaly detection is enabled in config
2. Threshold values are appropriate
3. Sufficient audit logs exist (5+ for failed logins)

### Issue: Audit logs not persisting to database

**Check**:
1. `AUDIT_PERSIST_TO_DB` is true
2. Prisma migration has created `AuditLog` table
3. Database connection is active

## Prisma Migration

Required database schema (run prisma migration):

```sql
CREATE TABLE IF NOT EXISTS "AuditLog" (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    timestamp TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actionType" VARCHAR(255) NOT NULL,
    severity VARCHAR(50) NOT NULL,
    actor JSONB NOT NULL,
    resource JSONB,
    result JSONB NOT NULL,
    metadata JSONB,
    immutable BOOLEAN NOT NULL DEFAULT true,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Create indexes for efficient querying
CREATE INDEX idx_audit_timestamp ON "AuditLog"(timestamp DESC);
CREATE INDEX idx_audit_action_type ON "AuditLog"("actionType");
CREATE INDEX idx_audit_actor_user_id ON "AuditLog" USING GIN (actor);
```

## Future Enhancements

1. **Geographic Anomaly Detection**
   - Track login locations via IP geolocation
   - Detect impossible travel
   - Alert on new locations

2. **Device Fingerprinting**
   - Track browser/device user agents
   - Detect new devices
   - Require verification on new devices

3. **Concurrent Session Limits**
   - Limit max concurrent sessions per user
   - Force logout on anomalous concurrent logins
   - Prevent credential sharing

4. **Risk Scoring**
   - Calculate risk score for each operation
   - Implement adaptive authentication based on risk
   - Require 2FA for high-risk operations

5. **Alert Integration**
   - Send alerts for critical anomalies
   - Integrate with Slack/email notifications
   - Real-time security dashboard

6. **Machine Learning**
   - Train model on normal user behavior
   - Detect statistical anomalies
   - Reduce false positives

## Additional Resources

- [OWASP Rate Limiting](https://cheatsheetseries.owasp.org/cheatsheets/Throttling_and_Rate_Limiting.html)
- [Audit Logging Best Practices](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [NestJS Authentication](https://docs.nestjs.com/techniques/authentication)
- [NestJS Authorization](https://docs.nestjs.com/techniques/authentication#authorization)
