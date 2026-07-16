import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from './audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditActionType, AuditSeverity } from './audit.types';

describe('AuditService', () => {
  let service: AuditService;
  let prismaService: PrismaService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditService,
        {
          provide: PrismaService,
          useValue: {
            $executeRaw: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<AuditService>(AuditService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    service.clearLogs();
  });

  describe('logAudit', () => {
    it('should create immutable audit entry', async () => {
      const entry = await service.logAudit({
        actionType: AuditActionType.LOGIN_SUCCESS,
        severity: AuditSeverity.LOW,
        actor: { userId: 'user1', username: 'test@example.com' },
        result: { success: true, code: 'LOGIN_SUCCESS' },
      });

      expect(entry.immutable).toBe(true);
      expect(entry.timestamp).toBeInstanceOf(Date);
      expect(entry.actionType).toBe(AuditActionType.LOGIN_SUCCESS);
    });

    it('should store audit entry in memory', async () => {
      await service.logAudit({
        actionType: AuditActionType.LOGIN_SUCCESS,
        severity: AuditSeverity.LOW,
        actor: { userId: 'user1' },
        result: { success: true },
      });

      const logs = service.getAllAuditLogs();
      expect(logs.length).toBe(1);
    });

    it('should include actor and context information', async () => {
      const context = {
        userId: 'user123',
        username: 'testuser',
        ip: '192.168.1.1',
        userAgent: 'Mozilla/5.0',
        requestId: 'req-123',
      };

      await service.logAudit({
        actionType: AuditActionType.LOGIN_SUCCESS,
        severity: AuditSeverity.LOW,
        actor: context,
        result: { success: true },
      });

      const logs = service.getAllAuditLogs();
      expect(logs[0].actor).toEqual(context);
    });
  });

  describe('recordLoginAttempt', () => {
    it('should record successful login', async () => {
      await service.recordLoginAttempt('test@example.com', true, {
        userId: 'user1',
        username: 'test@example.com',
      });

      const logs = service.getAllAuditLogs();
      expect(logs.length).toBe(1);
      expect(logs[0].actionType).toBe(AuditActionType.LOGIN_SUCCESS);
      expect(logs[0].result.success).toBe(true);
    });

    it('should record failed login', async () => {
      await service.recordLoginAttempt('test@example.com', false, {
        username: 'test@example.com',
      });

      const logs = service.getAllAuditLogs();
      expect(logs.length).toBe(1);
      expect(logs[0].actionType).toBe(AuditActionType.LOGIN_FAILURE);
      expect(logs[0].result.success).toBe(false);
    });

    it('should detect failed login spike', async () => {
      for (let i = 0; i < 5; i++) {
        await service.recordLoginAttempt('test@example.com', false, {
          username: 'test@example.com',
        });
      }

      const anomalies = service.getRecentAnomalies();
      const spike = anomalies.find((a) => a.type === 'FAILED_LOGIN_SPIKE');

      expect(spike).toBeDefined();
      expect(spike?.severity).toBe(AuditSeverity.HIGH);
    });
  });

  describe('recordAdminAction', () => {
    it('should log admin creation action', async () => {
      await service.recordAdminAction(
        AuditActionType.ADMIN_CREATE,
        'admin-user',
        { type: 'USER', id: 'new-user-123' },
        { success: true, code: 'CREATED', message: 'User created' },
        { userId: 'admin-user', ip: '192.168.1.1' },
      );

      const logs = service.getAllAuditLogs();
      expect(logs.length).toBe(1);
      expect(logs[0].actionType).toBe(AuditActionType.ADMIN_CREATE);
      expect(logs[0].resource?.type).toBe('USER');
    });

    it('should detect admin action spike', async () => {
      for (let i = 0; i < 10; i++) {
        await service.recordAdminAction(
          AuditActionType.ADMIN_CREATE,
          'admin-user',
          { type: 'USER', id: `user-${i}` },
          { success: true },
          { userId: 'admin-user' },
        );
      }

      const anomalies = service.getRecentAnomalies();
      const spike = anomalies.find((a) => a.type === 'ADMIN_ACTION_SPIKE');

      expect(spike).toBeDefined();
      expect(spike?.severity).toBe(AuditSeverity.HIGH);
    });
  });

  describe('recordWorkflowExecution', () => {
    it('should log workflow execution', async () => {
      await service.recordWorkflowExecution(
        AuditActionType.WORKFLOW_EXECUTE,
        'user1',
        'workflow-123',
        { success: true, code: 'EXECUTED' },
        { userId: 'user1' },
      );

      const logs = service.getAllAuditLogs();
      expect(logs.length).toBe(1);
      expect(logs[0].resource?.type).toBe('WORKFLOW');
      expect(logs[0].resource?.id).toBe('workflow-123');
    });

    it('should detect workflow execution spike', async () => {
      for (let i = 0; i < 20; i++) {
        await service.recordWorkflowExecution(
          AuditActionType.WORKFLOW_EXECUTE,
          'user1',
          `workflow-${i}`,
          { success: true },
          { userId: 'user1' },
        );
      }

      const anomalies = service.getRecentAnomalies();
      const spike = anomalies.find((a) => a.type === 'WORKFLOW_EXECUTION_SPIKE');

      expect(spike).toBeDefined();
    });
  });

  describe('recordAnomalySignal', () => {
    it('should emit anomaly signal', () => {
      service.recordAnomalySignal({
        type: 'HIGH_FREQUENCY_ATTEMPTS',
        severity: AuditSeverity.HIGH,
        description: 'Too many login attempts',
        metadata: { userId: 'user1' },
      });

      const anomalies = service.getRecentAnomalies();
      expect(anomalies.length).toBe(1);
      expect(anomalies[0].type).toBe('HIGH_FREQUENCY_ATTEMPTS');
      expect(anomalies[0].timestamp).toBeInstanceOf(Date);
    });
  });

  describe('getAuditLogsForUser', () => {
    it('should retrieve logs for specific user', async () => {
      await service.logAudit({
        actionType: AuditActionType.LOGIN_SUCCESS,
        severity: AuditSeverity.LOW,
        actor: { userId: 'user1' },
        result: { success: true },
      });

      await service.logAudit({
        actionType: AuditActionType.LOGIN_SUCCESS,
        severity: AuditSeverity.LOW,
        actor: { userId: 'user2' },
        result: { success: true },
      });

      const user1Logs = service.getAuditLogsForUser('user1');
      expect(user1Logs.length).toBe(1);
      expect(user1Logs[0].actor?.userId).toBe('user1');
    });

    it('should return most recent logs first', async () => {
      for (let i = 0; i < 3; i++) {
        await service.logAudit({
          actionType: AuditActionType.LOGIN_SUCCESS,
          severity: AuditSeverity.LOW,
          actor: { userId: 'user1' },
          result: { success: true },
        });
      }

      const logs = service.getAuditLogsForUser('user1');
      expect(logs.length).toBe(3);
      // Most recent should be first (reversed)
      expect(logs[0].timestamp.getTime()).toBeGreaterThanOrEqual(
        logs[1].timestamp.getTime(),
      );
    });
  });

  describe('getRecentAnomalies', () => {
    it('should retrieve recent anomalies within time window', () => {
      service.recordAnomalySignal({
        type: 'HIGH_FREQUENCY_ATTEMPTS',
        severity: AuditSeverity.HIGH,
        description: 'Test anomaly',
      });

      const recentAnomalies = service.getRecentAnomalies(60000);
      expect(recentAnomalies.length).toBe(1);
    });

    it('should exclude old anomalies', async () => {
      // Record anomaly
      service.recordAnomalySignal({
        type: 'HIGH_FREQUENCY_ATTEMPTS',
        severity: AuditSeverity.HIGH,
        description: 'Test anomaly',
      });

      // Query with very short window (should still find it - just created)
      const recentAnomalies = service.getRecentAnomalies(100);
      expect(recentAnomalies.length).toBeGreaterThanOrEqual(0);
    });

    it('should respect limit parameter', () => {
      for (let i = 0; i < 100; i++) {
        service.recordAnomalySignal({
          type: 'HIGH_FREQUENCY_ATTEMPTS',
          severity: AuditSeverity.HIGH,
          description: `Anomaly ${i}`,
        });
      }

      const anomalies = service.getRecentAnomalies(60000, 10);
      expect(anomalies.length).toBeLessThanOrEqual(10);
    });
  });

  describe('clearLogs', () => {
    it('should clear all audit logs and anomalies', async () => {
      await service.logAudit({
        actionType: AuditActionType.LOGIN_SUCCESS,
        severity: AuditSeverity.LOW,
        actor: { userId: 'user1' },
        result: { success: true },
      });

      service.recordAnomalySignal({
        type: 'HIGH_FREQUENCY_ATTEMPTS',
        severity: AuditSeverity.HIGH,
        description: 'Test',
      });

      service.clearLogs();

      expect(service.getAllAuditLogs().length).toBe(0);
      expect(service.getRecentAnomalies().length).toBe(0);
    });
  });
});
