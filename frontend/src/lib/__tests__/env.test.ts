import { getWorldIdConfig, validateFrontendEnv } from '../env';

const validEnvironment = {
  NEXT_PUBLIC_API_URL: 'http://localhost:4000',
  NEXT_PUBLIC_STELLAR_NETWORK: 'TESTNET',
};

describe('validateFrontendEnv', () => {
  it('accepts the required public frontend configuration', () => {
    expect(() => validateFrontendEnv(validEnvironment)).not.toThrow();
  });

  it.each(['NEXT_PUBLIC_API_URL', 'NEXT_PUBLIC_STELLAR_NETWORK'] as const)(
    'throws when %s is missing',
    (key) => {
      const environment = { ...validEnvironment };
      delete environment[key];

      expect(() => validateFrontendEnv(environment)).toThrow(
        `Missing required frontend environment variables: ${key}`
      );
    }
  );

  it('treats whitespace-only values as missing', () => {
    expect(() => validateFrontendEnv({ ...validEnvironment, NEXT_PUBLIC_API_URL: '   ' })).toThrow(
      'NEXT_PUBLIC_API_URL'
    );
  });
});

describe('getWorldIdConfig', () => {
  it('returns the trimmed appId and action when both are configured', () => {
    expect(
      getWorldIdConfig({
        NEXT_PUBLIC_WORLD_ID_APP_ID: '  app_staging_123  ',
        NEXT_PUBLIC_WORLD_ID_ACTION: '  verify-personhood  ',
      })
    ).toEqual({
      appId: 'app_staging_123',
      action: 'verify-personhood',
    });
  });

  it('returns null when either variable is missing or blank', () => {
    expect(getWorldIdConfig({})).toBeNull();
    expect(getWorldIdConfig({ NEXT_PUBLIC_WORLD_ID_APP_ID: 'app_123' })).toBeNull();
    expect(getWorldIdConfig({ NEXT_PUBLIC_WORLD_ID_ACTION: 'verify' })).toBeNull();
    expect(
      getWorldIdConfig({
        NEXT_PUBLIC_WORLD_ID_APP_ID: '   ',
        NEXT_PUBLIC_WORLD_ID_ACTION: 'verify',
      })
    ).toBeNull();
  });

  it('returns null when the app id does not start with app_', () => {
    expect(
      getWorldIdConfig({
        NEXT_PUBLIC_WORLD_ID_APP_ID: 'staging_123',
        NEXT_PUBLIC_WORLD_ID_ACTION: 'verify',
      })
    ).toBeNull();
  });
});
