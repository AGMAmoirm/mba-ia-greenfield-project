import { registerAs } from '@nestjs/config';

/**
 * Object storage (S3-compatible; MinIO in the Compose stack).
 *
 * `endpoint` is used for server-side calls inside the Docker network
 * (e.g. http://minio:9000). `publicEndpoint` is the address the external
 * client uses with the presigned part URLs; the signature is bound to that
 * host, so it must be the exact address the client will call.
 */
export default registerAs('storage', () => {
  const endpoint = process.env.S3_ENDPOINT ?? '';
  return {
    endpoint,
    publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || endpoint,
    region: process.env.S3_REGION || 'us-east-1',
    bucket: process.env.S3_BUCKET ?? '',
    accessKeyId: process.env.S3_USER ?? '',
    secretAccessKey: process.env.S3_PASSWORD ?? '',
    partUrlExpiresInSeconds: parseInt(
      process.env.S3_PART_URL_EXPIRES_SECONDS || '3600',
      10,
    ),
  };
});
