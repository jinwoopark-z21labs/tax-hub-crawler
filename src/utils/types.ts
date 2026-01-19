// ============================================
// Input/Output Types
// ============================================

export interface FirmData {
  id: string;
  name: string;           // 세무법인명
  phone: string;          // 전화번호
  region?: string;        // 지방회
}

export interface StaffMember {
  name: string;
  position?: string;        // 대표세무사, 이사, 세무사 등
  certifications?: string[]; // 세무사, 공인회계사 등
  career?: string[];
  specialties?: string[];
  contact?: {
    email?: string;
    phone?: string;
  };
}

export interface CrawlResult {
  firmId: string;
  firmName: string;
  status: 'success' | 'partial' | 'failed';
  url?: string;
  staffPageUrl?: string;
  staff: StaffMember[];
  attempts: AttemptRecord[];
  error?: ClassifiedError;
  duration: number;
  tokenUsage: {
    input: number;
    output: number;
  };
}

// ============================================
// Strategy Types
// ============================================

export type StrategyId =
  | 'search_exact'
  | 'search_with_phone'
  | 'search_with_region'
  | 'inference_from_pattern';

export interface CrawlStrategy {
  id: StrategyId;
  name: string;
  priority: number;
  queryTemplate?: string;
  patterns?: string[];
  successRate: number;
  conditions: string[];
}

export interface StrategiesConfig {
  siteFinding: {
    strategies: CrawlStrategy[];
  };
  menuNavigation: {
    strategies: CrawlStrategy[];
  };
  dataExtraction: {
    strategies: CrawlStrategy[];
  };
}

// ============================================
// Error Types
// ============================================

export type ErrorType =
  // Network
  | 'NETWORK_TIMEOUT'
  | 'NETWORK_CONNECTION_REFUSED'
  | 'DNS_RESOLUTION_FAILED'
  | 'SSL_CERTIFICATE_ERROR'
  // Page
  | 'PAGE_NOT_FOUND'
  | 'PAGE_ACCESS_DENIED'
  | 'PAGE_BLOCKED_BOT'
  | 'PAGE_JAVASCRIPT_REQUIRED'
  // Content
  | 'CONTENT_NOT_FOUND'
  | 'CONTENT_STRUCTURE_CHANGED'
  | 'CONTENT_DYNAMIC_LOAD_FAILED'
  // LLM
  | 'LLM_PARSE_FAILED'
  | 'LLM_RATE_LIMITED'
  | 'LLM_CONTEXT_TOO_LONG'
  // Business
  | 'FIRM_NO_WEBSITE'
  | 'FIRM_NO_STAFF_PAGE'
  | 'UNKNOWN';

export type ErrorSeverity = 'critical' | 'major' | 'minor' | 'info';

export interface ClassifiedError {
  type: ErrorType;
  severity: ErrorSeverity;
  retryable: boolean;
  message: string;
  suggestedAction: string;
  originalError?: Error;
  metadata?: Record<string, unknown>;
}

// ============================================
// Attempt & Batch Types
// ============================================

export interface AttemptRecord {
  phase: 'site_finding' | 'menu_navigation' | 'staff_extraction';
  attemptNumber: number;
  strategyUsed: string;
  success: boolean;
  duration: number;
  error?: ClassifiedError;
  metadata?: Record<string, unknown>;
}

export interface BatchResult {
  batchId: string;
  startTime: Date;
  endTime: Date;
  summary: {
    total: number;
    succeeded: number;
    partial: number;
    failed: number;
    successRate: number;
  };
  errorDistribution: Record<ErrorType, number>;
  strategyPerformance: Record<string, {
    attempts: number;
    successes: number;
    rate: number;
  }>;
  results: CrawlResult[];
  totalTokenUsage: {
    input: number;
    output: number;
    estimatedCost: number;
  };
}

// ============================================
// Analysis Types
// ============================================

export interface BatchAnalysis {
  batchId: string;
  analyzedAt: Date;
  mainIssues: {
    issue: string;
    count: number;
    severity: ErrorSeverity;
  }[];
  improvements: {
    type: 'strategy_change' | 'parameter_adjust' | 'new_pattern';
    description: string;
    implementation: string;
    expectedImprovement: number;
  }[];
  newStrategies: CrawlStrategy[];
  priorityChanges: {
    strategyId: string;
    oldPriority: number;
    newPriority: number;
    reason: string;
  }[];
}

// ============================================
// Agent Definition Types
// ============================================

export interface AgentDefinition {
  description: string;
  prompt: string;
  tools: string[];
  model: 'sonnet' | 'opus' | 'haiku';
}

export type AgentType =
  | 'site-finder'
  | 'menu-navigator'
  | 'staff-parser'
  | 'batch-analyzer';
