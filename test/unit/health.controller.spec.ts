import { HealthController } from '../../src/shared/presentation/health.controller';

describe('HealthController', () => {
  it('returns the healthy status payload', () => {
    expect(new HealthController().getHealth()).toEqual({ status: 'ok' });
  });
});
