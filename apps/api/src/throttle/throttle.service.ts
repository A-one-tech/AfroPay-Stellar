import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ThrottleConfig } from '../audit/audit.types';

interface ThrottleBucket {
  count: number;
  resetAt: number;
  backoffUntil?: number;
  backoffExponent: number;
}

/**
 * Abuse Protection Throttle Service
 * Provides sophisticated rate-limiting with exponential backoff and anomaly signals
 */
@Injectable()
export class ThrottleService {
  private readonly logger = new Logger(ThrottleService.name);
  private readonly buckets = new Map<string, ThrottleBucket>();
  private lastCleanupAt = 0;

  // Default configurations per category
  private readonly defaultConfigs: Record<string, ThrottleConfig> = {
    auth: {
      enabled: true,
      windowMs: 15 * 60 * 1000, // 15 minutes
      maxAttempts: 5,
      backoffMs: 60 * 1000, // 1 minute initial backoff
      exponentialBackoff: true,
    },
    admin: {
      enabled: true,
      windowMs: 60 * 1000, // 1 minute
      maxAttempts: 20,
      backoffMs: 30 * 1000, // 30 seconds initial backoff
      exponentialBackoff: true,
    },
    workflow: {
      enabled: true,
      windowMs: 60 * 1000, // 1 minute
      maxAttempts: 50,
      backoffMs: 5 * 1000, // 5 seconds initial backoff
      exponentialBackoff: false,
    },
  };

  constructor(private readonly auditService: AuditService) {}

  /**
   * Check if a request should be throttled
   * Returns true if allowed, throws HttpException if throttled
   */
  checkThrottle(
    category: keyof typeof this.defaultConfigs,
    key: string,
    config?: Partial<ThrottleConfig>,
  ): { allowed: boolean; remaining: number; resetAt: Date } {
    const mergedConfig = { ...this.defaultConfigs[category], ...config };

    if (!mergedConfig.enabled) {
      return { allowed: true, remaining: mergedConfig.maxAttempts, resetAt: new Date() };
    }

    const now = Date.now();
    this.cleanupExpiredBuckets(now);

    const bucketKey = `${category}:${key}`;
    let bucket = this.buckets.get(bucketKey);

    // Check if backoff period is active
    if (bucket?.backoffUntil && bucket.backoffUntil > now) {
      const remainingBackoffMs = bucket.backoffUntil - now;
      const retryAfterSeconds = Math.ceil(remainingBackoffMs / 1000);

      this.logger.warn(`Throttle backoff active for ${bucketKey}. Retry after ${retryAfterSeconds}s`);

      throw new HttpException(
        {
          code: 'THROTTLED_BACKOFF',
          message: 'Too many requests. Please wait before retrying.',
          retryAfterSeconds,
          backoffActive: true,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Create new bucket if doesn't exist or window has expired
    if (!bucket || bucket.resetAt <= now) {
      bucket = {
        count: 0,
        resetAt: now + mergedConfig.windowMs,
        backoffExponent: 0,
      };
    }

    bucket.count += 1;
    this.buckets.set(bucketKey, bucket);

    const remaining = Math.max(mergedConfig.maxAttempts - bucket.count, 0);

    // Check if limit exceeded
    if (bucket.count > mergedConfig.maxAttempts) {
      const backoffMultiplier = mergedConfig.exponentialBackoff ? Math.pow(2, bucket.backoffExponent) : 1;
      const backoffMs = mergedConfig.backoffMs * backoffMultiplier;

      bucket.backoffUntil = now + backoffMs;
      bucket.backoffExponent = Math.min(bucket.backoffExponent + 1, 5); // Cap exponent at 5 (max 32x backoff)

      this.buckets.set(bucketKey, bucket);

      this.logger.warn(
        `Throttle limit exceeded for ${bucketKey}. ` +
          `Backoff: ${Math.ceil(backoffMs / 1000)}s (exponent: ${bucket.backoffExponent})`,
      );

      // Record anomaly signal
      this.auditService.recordAnomalySignal({
        type: 'RATE_LIMIT_EXCEEDED',
        severity: 'HIGH',
        description: `Throttle limit exceeded for ${category} operation: ${key}`,
        metadata: {
          category,
          key,
          attempts: bucket.count,
          limit: mergedConfig.maxAttempts,
          backoffMs,
          exponentialBackoff: mergedConfig.exponentialBackoff,
        },
      });

      const retryAfterSeconds = Math.ceil(backoffMs / 1000);

      throw new HttpException(
        {
          code: 'THROTTLED',
          message: `Too many ${category} requests. Please retry after ${retryAfterSeconds} seconds.`,
          retryAfterSeconds,
          limit: mergedConfig.maxAttempts,
          window: mergedConfig.windowMs,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return {
      allowed: true,
      remaining,
      resetAt: new Date(bucket.resetAt),
    };
  }

  /**
   * Check throttle for authentication operations
   */
  checkAuthThrottle(userId: string | string, ipAddress: string): { allowed: boolean; remaining: number; resetAt: Date } {
    const key = `${userId}:${ipAddress}`;
    return this.checkThrottle('auth', key);
  }

  /**
   * Check throttle for admin operations
   */
  checkAdminThrottle(userId: string, ipAddress: string): { allowed: boolean; remaining: number; resetAt: Date } {
    const key = `${userId}:${ipAddress}`;
    return this.checkThrottle('admin', key);
  }

  /**
   * Check throttle for workflow operations
   */
  checkWorkflowThrottle(userId: string, ipAddress: string): { allowed: boolean; remaining: number; resetAt: Date } {
    const key = `${userId}:${ipAddress}`;
    return this.checkThrottle('workflow', key);
  }

  /**
   * Reset throttle for a specific key (admin use)
   */
  resetThrottle(category: keyof typeof this.defaultConfigs, key: string): void {
    const bucketKey = `${category}:${key}`;
    this.buckets.delete(bucketKey);
    this.logger.log(`Throttle reset for ${bucketKey}`);
  }

  /**
   * Get throttle status for a key
   */
  getThrottleStatus(category: keyof typeof this.defaultConfigs, key: string) {
    const bucketKey = `${category}:${key}`;
    const bucket = this.buckets.get(bucketKey);
    const config = this.defaultConfigs[category];

    if (!bucket) {
      return {
        throttled: false,
        attempts: 0,
        limit: config.maxAttempts,
        resetAt: null,
        backoffActive: false,
        backoffUntil: null,
      };
    }

    const now = Date.now();
    const backoffActive = bucket.backoffUntil ? bucket.backoffUntil > now : false;

    return {
      throttled: bucket.count > config.maxAttempts || backoffActive,
      attempts: bucket.count,
      limit: config.maxAttempts,
      resetAt: new Date(bucket.resetAt),
      backoffActive,
      backoffUntil: bucket.backoffUntil ? new Date(bucket.backoffUntil) : null,
      backoffExponent: bucket.backoffExponent,
    };
  }

  /**
   * Get configuration for a category
   */
  getConfig(category: keyof typeof this.defaultConfigs): ThrottleConfig {
    return this.defaultConfigs[category];
  }

  /**
   * Update configuration for a category
   */
  updateConfig(category: keyof typeof this.defaultConfigs, config: Partial<ThrottleConfig>): void {
    this.defaultConfigs[category] = { ...this.defaultConfigs[category], ...config };
    this.logger.log(`Updated throttle config for ${category}`);
  }

  /**
   * Clear all buckets (for testing)
   */
  clearBuckets(): void {
    this.buckets.clear();
    this.lastCleanupAt = 0;
  }

  private cleanupExpiredBuckets(now: number): void {
    const windowMs = Math.max(...Object.values(this.defaultConfigs).map((c) => c.windowMs));

    if (now - this.lastCleanupAt < windowMs) {
      return;
    }

    this.lastCleanupAt = now;

    for (const [key, bucket] of this.buckets) {
      // Remove expired buckets and those without active backoff
      if (bucket.resetAt <= now && !bucket.backoffUntil) {
        this.buckets.delete(key);
      }
    }
  }
}
