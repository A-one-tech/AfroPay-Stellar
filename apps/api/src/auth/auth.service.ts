import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService, AuditActionType, AuditSeverity } from '../audit';
import { LoginDto, RegisterDto } from './dto';
import * as bcrypt from 'bcrypt';

interface RefreshTokenPayload {
  sub: string;
  email: string;
  type?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private auditService: AuditService,
  ) {}

  async register(registerDto: RegisterDto) {
    const hash = await bcrypt.hash(registerDto.password, 10);
    const user = await this.prisma.user.create({
      data: {
        email: registerDto.email,
        password: hash,
        name: registerDto.name,
      },
    });

    await this.auditService.logAudit({
      actionType: AuditActionType.REGISTER,
      severity: AuditSeverity.MEDIUM,
      actor: {
        username: user.email,
      },
      result: {
        success: true,
        code: 'REGISTER_SUCCESS',
        message: 'User registered successfully',
      },
      resource: {
        type: 'USER',
        id: user.id,
      },
    });

    return this.signToken(user.id, user.email);
  }

  async login(loginDto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { email: loginDto.email } });

    if (!user || !(await bcrypt.compare(loginDto.password, user.password))) {
      await this.auditService.recordLoginAttempt(loginDto.email, false, {
        username: loginDto.email,
      });

      throw new UnauthorizedException('Invalid credentials');
    }

    await this.auditService.recordLoginAttempt(loginDto.email, true, {
      userId: user.id,
      username: user.email,
    });

    return this.signToken(user.id, user.email);
  }

  async logout() {
    await this.auditService.logAudit({
      actionType: AuditActionType.LOGOUT,
      severity: AuditSeverity.LOW,
      actor: {},
      result: {
        success: true,
        code: 'LOGOUT_SUCCESS',
        message: 'User logged out successfully',
      },
    });

    return { message: 'Logged out successfully' };
  }

  async refreshSession(refreshToken: string) {
    try {
      const payload = await this.jwt.verifyAsync<RefreshTokenPayload>(refreshToken, {
        secret: this.refreshSecret(),
      });
      if (payload.type !== 'refresh') {
        throw new UnauthorizedException('Invalid refresh token');
      }

      return this.signToken(payload.sub, payload.email);
    } catch {
      throw new UnauthorizedException({
        code: 'INVALID_REFRESH_TOKEN',
        message: 'Refresh token is invalid or expired. Please sign in again.',
      });
    }
  }

  private signToken(userId: string, email: string) {
    const accessExpiresIn = process.env.JWT_ACCESS_EXPIRES_IN ?? '15m';
    return {
      access_token: this.jwt.sign(
        { sub: userId, email, type: 'access' },
        { expiresIn: accessExpiresIn },
      ),
      refresh_token: this.jwt.sign(
        { sub: userId, email, type: 'refresh' },
        {
          expiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
          secret: this.refreshSecret(),
        },
      ),
      token_type: 'Bearer',
      expires_in: accessExpiresIn,
    };
  }

  private refreshSecret() {
    return process.env.JWT_REFRESH_SECRET ?? process.env.JWT_SECRET;
  }
}
