import { registerAs } from '@nestjs/config';

/** Redis connection and BullMQ queue used by the video worker. */
export default registerAs('queue', () => ({
  redisHost: process.env.REDIS_HOST ?? '',
  redisPort: parseInt(process.env.REDIS_PORT || '6379', 10),
  videoQueueName: process.env.VIDEO_QUEUE_NAME || 'videos',
}));
