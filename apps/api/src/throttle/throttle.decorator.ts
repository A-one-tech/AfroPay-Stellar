import { SetMetadata } from '@nestjs/common';
import { ThrottleConfig } from '../audit/audit.types';

export const THROTTLE_METADATA = 'throttle:metadata';

export interface ThrottleMetadata {
  category: 'auth' | 'admin' | 'workflow';
  config?: Partial<ThrottleConfig>;
}

/**
 * Decorator to apply throttling to a route
 * Usage:
 * @Throttle({ category: 'auth' })
 * async login(@Body() loginDto: LoginDto) { ... }
 */
export const Throttle = (metadata: ThrottleMetadata) => SetMetadata(THROTTLE_METADATA, metadata);
