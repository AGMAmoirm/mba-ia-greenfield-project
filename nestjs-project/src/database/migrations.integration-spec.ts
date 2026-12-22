import { DataSource } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Channel } from '../channels/entities/channel.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { CreateUsersAndChannels1775687773260 } from './migrations/1775687773260-CreateUsersAndChannels';
import { CreateAuthTokens1777579850478 } from './migrations/1777579850478-CreateAuthTokens';
import { createTestDataSource } from '../test/create-test-data-source';
import { CreateVideos1797700000000 } from './migrations/1797700000000-CreateVideos';
import { AddVideoUpdatedAt1797895352545 } from './migrations/1797895352545-AddVideoUpdatedAt';
import { Video } from '../videos/entities/video.entity';

const MANAGED_TABLES = [
  'videos',
  'users',
  'channels',
  'refresh_tokens',
  'verification_tokens',
];

describe('Database migrations (integration)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = createTestDataSource(
      [User, Channel, RefreshToken, VerificationToken, Video],
      {
        synchronize: false,
        migrations: [
          CreateUsersAndChannels1775687773260,
          CreateAuthTokens1777579850478,
          CreateVideos1797700000000,
          AddVideoUpdatedAt1797895352545,
        ],
      },
    );

    await dataSource.initialize();

    for (const table of [...MANAGED_TABLES, 'migrations']) {
      await dataSource.query(`DROP TABLE IF EXISTS "${table}" CASCADE`);
    }
    // PostgreSQL retains standalone enum types after their tables are removed.
    await dataSource.query(
      'DROP TYPE IF EXISTS "public"."verification_tokens_type_enum"',
    );
  });

  afterAll(async () => {
    // The last test undoes the video and token migrations.
    // Re-apply so the shared DB is fully migrated when subsequent suites run.
    if (!dataSource.isInitialized) return;
    try {
      await dataSource.runMigrations();
    } finally {
      await dataSource.destroy();
    }
  });

  it('should apply all migrations and create all five tables', async () => {
    const ranMigrations = await dataSource.runMigrations();

    expect(ranMigrations).toHaveLength(4);

    const result = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [MANAGED_TABLES],
    );
    const tableNames = result.map((r) => r.table_name);
    expect(tableNames).toEqual([
      'channels',
      'refresh_tokens',
      'users',
      'verification_tokens',
      'videos',
    ]);
  });

  it('should create videos with updated_at and the original constraints', async () => {
    const columns = await dataSource.query<{ column_name: string }[]>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'videos' AND column_name IN ('created_at', 'updated_at')
       ORDER BY column_name`,
    );
    expect(columns.map((c) => c.column_name)).toEqual([
      'created_at',
      'updated_at',
    ]);
    const constraints = await dataSource.query<{ conname: string }[]>(
      `SELECT conname FROM pg_constraint
       WHERE conrelid = 'public.videos'::regclass AND contype IN ('c', 'f')
       ORDER BY conname`,
    );
    expect(constraints.map((c) => c.conname)).toEqual([
      'videos_channel_id_fkey',
      'videos_size_check',
      'videos_status_check',
    ]);
  });

  it('should revert updated_at, then videos, before removing token tables', async () => {
    await dataSource.undoLastMigration();
    expect(
      await dataSource.query(
        "SELECT 1 FROM information_schema.columns WHERE table_name = 'videos' AND column_name = 'updated_at'",
      ),
    ).toEqual([]);
    await dataSource.undoLastMigration();
    expect(
      await dataSource.query("SELECT to_regclass('public.videos') AS rel"),
    ).toEqual([{ rel: null }]);
    await dataSource.undoLastMigration();

    const result = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])`,
      [['refresh_tokens', 'verification_tokens']],
    );
    expect(result).toHaveLength(0);
  });
});
