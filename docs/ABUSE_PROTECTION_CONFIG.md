# Abuse Protection Configuration Guide

## Quick Start

### 1. Enable Abuse Protection in Your App Module

```typescript
import { Module } from '@nestjs/common';
import { ThrottleModule } from './throttle';
import { AuditModule } from './audit';
import { AuthModule } from './auth';

@Module({
  imports: [
    // ... other modules
    ThrottleModule,
    AuditModule,
    AuthModule,
  ],
})
export class AppModule {}
```

### 2. Apply Guards to Protected Routes

#### For Authentication Routes:

```typescript
import { Controller, Post, UseGuards, UseInterceptors } from '@nestjs/common';
import { ThrottleGuard, Throttle } from './throttle';
import { AuditInterceptor, Audit, AuditActionType } from './audit';

@Controller('auth')
@UseInterceptors(AuditInterceptor)
export class AuthController {
  @Post('login')
  @UseGuards(ThrottleGuard)
  @Throttle({ category: 'auth' })
  @Audit({ actionType: AuditActionType.LOGIN_ATTEMPT })
  async login(@Body() loginDto: LoginDto) {
    // Implementation
  }

  @Post('register')
  @UseGuards(ThrottleGuard)
  @Throttle({ category: 'auth' })
  @Audit({ actionType: AuditActionType.REGISTER })
  async register(@Body() registerDto: RegisterDto) {
    // Implementation
  }
}
```

#### For Admin Routes:

```typescript
import { AdminGuard } from './guards';

@Controller('admin')
@UseGuards(JwtAuthGuard, AdminGuard)
export class AdminController {
  @Post('users')
  @Audit({ actionType: AuditActionType.ADMIN_CREATE })
  async createUser(@Body() createUserDto: CreateUserDto) {
    // Implementation
  }

  @Patch('users/:id')
  @Audit({ actionType: AuditActionType.ADMIN_UPDATE })
  async updateUser(@Param('id') userId: string, @Body() updateUserDto: UpdateUserDto) {
    // Implementation
  }

  @Delete('users/:id')
  @Audit({ actionType: AuditActionType.ADMIN_DELETE })
  async deleteUser(@Param('id') userId: string) {
    // Implementation
  }
}
```

#### For Workflow Routes:

```typescript
import { WorkflowGuard } from './guards';

@Controller('workflows')
@UseGuards(JwtAuthGuard, WorkflowGuard)
export class WorkflowController {
  @Post(':id/execute')
  @Audit({ actionType: AuditActionType.WORKFLOW_EXECUTE })
  async executeWorkflow(@Param('id') workflowId: string) {
    // Implementation
  }

  @Post()
  @Audit({ actionType: AuditActionType.WORKFLOW_CREATE })
  async createWorkflow(@Body() createWorkflowDto: CreateWorkflowDto) {
    // Implementation
  }
}
```

### 3. Configure Environment Variables

Create `.env` file in your project root:

```bash
# Audit Configuration
AUDIT_ENABLED=true
AUDIT_PERSIST_TO_DB=true

# Auth Throttle (default: 5 attempts per 15 minutes with exponential backoff)
AUTH_THROTTLE_MAX_ATTEMPTS=5
AUTH_THROTTLE_WINDOW_MS=900000
AUTH_THROTTLE_BACKOFF_MS=60000
AUTH_THROTTLE_EXPONENTIAL_BACKOFF=true

# Admin Throttle (default: 20 operations per minute with exponential backoff)
ADMIN_THROTTLE_MAX_ATTEMPTS=20
ADMIN_THROTTLE_WINDOW_MS=60000
ADMIN_THROTTLE_BACKOFF_MS=30000
ADMIN_THROTTLE_EXPONENTIAL_BACKOFF=true

# Workflow Throttle (default: 50 operations per minute)
WORKFLOW_THROTTLE_MAX_ATTEMPTS=50
WORKFLOW_THROTTLE_WINDOW_MS=60000
WORKFLOW_THROTTLE_BACKOFF_MS=5000
WORKFLOW_THROTTLE_EXPONENTIAL_BACKOFF=false

# Anomaly Detection Thresholds
ANOMALY_FAILED_LOGIN_THRESHOLD=5
ANOMALY_ADMIN_ACTIONS_PER_MINUTE=10
ANOMALY_WORKFLOW_EXECUTIONS_PER_MINUTE=20
ANOMALY_RATE_LIMIT_EXCEEDED_COUNT=3
```

## Configuration Profiles

### Development/Testing Profile

More lenient limits for development:

```bash
AUTH_THROTTLE_MAX_ATTEMPTS=20
AUTH_THROTTLE_BACKOFF_MS=5000

ADMIN_THROTTLE_MAX_ATTEMPTS=100
ADMIN_THROTTLE_BACKOFF_MS=5000

WORKFLOW_THROTTLE_MAX_ATTEMPTS=200
WORKFLOW_THROTTLE_BACKOFF_MS=1000
```

### Production Profile

Strict limits for production:

```bash
AUTH_THROTTLE_MAX_ATTEMPTS=3
AUTH_THROTTLE_WINDOW_MS=900000
AUTH_THROTTLE_BACKOFF_MS=180000

ADMIN_THROTTLE_MAX_ATTEMPTS=10
ADMIN_THROTTLE_WINDOW_MS=60000
ADMIN_THROTTLE_BACKOFF_MS=120000

WORKFLOW_THROTTLE_MAX_ATTEMPTS=30
WORKFLOW_THROTTLE_WINDOW_MS=60000
WORKFLOW_THROTTLE_BACKOFF_MS=10000

AUDIT_PERSIST_TO_DB=true
```

## Monitoring Abuse Protection

### Accessing Services

Inject services where needed:

```typescript
import { Controller, Get, Inject } from '@nestjs/common';
import { AuditService } from './audit';
import { ThrottleService } from './throttle';

@Controller('admin/security')
export class SecurityMonitoringController {
  constructor(
    private auditService: AuditService,
    private throttleService: ThrottleService,
  ) {}

  @Get('audit-logs')
  getAuditLogs() {
    return this.auditService.getAllAuditLogs(1000);
  }

  @Get('recent-anomalies')
  getRecentAnomalies() {
    return this.auditService.getRecentAnomalies(60000, 50);
  }

  @Get('throttle-status/:userId/:ipAddress')
  getThrottleStatus(@Param('userId') userId: string, @Param('ipAddress') ipAddress: string) {
    return {
      auth: this.throttleService.getThrottleStatus('auth', `${userId}:${ipAddress}`),
      admin: this.throttleService.getThrottleStatus('admin', `${userId}:${ipAddress}`),
      workflow: this.throttleService.getThrottleStatus('workflow', `${userId}:${ipAddress}`),
    };
  }

  @Get('throttle-config')
  getThrottleConfig() {
    return {
      auth: this.throttleService.getConfig('auth'),
      admin: this.throttleService.getConfig('admin'),
      workflow: this.throttleService.getConfig('workflow'),
    };
  }
}
```

## Testing Integration

### Unit Tests

```typescript
import { Test, TestingModule } from '@nestjs/testing';
import { ThrottleService } from './throttle.service';
import { AuditService } from './audit.service';

describe('Abuse Protection', () => {
  let throttleService: ThrottleService;
  let auditService: AuditService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ThrottleService, AuditService],
    }).compile();

    throttleService = module.get<ThrottleService>(ThrottleService);
    auditService = module.get<AuditService>(AuditService);
  });

  it('should throttle after max attempts', () => {
    expect(() => {
      for (let i = 0; i < 6; i++) {
        throttleService.checkAuthThrottle('user1', '127.0.0.1');
      }
    }).toThrow();
  });

  it('should log audit entry', async () => {
    await auditService.logAudit({
      actionType: 'LOGIN_SUCCESS',
      severity: 'LOW',
      actor: { userId: 'user1' },
      result: { success: true },
    });

    const logs = auditService.getAllAuditLogs();
    expect(logs.length).toBe(1);
    expect(logs[0].immutable).toBe(true);
  });
});
```

### E2E Tests

See `test/e2e/rbac.e2e-spec.ts` for comprehensive E2E test examples.

## Troubleshooting

### Common Issues

#### Issue: "Cannot find module '@nestjs/common'"
**Solution**: Install NestJS dependencies
```bash
npm install @nestjs/common @nestjs/core reflect-metadata rxjs
```

#### Issue: ThrottleService not found
**Solution**: Import ThrottleModule in your AppModule
```typescript
import { ThrottleModule } from './throttle';

@Module({
  imports: [ThrottleModule, ...],
})
export class AppModule {}
```

#### Issue: Audit logs not persisting to database
**Solution**: 
1. Ensure Prisma schema includes AuditLog table
2. Run migration: `npm run prisma:migrate`
3. Check `AUDIT_PERSIST_TO_DB=true` in .env

#### Issue: Getting 429 Too Many Requests unexpectedly
**Solution**: Check throttle configuration and adjust limits:
```typescript
throttleService.updateConfig('auth', {
  maxAttempts: 10,        // Increase limit
  windowMs: 30 * 60 * 1000, // Extend window
  backoffMs: 30 * 1000,   // Reduce backoff
});
```

## Performance Considerations

### Memory Usage

The throttle service and audit service store data in memory. For production:

- **Throttle buckets**: ~200 bytes per active key
- **Audit logs**: ~500 bytes per entry
- **Anomaly signals**: ~300 bytes per signal

### Recommendations

1. **Throttle Cleanup**: Expired buckets are automatically cleaned up
2. **Audit Log Rotation**: Keep in-memory limit at ~10,000 entries
3. **Database Persistence**: Enable for important audit trails
4. **Redis Caching**: Consider Redis for distributed deployments

## Integration with Existing Middleware

### With Global Exception Filter

```typescript
@Catch(HttpException)
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(private auditService: AuditService) {}

  catch(exception: HttpException, host: ExecutionContext) {
    if (exception.getStatus() === 429) {
      // Log throttle violations
      this.auditService.recordAnomalySignal({
        type: 'RATE_LIMIT_EXCEEDED',
        severity: 'HIGH',
        description: 'Rate limit exceeded',
      });
    }
    // ... rest of filter logic
  }
}
```

### With Logging Middleware

```typescript
@Injectable()
export class LoggingMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      if (res.statusCode === 429) {
        console.warn(`Rate limit hit - ${req.method} ${req.path} (${duration}ms)`);
      }
    });
    next();
  }
}
```

## API Response Examples

### Successful Login with Throttle Headers

```http
POST /auth/login
Host: api.example.com

HTTP/1.1 200 OK
X-Throttle-Remaining: 2
X-Throttle-Reset: 2024-07-16T15:45:00.000Z

{
  "access_token": "eyJhbGc...",
  "refresh_token": "eyJhbGc...",
  "token_type": "Bearer",
  "expires_in": "15m"
}
```

### Throttled Response

```http
POST /auth/login
Host: api.example.com

HTTP/1.1 429 Too Many Requests
Retry-After: 60
X-Throttle-Remaining: 0
X-Throttle-Reset: 2024-07-16T15:46:00.000Z

{
  "code": "THROTTLED",
  "message": "Too many auth requests. Please retry after 60 seconds.",
  "retryAfterSeconds": 60,
  "limit": 5,
  "window": 900000
}
```

### Admin Access Denied

```http
POST /admin/users
Host: api.example.com
Authorization: Bearer <token>

HTTP/1.1 403 Forbidden

{
  "statusCode": 403,
  "message": "Admin privileges required",
  "error": "Forbidden"
}
```

## Best Practices

1. **Always use ThrottleGuard** for public APIs
2. **Enable AuditInterceptor** globally or on sensitive routes
3. **Monitor anomalies** regularly
4. **Keep thresholds tuned** to your user base
5. **Use AdminGuard** for all administrative operations
6. **Implement proper logging** for security events
7. **Test throttle limits** before production deployment
8. **Document exceptions** for legitimate high-volume use cases
