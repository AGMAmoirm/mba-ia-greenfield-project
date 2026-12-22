require('dotenv/config');
process.env.DB_DATABASE = process.env.DB_NAME = 'streamtube_test';
process.env.S3_BUCKET = 'streamtube-test';
process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT;
process.env.VIDEO_QUEUE_NAME = 'videos-test';
