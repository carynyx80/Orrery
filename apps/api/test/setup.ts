// Use TEST_DATABASE_URL when provided so local dev databases are never truncated by tests.
if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
