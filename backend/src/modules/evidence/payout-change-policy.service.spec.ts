import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service';
import { TenantContext } from '../../core/database/tenant-context';
import { PayoutChangePolicyService } from './payout-change-policy.service';

const context: TenantContext = {
  organizationId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  membershipId: '33333333-3333-4333-8333-333333333333',
  role: 'OWNER',
  agentId: '44444444-4444-4444-8444-444444444444',
  requestId: 'policy-test',
};

function serviceWithQuery(query: jest.Mock): PayoutChangePolicyService {
  return new PayoutChangePolicyService({
    withTenant: (_context: TenantContext, work: (db: unknown) => unknown) =>
      work({ query }),
  } as unknown as DatabaseService);
}

describe('payout change policy', () => {
  it('returns default risk-tier durations when no policy is configured', async () => {
    const policy = await serviceWithQuery(
      jest.fn().mockResolvedValueOnce({ rows: [] }),
    ).get(context);

    expect(policy).toEqual({
      lowRiskHours: 24,
      standardRiskHours: 48,
      highRiskHours: 72,
      updatedByMembershipId: null,
      updatedAt: null,
    });
  });

  it('requires durations to increase from low to high risk', async () => {
    await expect(
      serviceWithQuery(jest.fn()).update(context, {
        lowRiskHours: 48,
        standardRiskHours: 24,
        highRiskHours: 72,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects policy changes from non-admin roles', async () => {
    await expect(
      serviceWithQuery(jest.fn()).update(
        { ...context, role: 'APPROVER' },
        { lowRiskHours: 24, standardRiskHours: 48, highRiskHours: 72 },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('persists and audits the selected risk-tier durations', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            low_risk_hours: 12,
            standard_risk_hours: 36,
            high_risk_hours: 96,
            updated_by_membership_id: context.membershipId,
            updated_at: new Date('2026-12-09T10:00:00Z'),
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });

    const policy = await serviceWithQuery(query).update(context, {
      lowRiskHours: 12,
      standardRiskHours: 36,
      highRiskHours: 96,
    });

    expect(policy.highRiskHours).toBe(96);
    const auditCall = (query.mock.calls as unknown[][])[1];
    expect(String(auditCall?.[0])).toContain('payout_change_policy.updated');
    expect(auditCall?.[1]).toEqual(
      expect.arrayContaining([
        '{"lowRiskHours":12,"standardRiskHours":36,"highRiskHours":96}',
      ]),
    );
  });
});
