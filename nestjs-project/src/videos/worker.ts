import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { VideoProcessorService } from './video-processor.service';

/**
 * Entry point of the `worker` Compose service (node dist/videos/worker.js).
 * Boots the Nest application context without HTTP and starts the BullMQ
 * consumer, the outbox dispatcher and the draft expiration loop.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule);
  const processor = app.get(VideoProcessorService);
  processor.start();

  const shutdown = async (): Promise<void> => {
    await processor.close();
    await app.close();
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}

bootstrap().catch((error: unknown) => {
  new Logger('VideoWorker').error(error);
  process.exit(1);
});
