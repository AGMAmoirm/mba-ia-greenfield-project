import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { Video } from './video.entity';
import { Storage } from './storage';
import { Processor } from './processor';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const processor = new Processor(
    app.get(DataSource).getRepository(Video),
    app.get(Storage),
  );
  processor.start();
  async function close() {
    await processor.close();
    await app.close();
  }
  process.once('SIGTERM', () => void close());
  process.once('SIGINT', () => void close());
}
void main();
