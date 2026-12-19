import { MigrationInterface, QueryRunner } from 'typeorm';
export class CreateVideos1797700000000 implements MigrationInterface {
  async up(db: QueryRunner): Promise<void> {
    await db.query(`CREATE TABLE videos (
 id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
 channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
 title text NOT NULL, size bigint NOT NULL CHECK (size BETWEEN 1 AND 10000000000),
 status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PROCESSING','READY','ERROR')),
 object_key text NOT NULL UNIQUE, upload_id text, thumbnail_key text, duration double precision, metadata jsonb, error text,
 created_at timestamptz NOT NULL DEFAULT now()
 )`);
    await db.query('CREATE INDEX videos_status ON videos(status)');
  }
  async down(db: QueryRunner): Promise<void> {
    await db.query('DROP TABLE videos');
  }
}
