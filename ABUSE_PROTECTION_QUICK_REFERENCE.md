# Abuse Protection - Quick Reference

## 🚀 Quick Start (5 minutes)

### 1. Import in AppModule
```typescript
import { ThrottleModule } from './throttle';
import { AuditModule } from './audit';

@Module({
  imports: [ThrottleModule, AuditModule, AuthModule, ...],
})
export class AppModule {}
```

### 2. Add to Auth Routes (Already Done ✓)
```typescript
@Post('login')
@UseGuards(ThrottleGuard)
@Throttle({ category: 'auth' })
@Audit({ actionType: AuditActionType.LOGIN_ATTEMPT })
async login(@Body() loginDto: LoginDto) { ... }
```

### 3. Add to Admin Routes
```typescript
@Post('users')
@UseGuards(AdminGuard)
@Audit({ actionType: AuditActionType.ADMIN_CREATE })
async createUser(@Body() dto: CreateUserDto) { ... }
```

### 4. Add to Workflow Routes
```typescript
@Post('workflows/:id/execute')
@UseGuards(WorkflowGuard)
@Audit({ actionType: AuditActionType.WORKFLOW_EXECUTE })
async executeWorkflow(@Param('id') id: string) { ... }
```

### 5. Configure .env
```bash
AUTH_THROTTLE_MAX_ATTEMPTS=5
ADMIN_THROTTLE_MAX_ATTEMPTS=20
AUDIT_ENABLED=true
```

## 🎯 Default Throttle Limits

| Category | Limit | Window | Backoff | Strategy |
|----------|-------|--------|---------|----------|
| auth | 5 | 15 min | 1 min | exponential |
| admin | 20 | 1 min | 30 sec | exponential |
| workflow | 50 | 1 min | 5 sec | linear |

## 🔍 Monitoring

### Get Audit Logs
```typescript
const logs = auditService.getAllAuditLogs(100);
const userLogs = auditService.getAuditLogsForUser(userId);
```

### Get Anomalies
```typescript
const anomalies = auditService.getRecentAnomalies(60000, 50); // Last 60s, max 50
```

### Get Throttle Status
```typescript
const status = throttleService.getThrottleStatus('auth', `${userId}:${ip}`);
// { throttled, attempts, limit, resetAt, backoffActive, backoffUntil }
```

## 📊 Anomaly Types

- `FAILED_LOGIN_SPIKE` - 5+ failures in 5 minutes
- `ADMIN_ACTION_SPIKE` - 10+ admin ops in 1 minute
- `WORKFLOW_EXECUTION_SPIKE` - 20+ executions in 1 minute
- `RATE_LIMIT_EXCEEDED` - Throttle limit breached
- `PRIVILEGE_ESCALATION_ATTEMPT` - Non-admin trying admin op

## 🛡️ Action Types

### Authentication
- `LOGIN_ATTEMPT`, `LOGIN_SUCCESS`, `LOGIN_FAILURE`, `LOGOUT`, `REGISTER`

### Admin
- `ADMIN_CREATE`, `ADMIN_UPDATE`, `ADMIN_DELETE`, `ADMIN_GRANT_ROLE`, `ADMIN_REVOKE_ROLE`

### Workflow
- `WORKFLOW_CREATE`, `WORKFLOW_UPDATE`, `WORKFLOW_DELETE`, `WORKFLOW_EXECUTE`

## 🚨 HTTP Response Codes

| Scenario | Code | Header |
|----------|------|--------|
| Allowed | 200 | `X-Throttle-Remaining: 3` |
| Throttled | 429 | `Retry-After: 60` |
| Backoff Active | 429 | `Retry-After: 120` |
| Unauthorized | 403 | Admin guard rejection |

## 📝 Decorator Usage

### @Throttle()
```typescript
@Throttle({ 
  category: 'auth' // or 'admin', 'workflow'
})
```

### @Audit()
```typescript
@Audit({
  actionType: AuditActionType.LOGIN_ATTEMPT,
  severity: AuditSeverity.LOW,
  resourceType: 'USER',
  includeRequest: true,
})
```

## 🔐 Guards

### ThrottleGuard
- Enforces rate limits
- Returns 429 if exceeded
- Sets Retry-After header

### AdminGuard
- Requires ADMIN role
- Applies admin throttle
- Detects privilege escalation

### WorkflowGuard
- Requires authentication
- Applies workflow throttle
- Logs operations

## 🧪 Run Tests

```bash
# Unit tests
npm test -- audit.service.spec.ts
npm test -- throttle.service.spec.ts

# E2E tests
npm run test:e2e -- --testNamePattern="RBAC"

# All tests
npm test && npm run test:e2e
```

## ⚙️ Configuration

### Via Decorator
```typescript
@Throttle({
  category: 'auth',
  config: {
    maxAttempts: 3,
    windowMs: 600000,
    backoffMs: 120000,
    exponentialBackoff: true,
  }
})
```

### Via Environment
```bash
AUTH_THROTTLE_MAX_ATTEMPTS=3
AUTH_THROTTLE_WINDOW_MS=600000
AUTH_THROTTLE_BACKOFF_MS=120000
```

### Via Code
```typescript
throttleService.updateConfig('auth', {
  maxAttempts: 3,
  windowMs: 600000,
});
```

## 📚 Documentation

- **Technical Guide**: `docs/ABUSE_PROTECTION_SECURITY.md`
- **Configuration Guide**: `docs/ABUSE_PROTECTION_CONFIG.md`
- **Implementation Details**: `ABUSE_PROTECTION_IMPLEMENTATION.md`
- **E2E Tests**: `test/e2e/rbac.e2e-spec.ts`

## 🐛 Troubleshooting

### "429 Too Many Requests"
- Check `Retry-After` header
- Wait before retrying
- Increase limits if legitimate traffic

### Users Getting Throttled
```typescript
throttleService.updateConfig('auth', {
  maxAttempts: 10,
  windowMs: 30 * 60 * 1000,
});
```

### Audit Logs Not Persisting
1. Check `AUDIT_PERSIST_TO_DB=true`
2. Run Prisma migration
3. Verify database connection

## 💡 Tips

1. **Exponential Backoff**: Increases penalty each breach (1m → 2m → 4m → 8m → 16m)
2. **IP Tracking**: Throttling uses both user ID and IP address
3. **Immutable Records**: All audit entries cannot be modified
4. **Sensitive Fields**: Automatically filtered (password, token, secret, apiKey)
5. **Distributed**: Consider Redis for multi-instance deployments

## 📞 Files Modified/Created

**Created:**
- `src/audit/*` - Complete audit logging module
- `src/throttle/*` - Complete throttle service module  
- `src/guards/*` - Security guards for admin/workflow
- `test/e2e/rbac.e2e-spec.ts` - E2E tests
- `docs/ABUSE_PROTECTION_*.md` - Documentation

**Updated:**
- `src/auth/auth.controller.ts` - Added decorators
- `src/auth/auth.service.ts` - Added audit logging
- `src/auth/auth.module.ts` - Added imports

## ✅ Implementation Checklist

- [x] Audit logging module created
- [x] Throttle service created
- [x] Admin guard implemented
- [x] Workflow guard implemented
- [x] Auth controller updated
- [x] E2E tests written
- [x] Unit tests written
- [x] Documentation created
- [x] Configuration documented
- [ ] Integrate into AppModule (Next Step)
- [ ] Run test suite
- [ ] Deploy

## 🎓 Learn More

1. Read `ABUSE_PROTECTION_SECURITY.md` for architecture
2. Review `auth.controller.ts` for usage examples
3. Check `rbac.e2e-spec.ts` for test patterns
4. See `throttle.service.spec.ts` for backoff details
