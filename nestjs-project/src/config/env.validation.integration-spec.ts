import { envValidationSchema } from './env.validation';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  S3_ENDPOINT: 'http://minio:9000',
  S3_BUCKET: 'bucket',
  S3_USER: 'user',
  S3_PASSWORD: 'password',
  REDIS_HOST: 'redis',
};

const validate = (env: Record<string, string>) =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const result = validate({});
    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({ SWAGGER_ENABLED: 'false' });
  });
});

describe('envValidationSchema - Phase 03 storage and queue', () => {
  it.each(['S3_ENDPOINT', 'S3_BUCKET', 'S3_USER', 'S3_PASSWORD', 'REDIS_HOST'])(
    'should reject a missing %s',
    (key) => {
      const env: Record<string, string | undefined> = { ...requiredEnv };
      delete env[key];
      const { error } = envValidationSchema.validate(env, {
        allowUnknown: true,
        abortEarly: false,
      });
      expect(error).toBeDefined();
      expect(error!.message).toContain(key);
    },
  );

  it('should reject an S3_ENDPOINT that is not an http(s) URI', () => {
    const { error } = validate({ S3_ENDPOINT: 'minio:9000' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('S3_ENDPOINT');
  });

  it('should apply defaults for region, part URL expiry, Redis port and queue name', () => {
    const result = validate({});
    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({
      S3_REGION: 'us-east-1',
      S3_PART_URL_EXPIRES_SECONDS: 3600,
      REDIS_PORT: 6379,
      VIDEO_QUEUE_NAME: 'videos',
    });
  });

  it('should reject a part URL expiry shorter than 60 seconds', () => {
    const { error } = validate({ S3_PART_URL_EXPIRES_SECONDS: '30' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('S3_PART_URL_EXPIRES_SECONDS');
  });
});
