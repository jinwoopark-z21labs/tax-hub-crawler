import { config } from 'dotenv';
import { z } from 'zod';

config();

const envSchema = z.object({
  ANTHROPIC_API_KEY: z.string().min(1, 'ANTHROPIC_API_KEY is required'),
  SERPER_API_KEY: z.string().min(1, 'SERPER_API_KEY is required'),
  BATCH_SIZE: z.coerce.number().default(20),
  CONCURRENCY: z.coerce.number().default(3),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Environment validation failed:');
  console.error(parsed.error.format());
  process.exit(1);
}

export const env = parsed.data;

export const config_constants = {
  // Claude Models
  models: {
    fast: 'claude-sonnet-4-20250514' as const,
    smart: 'claude-opus-4-5-20251101' as const,
  },

  // API Settings
  api: {
    maxRetries: 3,
    retryDelayMs: [1000, 3000, 10000],
    timeoutMs: 30000,
  },

  // Batch Settings
  batch: {
    size: env.BATCH_SIZE,
    concurrency: env.CONCURRENCY,
    pauseBetweenBatchesMs: 5000,
  },

  // Crawler Settings
  crawler: {
    maxTurns: 10,
    maxBudgetUsd: 5.0,
  },

  // Blacklist domains
  blacklistDomains: [
    'kacpta.or.kr',
    'saramin.co.kr',
    'jobkorea.co.kr',
    'blog.naver.com',
    'cafe.naver.com',
    'tistory.com',
  ],
} as const;

export type Config = typeof config_constants;
