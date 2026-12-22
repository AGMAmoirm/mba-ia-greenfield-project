import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVideoUpdatedAt1797895352545 implements MigrationInterface {
  name = 'AddVideoUpdatedAt1797895352545';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "videos" ADD "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "videos" DROP COLUMN "updated_at"`);
  }
}
