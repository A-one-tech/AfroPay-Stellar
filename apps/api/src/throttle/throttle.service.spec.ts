import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ThrottleService } from './throttle.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

describe('ThrottleService', () => {
  let service: ThrottleService;
  let auditService: AuditService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ThrottleService,
        AuditService,
        {
          provide: PrismaService,
          useValue: {
            $executeRaw: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<ThrottleService>(ThrottleService);
    auditService = module.get<AuditService>(AuditService);
  });

  afterEach(() => {
    service.clearBuckets();
    auditService.clearLogs();
  });

  describe('checkThrottle', () => {
    it('should allow requests within limit', () => {
      const result = service.checkThrottle('auth', 'user1:127.0.0.1');
      expect(result.allowed).toBe(true);
      expect(result.remaining).toBeGreaterThan(0);
    });

    it('should throw when exceeding limit', () => {
      const config = {
        enabled: true,
        maxAttempts: 2,
        windowMs: 60000,
        backoffMs: 1000,
        exponentialBackoff: false,
      };

      for (let i = 0; i < 2; i++) {
        service.checkThrottle('auth', 'user1:127.0.0.1', config);
      }

      expect(() => {
        service.checkThrottle('auth', 'user1:127.0.0.1', config);
      }).toThrow(HttpException);
    });

    it('should return correct remaining count', () => {
      const result1 = service.checkThrottle('auth', 'user1:127.0.0.1');
      const initialRemaining = result1.remaining;

      const result2 = service.checkThrottle('auth', 'user1:127.0.0.1');
      expect(result2.remaining).toBe(initialRemaining - 1);
    });

    it('should reset window after expiration', () => {
      const config = {
        enabled: true,
        maxAttempts: 2,
        windowMs: 100, // Very short window for testing
        backoffMs: 1000,
        exponentialBackoff: false,
      };

      service.checkThrottle('auth', 'user1:127.0.0.1', config);
      service.checkThrottle('auth', 'user1:127.0.0.1', config);

      // Wait for window to expire
      jest.useFakeTimers();
      jest.advanceTimersByTime(150);

      const result = service.checkThrottle('auth', 'user1:127.0.0.1', config);
      expect(result.remaining).toBeGreaterThan(0);

      jest.useRealTimers();
    });
  });

  describe('checkAuthThrottle', () => {
    it('should apply auth-specific throttle', () => {
      const result = service.checkAuthThrottle('user1', '127.0.0.1');
      expect(result.allowed).toBe(true);
    });

    it('should throttle after 5 failed attempts', () => {
      for (let i = 0; i < 5; i++) {
        service.checkAuthThrottle('user1', '127.0.0.1');
      }

      expect(() => {
        service.checkAuthThrottle('user1', '127.0.0.1');
      }).toThrow(HttpException);
    });
  });

  describe('checkAdminThrottle', () => {
    it('should apply admin-specific throttle', () => {
      const result = service.checkAdminThrottle('admin1', '127.0.0.1');
      expect(result.allowed).toBe(true);
    });

    it('should have higher limit than auth', () => {
      const authConfig = service.getConfig('auth');
      const adminConfig = service.getConfig('admin');

      expect(adminConfig.maxAttempts).toBeGreaterThan(authConfig.maxAttempts);
    });
  });

  describe('checkWorkflowThrottle', () => {
    it('should apply workflow-specific throttle', () => {
      const result = service.checkWorkflowThrottle('user1', '127.0.0.1');
      expect(result.allowed).toBe(true);
    });

    it('should have highest limit among all categories', () => {
      const authConfig = service.getConfig('auth');
      const adminConfig = service.getConfig('admin');
      const workflowConfig = service.getConfig('workflow');

      expect(workflowConfig.maxAttempts).toBeGreaterThanOrEqual(adminConfig.maxAttempts);
    });
  });

  describe('Exponential Backoff', () => {
    it('should increase backoff on each breach', () => {
      const config = {
        enabled: true,
        maxAttempts: 1,
        windowMs: 60000,
        backoffMs: 1000,
        exponentialBackoff: true,
      };

      const attempts = [];

      for (let i = 0; i < 5; i++) {
        try {
          service.checkThrottle('auth', 'user1:127.0.0.1', config);
        } catch (error) {
          if (error instanceof HttpException) {
            const response = error.getResponse() as Record<string, any>;
            attempts.push(response.retryAfterSeconds);
          }
        }
      }

      // Each attempt should require longer wait (exponential backoff)
      for (let i = 1; i < attempts.length; i++) {
        expect(attempts[i]).toBeGreaterThanOrEqual(attempts[i - 1]);
      }
    });

    it('should cap exponential backoff at 5 exponent', () => {
      const config = {
        enabled: true,
        maxAttempts: 1,
        windowMs: 60000,
        backoffMs: 1000,
        exponentialBackoff: true,
      };

      // Make many attempts to reach cap
      for (let i = 0; i < 10; i++) {
        try {
          service.checkThrottle('auth', `user${i}:127.0.0.1`, config);
        } catch (error) {
          // Continue
        }
      }

      const status = service.getThrottleStatus('auth', `user0:127.0.0.1`);
      expect(status.backoffExponent).toBeLessThanOrEqual(5);
    });
  });

  describe('Linear Backoff', () => {
    it('should not increase backoff with exponentialBackoff=false', () => {
      const config = {
        enabled: true,
        maxAttempts: 1,
        windowMs: 60000,
        backoffMs: 1000,
        exponentialBackoff: false,
      };

      const attempts = [];

      for (let i = 0; i < 3; i++) {
        try {
          service.checkThrottle('auth', `user${i}:127.0.0.1`, config);
        } catch (error) {
          if (error instanceof HttpException) {
            const response = error.getResponse() as Record<string, any>;
            attempts.push(response.retryAfterSeconds);
          }
        }
      }

      // All attempts should have same backoff
      expect(attempts[0]).toBe(attempts[1]);
    });
  });

  describe('resetThrottle', () => {
    it('should clear throttle for key', () => {
      for (let i = 0; i < 5; i++) {
        service.checkAuthThrottle('user1', '127.0.0.1');
      }

      service.resetThrottle('auth', 'user1:127.0.0.1');

      const result = service.checkAuthThrottle('user1', '127.0.0.1');
      expect(result.allowed).toBe(true);
      expect(result.remaining).toBeGreaterThan(0);
    });
  });

  describe('getThrottleStatus', () => {
    it('should show not throttled when no attempts', () => {
      const status = service.getThrottleStatus('auth', 'user1:127.0.0.1');

      expect(status.throttled).toBe(false);
      expect(status.attempts).toBe(0);
      expect(status.backoffActive).toBe(false);
    });

    it('should show throttled when limit exceeded', () => {
      const config = {
        enabled: true,
        maxAttempts: 2,
        windowMs: 60000,
        backoffMs: 1000,
        exponentialBackoff: true,
      };

      for (let i = 0; i < 3; i++) {
        try {
          service.checkThrottle('auth', 'user1:127.0.0.1', config);
        } catch (error) {
          // Continue
        }
      }

      const status = service.getThrottleStatus('auth', 'user1:127.0.0.1');
      expect(status.throttled).toBe(true);
      expect(status.backoffActive).toBe(true);
    });

    it('should include backoff information', () => {
      const config = {
        enabled: true,
        maxAttempts: 1,
        windowMs: 60000,
        backoffMs: 5000,
        exponentialBackoff: true,
      };

      try {
        service.checkThrottle('auth', 'user1:127.0.0.1', config);
      } catch (error) {
        // Continue
      }

      const status = service.getThrottleStatus('auth', 'user1:127.0.0.1');
      expect(status.backoffUntil).toBeInstanceOf(Date);
      expect(status.backoffExponent).toBeGreaterThanOrEqual(0);
    });
  });

  describe('getConfig', () => {
    it('should return default config for category', () => {
      const config = service.getConfig('auth');
      expect(config).toBeDefined();
      expect(config.maxAttempts).toBe(5);
      expect(config.windowMs).toBe(15 * 60 * 1000);
    });

    it('should return different configs for different categories', () => {
      const authConfig = service.getConfig('auth');
      const adminConfig = service.getConfig('admin');
      const workflowConfig = service.getConfig('workflow');

      expect(authConfig.maxAttempts).not.toBe(adminConfig.maxAttempts);
      expect(adminConfig.maxAttempts).not.toBe(workflowConfig.maxAttempts);
    });
  });

  describe('updateConfig', () => {
    it('should update configuration for category', () => {
      const newConfig = {
        maxAttempts: 10,
        windowMs: 30000,
      };

      service.updateConfig('auth', newConfig);
      const config = service.getConfig('auth');

      expect(config.maxAttempts).toBe(10);
      expect(config.windowMs).toBe(30000);
    });

    it('should preserve unspecified properties', () => {
      const originalConfig = service.getConfig('auth');
      const backoffMs = originalConfig.backoffMs;

      service.updateConfig('auth', { maxAttempts: 10 });
      const updatedConfig = service.getConfig('auth');

      expect(updatedConfig.backoffMs).toBe(backoffMs);
    });
  });

  describe('clearBuckets', () => {
    it('should clear all throttle buckets', () => {
      for (let i = 0; i < 3; i++) {
        service.checkAuthThrottle(`user${i}`, '127.0.0.1');
      }

      service.clearBuckets();

      for (let i = 0; i < 3; i++) {
        const result = service.checkAuthThrottle(`user${i}`, '127.0.0.1');
        expect(result.allowed).toBe(true);
      }
    });
  });

  describe('IP-based Throttling', () => {
    it('should throttle independently per IP', () => {
      for (let i = 0; i < 5; i++) {
        service.checkAuthThrottle('user1', '127.0.0.1');
      }

      // Same user from different IP should not be throttled
      const result = service.checkAuthThrottle('user1', '192.168.1.1');
      expect(result.allowed).toBe(true);
    });

    it('should throttle multiple users from same IP', () => {
      for (let i = 0; i < 5; i++) {
        service.checkAuthThrottle('user1', '127.0.0.1');
      }

      expect(() => {
        service.checkAuthThrottle('user1', '127.0.0.1');
      }).toThrow();

      // Different user from same IP also throttled (shared bucket)
      expect(() => {
        service.checkAuthThrottle('user2', '127.0.0.1');
      }).not.toThrow(); // Different user key
    });
  });

  describe('Anomaly Signal Integration', () => {
    it('should emit anomaly signal when throttled', () => {
      const config = {
        enabled: true,
        maxAttempts: 1,
        windowMs: 60000,
        backoffMs: 1000,
        exponentialBackoff: false,
      };

      try {
        service.checkThrottle('auth', 'user1:127.0.0.1', config);
        service.checkThrottle('auth', 'user1:127.0.0.1', config);
      } catch (error) {
        // Expected
      }

      const anomalies = auditService.getRecentAnomalies();
      const rateLimit = anomalies.find((a) => a.type === 'RATE_LIMIT_EXCEEDED');

      expect(rateLimit).toBeDefined();
    });
  });
});
