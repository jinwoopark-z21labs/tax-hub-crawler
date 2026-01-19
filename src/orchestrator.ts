import { spawn, execSync } from 'child_process';
import fs from 'fs-extra';
import path from 'path';
import csv from 'csv-parser';
import { createReadStream } from 'fs';
import { logger } from './utils/logger.js';
import { classifyError } from './utils/error-classifier.js';
import type { FirmData, CrawlResult, BatchResult, StaffMember } from './utils/types.js';

// ============================================
// Configuration
// ============================================

const CONFIG = {
  CONCURRENCY: 5,  // 동시 처리 수
  MODEL: 'haiku',  // 빠른 모델 사용 (haiku, sonnet, opus)
  DELAY_BETWEEN_FIRMS: 500,  // ms
  SAVE_INTERVAL: 10,  // N개마다 중간 저장
};

// ============================================
// Claude Code CLI Wrapper
// ============================================

interface ClaudeCodeResult {
  success: boolean;
  output: string;
  error?: string;
}

/**
 * Claude Code CLI를 실행하여 프롬프트에 대한 응답을 받습니다.
 * --print 옵션으로 비대화형 모드 실행
 * stdin을 통해 프롬프트 전달 (긴 프롬프트 지원)
 */
async function runClaudeCode(prompt: string, options?: {
  maxTurns?: number;
  allowedTools?: string[];
  model?: 'haiku' | 'sonnet' | 'opus';
}): Promise<ClaudeCodeResult> {
  return new Promise((resolve) => {
    const args = [
      '--print',  // 비대화형 모드
      '--output-format', 'text',
      '--dangerously-skip-permissions',  // 자동화를 위해 권한 스킵
      '--model', options?.model || CONFIG.MODEL,  // 모델 지정
    ];

    if (options?.allowedTools) {
      args.push('--allowedTools', options.allowedTools.join(','));
    }

    logger.debug(`Running claude --print with model ${options?.model || CONFIG.MODEL}...`, 'CLAUDE');

    const claude = spawn('claude', args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    let stdout = '';
    let stderr = '';

    claude.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    claude.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    claude.on('close', (code) => {
      if (code === 0) {
        resolve({ success: true, output: stdout.trim() });
      } else {
        resolve({ success: false, output: stdout.trim(), error: stderr.trim() || 'Process exited with code ' + code });
      }
    });

    claude.on('error', (err) => {
      resolve({ success: false, output: '', error: err.message });
    });

    // stdin을 통해 프롬프트 전달
    claude.stdin.write(prompt);
    claude.stdin.end();
  });
}

/**
 * JSON 응답을 추출합니다.
 */
function extractJsonFromResponse(text: string): Record<string, unknown> | null {
  // JSON 블록 찾기
  const jsonMatch = text.match(/```json\s*([\s\S]*?)```/) ||
                    text.match(/\{[\s\S]*\}/);

  if (jsonMatch) {
    try {
      const jsonStr = jsonMatch[1] || jsonMatch[0];
      return JSON.parse(jsonStr.trim());
    } catch {
      logger.warn('Failed to parse JSON from response', 'PARSER');
    }
  }
  return null;
}

// ============================================
// Data Loading
// ============================================

async function loadFirmsFromCSV(filepath: string): Promise<FirmData[]> {
  return new Promise((resolve, reject) => {
    const firms: FirmData[] = [];

    createReadStream(filepath)
      .pipe(csv())
      .on('data', (row) => {
        // BOM이 있을 수 있으므로 키 이름에 포함된 문자열로 찾기
        const keys = Object.keys(row);
        const idKey = keys.find(k => k.includes('번호')) || '';
        const nameKey = keys.find(k => k.includes('세무법인명')) || '';
        const phoneKey = keys.find(k => k.includes('전화번호')) || '';
        const regionKey = keys.find(k => k.includes('지방회')) || '';

        const firmId = idKey ? row[idKey] : '';
        if (!firmId) return;

        firms.push({
          id: firmId,
          name: nameKey ? row[nameKey] : '',
          phone: phoneKey ? row[phoneKey] : '',
          region: regionKey ? row[regionKey] : '',
        });
      })
      .on('end', () => resolve(firms))
      .on('error', reject);
  });
}

/**
 * 이미 처리된 법인 목록 로드
 */
async function loadProcessedFirms(): Promise<Set<string>> {
  const processedFirms = new Set<string>();
  const outputDir = path.join(process.cwd(), 'data', 'output');

  try {
    const files = await fs.readdir(outputDir);
    const resultFiles = files.filter(f => f.startsWith('crawl-results-') && f.endsWith('.json'));

    for (const file of resultFiles) {
      const filepath = path.join(outputDir, file);
      const data = await fs.readJson(filepath);

      if (data.results && Array.isArray(data.results)) {
        for (const result of data.results) {
          if (result.firmName) {
            processedFirms.add(result.firmName);
          }
        }
      }
    }

    logger.info(`Found ${processedFirms.size} already processed firms`, 'RESUME');
  } catch (error) {
    logger.warn('Could not load previous results, starting fresh', 'RESUME');
  }

  return processedFirms;
}

// ============================================
// Agent Prompts
// ============================================

const SITE_FINDER_PROMPT = (firm: FirmData) => `
당신은 세무법인 공식 홈페이지 탐색 전문가입니다.

## 작업
세무법인 "${firm.name}"의 공식 홈페이지 URL을 찾아주세요.

## 정보
- 법인명: ${firm.name}
- 전화번호: ${firm.phone || '없음'}
- 지역: ${firm.region || '없음'}

## 검색 전략 (순서대로 시도)
1. "세무법인 ${firm.name} 공식 홈페이지" 검색
2. "세무법인 ${firm.name} ${firm.phone}" 검색 (전화번호 있을 경우)
3. "${firm.region} 세무법인 ${firm.name}" 검색 (지역 있을 경우)

## 제외할 도메인
- kacpta.or.kr (세무사회)
- saramin.co.kr, jobkorea.co.kr (구인사이트)
- blog.naver.com, cafe.naver.com, tistory.com (블로그)

## 응답 형식
반드시 아래 JSON 형식으로만 응답하세요:
\`\`\`json
{
  "status": "SUCCESS" 또는 "NOT_FOUND",
  "url": "찾은 URL 또는 null",
  "confidence": 0.0-1.0,
  "reason": "판단 근거"
}
\`\`\`
`;

const MENU_NAVIGATOR_PROMPT = (firmName: string, websiteUrl: string) => `
당신은 세무법인 웹사이트 구조 분석 전문가입니다.

## 작업
"${firmName}" 웹사이트에서 구성원/전문가 소개 페이지를 찾아주세요.

## 웹사이트 URL
${websiteUrl}

## 구성원 페이지 키워드
- Primary: 구성원, 구성원 소개, 전문가, 세무사 소개
- Secondary: People, Team, 전문인력, 임직원

## 상위 메뉴 키워드
- 회사소개, 법인소개, About, 소개

## 응답 형식
반드시 아래 JSON 형식으로만 응답하세요:
\`\`\`json
{
  "status": "SUCCESS" 또는 "NOT_FOUND",
  "staffPageUrl": "구성원 페이지 URL 또는 null",
  "confidence": 0.0-1.0,
  "reason": "선택 근거"
}
\`\`\`
`;

const STAFF_PARSER_PROMPT = (firmName: string, staffPageUrl: string) => `
당신은 세무법인 구성원 정보 추출 전문가입니다.

## 작업
"${firmName}" 구성원 페이지에서 세무사 정보를 추출해주세요.

## 페이지 URL
${staffPageUrl}

## 추출할 정보
- 이름 (필수)
- 직급 (대표세무사, 이사, 파트너, 세무사 등)
- 자격증 (세무사, 공인회계사, 변호사 등)
- 경력
- 전문분야

## 응답 형식
반드시 아래 JSON 형식으로만 응답하세요:
\`\`\`json
{
  "status": "SUCCESS" 또는 "PARTIAL" 또는 "FAIL",
  "members": [
    {
      "name": "이름",
      "position": "직급",
      "certifications": ["자격증 목록"],
      "career": ["경력 목록"],
      "specialties": ["전문분야 목록"]
    }
  ],
  "note": "추출 관련 참고사항"
}
\`\`\`
`;

// ============================================
// Single Firm Crawling
// ============================================

async function crawlSingleFirm(firm: FirmData): Promise<CrawlResult> {
  const startTime = Date.now();
  logger.info(`Starting crawl for: ${firm.name}`, firm.id);

  const result: CrawlResult = {
    firmId: firm.id,
    firmName: firm.name,
    status: 'failed',
    staff: [],
    attempts: [],
    duration: 0,
    tokenUsage: { input: 0, output: 0 },
  };

  try {
    // Step 1: Find official website URL (haiku로 빠르게)
    logger.info('Phase 1: Finding official website', firm.name);
    const siteFinderResult = await runClaudeCode(SITE_FINDER_PROMPT(firm), {
      maxTurns: 5,
      allowedTools: ['WebSearch', 'WebFetch'],
      model: 'haiku',  // 빠른 모델
    });

    result.attempts.push({
      phase: 'site_finding',
      attemptNumber: 1,
      strategyUsed: 'claude-code-site-finder',
      success: siteFinderResult.success,
      duration: Date.now() - startTime,
    });

    if (!siteFinderResult.success) {
      logger.warn(`Site finder failed: ${siteFinderResult.error}`, firm.name);
      result.error = {
        type: 'FIRM_NO_WEBSITE',
        severity: 'info',
        retryable: false,
        message: siteFinderResult.error || 'Could not find official website',
        suggestedAction: 'Manual verification required',
      };
      result.duration = Date.now() - startTime;
      return result;
    }

    const siteData = extractJsonFromResponse(siteFinderResult.output);
    if (!siteData || siteData.status !== 'SUCCESS' || !siteData.url) {
      logger.warn('No website found in response', firm.name);
      result.error = {
        type: 'FIRM_NO_WEBSITE',
        severity: 'info',
        retryable: false,
        message: 'Could not find official website',
        suggestedAction: 'Manual verification required',
      };
      result.duration = Date.now() - startTime;
      return result;
    }

    result.url = siteData.url as string;
    logger.info(`Found URL: ${result.url}`, firm.name);

    // Step 2: Navigate to staff page (haiku로 빠르게)
    logger.info('Phase 2: Finding staff page', firm.name);
    const menuNavResult = await runClaudeCode(
      MENU_NAVIGATOR_PROMPT(firm.name, result.url),
      { maxTurns: 5, allowedTools: ['WebFetch', 'Read'], model: 'haiku' }
    );

    result.attempts.push({
      phase: 'menu_navigation',
      attemptNumber: 1,
      strategyUsed: 'claude-code-menu-navigator',
      success: menuNavResult.success,
      duration: Date.now() - startTime,
    });

    const menuData = extractJsonFromResponse(menuNavResult.output);
    if (!menuData || menuData.status !== 'SUCCESS' || !menuData.staffPageUrl) {
      logger.warn('Staff page not found', firm.name);
      result.status = 'partial';
      result.error = {
        type: 'FIRM_NO_STAFF_PAGE',
        severity: 'minor',
        retryable: false,
        message: 'Could not find staff page',
        suggestedAction: 'Try different navigation strategy',
      };
      result.duration = Date.now() - startTime;
      return result;
    }

    result.staffPageUrl = menuData.staffPageUrl as string;
    logger.info(`Found staff page: ${result.staffPageUrl}`, firm.name);

    // Step 3: Extract staff information (haiku로 빠르게)
    logger.info('Phase 3: Extracting staff data', firm.name);
    const extractorResult = await runClaudeCode(
      STAFF_PARSER_PROMPT(firm.name, result.staffPageUrl),
      { maxTurns: 5, allowedTools: ['WebFetch', 'Read'], model: 'haiku' }
    );

    result.attempts.push({
      phase: 'staff_extraction',
      attemptNumber: 1,
      strategyUsed: 'claude-code-staff-parser',
      success: extractorResult.success,
      duration: Date.now() - startTime,
    });

    const staffData = extractJsonFromResponse(extractorResult.output);
    if (staffData && (staffData.status === 'SUCCESS' || staffData.status === 'PARTIAL')) {
      result.staff = (staffData.members as StaffMember[]) || [];
      result.status = result.staff.length > 0 ? 'success' : 'partial';
      logger.info(`Extracted ${result.staff.length} staff members`, firm.name);
    } else {
      result.status = 'partial';
      logger.warn('Staff extraction failed or returned no data', firm.name);
    }

  } catch (error) {
    const classifiedError = classifyError(error as Error);
    result.error = classifiedError;
    logger.error(`Crawl failed: ${classifiedError.message}`, firm.name);
  }

  result.duration = Date.now() - startTime;
  logger.crawlAttempt(firm.name, 'COMPLETE', 1, result.status === 'success' ? 'success' : 'fail', {
    status: result.status,
    staffCount: result.staff.length,
    duration: result.duration,
  });

  return result;
}

// ============================================
// Parallel Batch Processing
// ============================================

/**
 * 병렬로 법인들을 처리합니다.
 */
async function processInParallel<T, R>(
  items: T[],
  processor: (item: T, index: number) => Promise<R>,
  concurrency: number
): Promise<R[]> {
  const results: R[] = [];
  let currentIndex = 0;

  async function worker(): Promise<void> {
    while (currentIndex < items.length) {
      const index = currentIndex++;
      const item = items[index];
      try {
        const result = await processor(item, index);
        results[index] = result;
      } catch (error) {
        logger.error(`Worker error at index ${index}: ${error}`, 'PARALLEL');
        results[index] = null as R;
      }
    }
  }

  // 동시에 concurrency 개의 worker 실행
  const workers = Array(Math.min(concurrency, items.length))
    .fill(null)
    .map(() => worker());

  await Promise.all(workers);
  return results;
}

async function processBatch(firms: FirmData[], batchId: string): Promise<BatchResult> {
  const startTime = new Date();

  logger.info(`Starting batch ${batchId} with ${firms.length} firms (concurrency: ${CONFIG.CONCURRENCY})`, 'BATCH');

  // 병렬 처리
  const results = await processInParallel(
    firms,
    async (firm, index) => {
      logger.info(`Processing ${index + 1}/${firms.length}: ${firm.name}`, 'BATCH');
      const result = await crawlSingleFirm(firm);

      // 결과 저장
      await saveResult(result);

      // 작은 딜레이
      await sleep(CONFIG.DELAY_BETWEEN_FIRMS);

      return result;
    },
    CONFIG.CONCURRENCY
  );

  const validResults = results.filter(r => r !== null);
  const endTime = new Date();

  // Calculate statistics
  const succeeded = validResults.filter((r) => r.status === 'success').length;
  const partial = validResults.filter((r) => r.status === 'partial').length;
  const failed = validResults.filter((r) => r.status === 'failed').length;

  // Error distribution
  const errorDistribution: Record<string, number> = {};
  validResults.forEach((r) => {
    if (r.error) {
      errorDistribution[r.error.type] = (errorDistribution[r.error.type] || 0) + 1;
    }
  });

  const batchResult: BatchResult = {
    batchId,
    startTime,
    endTime,
    summary: {
      total: firms.length,
      succeeded,
      partial,
      failed,
      successRate: succeeded / firms.length,
    },
    errorDistribution: errorDistribution as BatchResult['errorDistribution'],
    strategyPerformance: {},
    results: validResults,
    totalTokenUsage: {
      input: 0,
      output: 0,
      estimatedCost: 0,
    },
  };

  logger.batchSummary(batchId, { total: firms.length, success: succeeded, failed });

  return batchResult;
}

// ============================================
// Batch Analysis with Claude Code
// ============================================

async function analyzeBatch(batchResult: BatchResult): Promise<void> {
  logger.info('Analyzing batch results with Claude Code...', 'ANALYZER');

  const analysisPrompt = `
배치 크롤링 결과를 분석해주세요.

## 배치 요약
- 총 처리: ${batchResult.summary.total}건
- 성공: ${batchResult.summary.succeeded}건 (${(batchResult.summary.successRate * 100).toFixed(1)}%)
- 부분 성공: ${batchResult.summary.partial}건
- 실패: ${batchResult.summary.failed}건

## 에러 분포
${JSON.stringify(batchResult.errorDistribution, null, 2)}

## 실패 사례 샘플
${JSON.stringify(
  batchResult.results
    .filter((r) => r.status === 'failed')
    .slice(0, 5)
    .map((r) => ({ firmName: r.firmName, error: r.error?.type, message: r.error?.message })),
  null, 2
)}

## 분석 요청
1. 주요 실패 원인 Top 3
2. 각 원인에 대한 개선 방안
3. 전략 우선순위 조정 제안

JSON 형식으로 응답해주세요.
`;

  const result = await runClaudeCode(analysisPrompt, { maxTurns: 3, model: 'haiku' });

  if (result.success) {
    const analysisPath = path.join(
      process.cwd(),
      'data',
      'analytics',
      `analysis-${batchResult.batchId}.json`
    );

    const analysisData = extractJsonFromResponse(result.output) || { rawAnalysis: result.output };
    await fs.outputJson(analysisPath, analysisData, { spaces: 2 });
    logger.info(`Analysis saved to ${analysisPath}`, 'ANALYZER');
  }
}

// ============================================
// Utilities
// ============================================

// 통합 결과 저장용 배열
const allResults: CrawlResult[] = [];

async function saveResult(result: CrawlResult): Promise<void> {
  // 메모리에 결과 추가
  allResults.push(result);

  // 주기적으로 중간 저장
  if (allResults.length % CONFIG.SAVE_INTERVAL === 0) {
    await saveIntermediateResults();
  }
}

async function saveIntermediateResults(): Promise<void> {
  const outputDir = path.join(process.cwd(), 'data', 'output');
  await fs.ensureDir(outputDir);

  const intermediatePath = path.join(outputDir, 'crawl-results-intermediate.json');
  await fs.outputJson(intermediatePath, {
    crawledAt: new Date().toISOString(),
    totalFirms: allResults.length,
    succeeded: allResults.filter(r => r.status === 'success').length,
    results: allResults,
  }, { spaces: 2 });

  logger.info(`Intermediate save: ${allResults.length} results`, 'SAVE');
}

async function saveAllResults(batchId: string): Promise<void> {
  const outputDir = path.join(process.cwd(), 'data', 'output');
  await fs.ensureDir(outputDir);

  // 통합 JSON 파일로 저장
  const integratedPath = path.join(outputDir, `crawl-results-${batchId}.json`);
  await fs.outputJson(integratedPath, {
    crawledAt: new Date().toISOString(),
    totalFirms: allResults.length,
    succeeded: allResults.filter(r => r.status === 'success').length,
    results: allResults,
  }, { spaces: 2 });

  logger.info(`All results saved to ${integratedPath}`, 'SAVE');

  // 성공한 세무사 정보만 별도 저장
  const staffOnlyPath = path.join(outputDir, `staff-data-${batchId}.json`);
  const staffData = allResults
    .filter(r => r.staff.length > 0)
    .map(r => ({
      firmName: r.firmName,
      url: r.url,
      staffPageUrl: r.staffPageUrl,
      staff: r.staff,
    }));

  await fs.outputJson(staffOnlyPath, {
    crawledAt: new Date().toISOString(),
    totalFirms: staffData.length,
    totalStaff: staffData.reduce((sum, f) => sum + f.staff.length, 0),
    firms: staffData,
  }, { spaces: 2 });

  logger.info(`Staff data saved to ${staffOnlyPath}`, 'SAVE');

  // intermediate 파일은 삭제하지 않고 보존 (데이터 손실 방지)
  logger.info('Intermediate file preserved for data safety', 'SAVE');
}

async function saveBatchResult(batchResult: BatchResult): Promise<void> {
  const outputDir = path.join(process.cwd(), 'data', 'analytics');
  await fs.ensureDir(outputDir);

  const filename = `batch-${batchResult.batchId}.json`;
  const filepath = path.join(outputDir, filename);

  await fs.outputJson(filepath, batchResult, { spaces: 2 });
  logger.info(`Batch result saved to ${filepath}`, 'BATCH');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function generateBatchId(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

// ============================================
// Check Claude Code CLI
// ============================================

function checkClaudeCodeInstalled(): boolean {
  try {
    execSync('claude --version', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

// ============================================
// Main Entry Point
// ============================================

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const sampleMode = args.includes('--sample');
  const batchMode = args.includes('--batch');
  const skipProcessed = !args.includes('--no-skip');  // 기본값: 처리된 법인 건너뛰기

  // --start-from N: N번 firmId부터 시작
  // --end-at N: N번 firmId까지 처리
  let startFrom: number | null = null;
  let endAt: number | null = null;
  const startFromIndex = args.indexOf('--start-from');
  if (startFromIndex !== -1 && args[startFromIndex + 1]) {
    startFrom = parseInt(args[startFromIndex + 1], 10);
  }
  const endAtIndex = args.indexOf('--end-at');
  if (endAtIndex !== -1 && args[endAtIndex + 1]) {
    endAt = parseInt(args[endAtIndex + 1], 10);
  }

  // Check Claude Code CLI
  if (!checkClaudeCodeInstalled()) {
    logger.error('Claude Code CLI is not installed!', 'MAIN');
    logger.error('Please install it: npm install -g @anthropic-ai/claude-code', 'MAIN');
    process.exit(1);
  }

  // Determine sample size
  // --sample N: process N firms for quick testing
  // --batch N: process N firms with analysis
  // (no flag): process ALL firms (full mode)
  let sampleSize: number | null = null;  // null = process all
  const sampleIndex = args.indexOf('--sample');
  if (sampleIndex !== -1 && args[sampleIndex + 1]) {
    sampleSize = parseInt(args[sampleIndex + 1], 10) || 5;
  }
  const batchIndex = args.indexOf('--batch');
  if (batchIndex !== -1 && args[batchIndex + 1]) {
    sampleSize = parseInt(args[batchIndex + 1], 10) || 20;
  }

  logger.info('='.repeat(60), 'MAIN');
  logger.info('Tax Firm Crawler - Claude Code Edition (Optimized)', 'MAIN');
  logger.info(`Concurrency: ${CONFIG.CONCURRENCY}, Model: ${CONFIG.MODEL}`, 'MAIN');
  logger.info('='.repeat(60), 'MAIN');

  // Load firms data
  const inputPath = path.join(process.cwd(), 'data', 'input', 'firms.csv');

  // Check if input file exists
  if (!(await fs.pathExists(inputPath))) {
    const originalPath = '/Users/zinoo_park/Desktop/crawl/data.csv';
    if (await fs.pathExists(originalPath)) {
      await fs.copy(originalPath, inputPath);
      logger.info(`Copied input file from ${originalPath}`, 'MAIN');
    } else {
      logger.error(`Input file not found: ${inputPath}`, 'MAIN');
      process.exit(1);
    }
  }

  const allFirms = await loadFirmsFromCSV(inputPath);
  logger.info(`Loaded ${allFirms.length} firms from CSV`, 'MAIN');

  // firmId 범위 필터링 (--start-from, --end-at)
  let firmsToProcess = allFirms;
  if (startFrom !== null || endAt !== null) {
    firmsToProcess = allFirms.filter(f => {
      const firmId = parseInt(f.id, 10);
      if (startFrom !== null && firmId < startFrom) return false;
      if (endAt !== null && firmId > endAt) return false;
      return true;
    });
    logger.info(`Filtered to firmId ${startFrom || 'start'} ~ ${endAt || 'end'}: ${firmsToProcess.length} firms`, 'MAIN');
  } else if (sampleSize !== null) {
    firmsToProcess = allFirms.slice(0, sampleSize);
  }

  if (skipProcessed && !sampleMode) {
    const processedFirms = await loadProcessedFirms();
    const originalCount = firmsToProcess.length;
    firmsToProcess = firmsToProcess.filter(f => !processedFirms.has(f.name));
    logger.info(`Skipping ${originalCount - firmsToProcess.length} already processed firms`, 'MAIN');
  }

  logger.info(`Processing ${firmsToProcess.length} firms (${sampleMode ? 'sample' : batchMode ? 'batch' : 'full'} mode)`, 'MAIN');

  if (firmsToProcess.length === 0) {
    logger.info('No firms to process. All firms have been processed.', 'MAIN');
    return;
  }

  // Process batch
  const batchId = generateBatchId();
  const batchResult = await processBatch(firmsToProcess, batchId);

  // Save batch result
  await saveBatchResult(batchResult);

  // Save integrated results
  await saveAllResults(batchId);

  // Run analysis if batch mode
  if (batchMode && firmsToProcess.length >= 10) {
    await analyzeBatch(batchResult);
  }

  // Save logs
  await logger.saveLogs(`logs-${batchId}.json`);

  // Print summary
  console.log('\n' + '='.repeat(60));
  console.log('CRAWL SUMMARY');
  console.log('='.repeat(60));
  console.log(`Total processed: ${batchResult.summary.total}`);
  console.log(`Succeeded: ${batchResult.summary.succeeded} (${(batchResult.summary.successRate * 100).toFixed(1)}%)`);
  console.log(`Partial: ${batchResult.summary.partial}`);
  console.log(`Failed: ${batchResult.summary.failed}`);
  console.log('='.repeat(60));
}

main().catch((error) => {
  logger.error(`Fatal error: ${error.message}`, 'MAIN');
  process.exit(1);
});
