import type { ClassifiedError, ErrorType, ErrorSeverity } from './types.js';

interface ErrorPattern {
  pattern: RegExp | string;
  type: ErrorType;
  severity: ErrorSeverity;
  retryable: boolean;
  suggestedAction: string;
}

const errorPatterns: ErrorPattern[] = [
  // Network errors
  {
    pattern: /timeout|ETIMEDOUT|ESOCKETTIMEDOUT/i,
    type: 'NETWORK_TIMEOUT',
    severity: 'major',
    retryable: true,
    suggestedAction: 'Retry with exponential backoff',
  },
  {
    pattern: /ECONNREFUSED|connection refused/i,
    type: 'NETWORK_CONNECTION_REFUSED',
    severity: 'major',
    retryable: true,
    suggestedAction: 'Wait and retry, server may be down',
  },
  {
    pattern: /ENOTFOUND|getaddrinfo|DNS/i,
    type: 'DNS_RESOLUTION_FAILED',
    severity: 'critical',
    retryable: false,
    suggestedAction: 'Domain may not exist, skip to next strategy',
  },
  {
    pattern: /SSL|certificate|CERT_|TLS/i,
    type: 'SSL_CERTIFICATE_ERROR',
    severity: 'major',
    retryable: false,
    suggestedAction: 'SSL issue, try HTTP or skip',
  },

  // HTTP errors
  {
    pattern: /404|not found|page not found/i,
    type: 'PAGE_NOT_FOUND',
    severity: 'minor',
    retryable: false,
    suggestedAction: 'Try alternative URL or next strategy',
  },
  {
    pattern: /403|forbidden|access denied/i,
    type: 'PAGE_ACCESS_DENIED',
    severity: 'major',
    retryable: false,
    suggestedAction: 'Access restricted, try different approach',
  },
  {
    pattern: /bot|blocked|captcha|cloudflare/i,
    type: 'PAGE_BLOCKED_BOT',
    severity: 'major',
    retryable: true,
    suggestedAction: 'Change User-Agent and retry',
  },
  {
    pattern: /javascript|js required|enable javascript/i,
    type: 'PAGE_JAVASCRIPT_REQUIRED',
    severity: 'minor',
    retryable: false,
    suggestedAction: 'Use browser automation',
  },

  // Content errors
  {
    pattern: /no data|empty|not found in page/i,
    type: 'CONTENT_NOT_FOUND',
    severity: 'info',
    retryable: false,
    suggestedAction: 'Try different page or extraction strategy',
  },
  {
    pattern: /structure changed|unexpected format/i,
    type: 'CONTENT_STRUCTURE_CHANGED',
    severity: 'minor',
    retryable: false,
    suggestedAction: 'Update extraction patterns',
  },
  {
    pattern: /dynamic|spa|ajax|loading/i,
    type: 'CONTENT_DYNAMIC_LOAD_FAILED',
    severity: 'minor',
    retryable: true,
    suggestedAction: 'Wait longer for dynamic content',
  },

  // LLM errors
  {
    pattern: /parse|json|invalid.*response/i,
    type: 'LLM_PARSE_FAILED',
    severity: 'minor',
    retryable: true,
    suggestedAction: 'Retry with simpler prompt',
  },
  {
    pattern: /rate limit|too many requests|429/i,
    type: 'LLM_RATE_LIMITED',
    severity: 'major',
    retryable: true,
    suggestedAction: 'Wait and retry with backoff',
  },
  {
    pattern: /context.*long|token.*limit|max.*tokens/i,
    type: 'LLM_CONTEXT_TOO_LONG',
    severity: 'minor',
    retryable: true,
    suggestedAction: 'Truncate input and retry',
  },
];

export function classifyError(error: Error, context?: Record<string, unknown>): ClassifiedError {
  const errorMessage = error.message.toLowerCase();

  for (const pattern of errorPatterns) {
    const regex = typeof pattern.pattern === 'string'
      ? new RegExp(pattern.pattern, 'i')
      : pattern.pattern;

    if (regex.test(errorMessage)) {
      return {
        type: pattern.type,
        severity: pattern.severity,
        retryable: pattern.retryable,
        message: error.message,
        suggestedAction: pattern.suggestedAction,
        originalError: error,
        metadata: context,
      };
    }
  }

  // Default classification
  return {
    type: 'UNKNOWN',
    severity: 'major',
    retryable: false,
    message: error.message,
    suggestedAction: 'Investigate manually',
    originalError: error,
    metadata: context,
  };
}

export function isRetryable(error: ClassifiedError): boolean {
  return error.retryable;
}

export function getRetryDelay(errorType: ErrorType, attemptNumber: number): number {
  const delays: Record<string, number[]> = {
    NETWORK_TIMEOUT: [1000, 3000, 10000],
    NETWORK_CONNECTION_REFUSED: [5000, 15000, 30000],
    LLM_RATE_LIMITED: [2000, 5000, 10000, 30000, 60000],
    PAGE_BLOCKED_BOT: [5000, 15000],
    DEFAULT: [1000, 2000, 5000],
  };

  const delayArray = delays[errorType] || delays.DEFAULT;
  const index = Math.min(attemptNumber, delayArray.length - 1);
  return delayArray[index];
}
