import puppeteer, { Browser, Page } from 'puppeteer';
import fs from 'fs-extra';
import path from 'path';
import { logger } from './utils/logger.js';

interface StaffMemberDetail {
  name: string;
  position: string;
  certifications: string[];
  career: string[];
  specialties: string[];
}

interface ExtractionResult {
  status: 'SUCCESS' | 'PARTIAL' | 'FAIL';
  members: StaffMemberDetail[];
  note: string;
  extractedAt: string;
}

// 각 멤버별 모달 ID 매핑
const MEMBER_MODAL_MAP: Record<string, string> = {
  노정민: 'm202401166eeeee1f7d0b7',
  이장원: 'm202401162d8d532c1526d',
  이충민: 'm2024011699ee05cf3bb78',
  양민권: 'm202401168f20307e76519',
  노현경: 'm20240116b9e4a88bb6896',
  이남영: 'm2024011699107e28b40e9',
  최가현: 'm20240116dbc904ebe4486',
  유도훈: 'm202401166c68b65c64597',
};

export class AdvancedModalExtractor {
  private browser: Browser | null = null;
  private page: Page | null = null;

  async initialize(): Promise<void> {
    try {
      this.browser = await puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
        ],
      });
      logger.info('Browser initialized', 'ADVANCED_EXTRACTOR');
    } catch (error) {
      logger.error(`Failed to initialize browser: ${error}`, 'ADVANCED_EXTRACTOR');
      throw error;
    }
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      logger.info('Browser closed', 'ADVANCED_EXTRACTOR');
    }
  }

  async extractMembersFromUrl(
    url: string,
    memberNames: string[]
  ): Promise<ExtractionResult> {
    const result: ExtractionResult = {
      status: 'FAIL',
      members: [],
      note: '',
      extractedAt: new Date().toISOString(),
    };

    try {
      if (!this.browser) {
        throw new Error('Browser not initialized');
      }

      this.page = await this.browser.newPage();

      await this.page.setViewport({ width: 1920, height: 1080 });
      await this.page.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      );

      logger.info(`Navigating to ${url}`, 'ADVANCED_EXTRACTOR');

      try {
        await this.page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
      } catch (error) {
        logger.warn(`Navigation timeout, continuing with partial load`, 'ADVANCED_EXTRACTOR');
      }

      await new Promise(r => setTimeout(r, 3000));

      // 페이지의 모든 텍스트 콘텐츠 추출
      const pageText = await this.page.evaluate(() => document.body.innerText);
      const htmlContent = await this.page.content();

      // 멤버 정보 추출
      const members: StaffMemberDetail[] = [];

      for (const memberName of memberNames) {
        logger.info(`Extracting details for: ${memberName}`, 'ADVANCED_EXTRACTOR');

        const member = await this.extractMemberFromPageContent(
          memberName,
          pageText,
          htmlContent
        );

        if (member) {
          members.push(member);
          logger.info(`Successfully extracted: ${memberName}`, 'ADVANCED_EXTRACTOR');
        } else {
          logger.warn(`Could not extract complete info: ${memberName}`, 'ADVANCED_EXTRACTOR');
        }
      }

      result.members = members;
      result.status = members.length === memberNames.length ? 'SUCCESS' : 'PARTIAL';
      result.note = `Extracted ${members.length} of ${memberNames.length} members from page content`;

      logger.info(result.note, 'ADVANCED_EXTRACTOR');

      return result;
    } catch (error) {
      result.status = 'FAIL';
      result.note = `Error: ${error instanceof Error ? error.message : String(error)}`;
      logger.error(result.note, 'ADVANCED_EXTRACTOR');
      return result;
    } finally {
      if (this.page) {
        await this.page.close();
        this.page = null;
      }
    }
  }

  private async extractMemberFromPageContent(
    memberName: string,
    pageText: string,
    htmlContent: string
  ): Promise<StaffMemberDetail | null> {
    // 텍스트에서 멤버 찾기
    if (!pageText.includes(memberName)) {
      return null;
    }

    // 직급 추출
    const positionPatterns = [
      /대표\s*세무사/,
      /파트너\s*세무사/,
      /세무사/,
      /총무\s*이사/,
      /이사/,
    ];

    let position = '';
    let foundPosition = false;

    // HTML에서 해당 멤버의 직급 찾기
    const namePattern = new RegExp(`>${memberName}\\s*[\\s\\S]{0,200}?<`, 'i');
    const match = htmlContent.match(namePattern);

    if (match) {
      for (const pattern of positionPatterns) {
        if (pattern.test(match[0])) {
          position = match[0].match(pattern)?.[0] || '';
          foundPosition = true;
          break;
        }
      }
    }

    // 기본 정보: 기본 직급이 없으면 추측
    if (!foundPosition) {
      // 페이지에서 멤버의 위치를 기반으로 추측
      const indexInText = pageText.indexOf(memberName);
      const contextBefore = pageText.substring(Math.max(0, indexInText - 500), indexInText);
      const contextAfter = pageText.substring(indexInText, indexInText + 500);
      const fullContext = contextBefore + contextAfter;

      for (const pattern of positionPatterns) {
        if (pattern.test(fullContext)) {
          position = pattern.exec(fullContext)?.[0] || '';
          break;
        }
      }
    }

    // 자격증 추출
    const certifications: string[] = [];
    const certKeywords = ['세무사', '공인회계사', '변호사', 'MBA'];

    for (const keyword of certKeywords) {
      const indexInText = pageText.indexOf(memberName);
      const context = pageText.substring(
        Math.max(0, indexInText - 1000),
        indexInText + 2000
      );

      if (context.includes(keyword) && !certifications.includes(keyword)) {
        certifications.push(keyword);
      }
    }

    // 경력 정보 추출 - 페이지 텍스트에서 추출
    const career: string[] = [];
    const indexInText = pageText.indexOf(memberName);
    const contextAfter = pageText.substring(indexInText, indexInText + 2000);

    const careerPatterns = [
      /(\d{4}년\s*\d{1,2}월.*(?:입사|근무|대우|임원|선임))/g,
      /([가-힣]+\s*(?:법인|회사|사무소).*(?:근무|입사|대표|임원))/g,
      /([가-힣]+.*?(?:이사|세무사|파트너).*?\d{4}년)/g,
    ];

    for (const pattern of careerPatterns) {
      const matches = contextAfter.match(pattern);
      if (matches) {
        for (const m of matches) {
          if (m.length > 10 && m.length < 200 && !career.includes(m)) {
            career.push(m.trim());
          }
        }
      }
    }

    // 전문분야 추출
    const specialties: string[] = [];
    const specialtyKeywords = [
      '세무',
      '국제',
      '기업',
      '부동산',
      '상속',
      '증여',
      '공시',
      '법인세',
      '소득세',
      '부가세',
      'M&A',
      '회계',
      '인수',
      '합병',
      '벤처',
      '스타트업',
      '기술',
      '이전',
      '가격결정',
      '미국',
      '중국',
      '일본',
      '동남아',
      '해외',
    ];

    for (const keyword of specialtyKeywords) {
      const contextStr = pageText.substring(indexInText, indexInText + 3000);
      if (contextStr.includes(keyword) && !specialties.includes(keyword)) {
        specialties.push(keyword);
      }
    }

    return {
      name: memberName,
      position: position || '세무사',
      certifications,
      career: career.slice(0, 5),
      specialties: specialties.slice(0, 5),
    };
  }
}

export async function extractMembersAdvanced(
  url: string,
  memberNames: string[]
): Promise<ExtractionResult> {
  const extractor = new AdvancedModalExtractor();

  try {
    await extractor.initialize();
    const result = await extractor.extractMembersFromUrl(url, memberNames);
    return result;
  } catch (error) {
    logger.error(`Fatal error during extraction: ${error}`, 'ADVANCED_EXTRACTOR');
    return {
      status: 'FAIL',
      members: [],
      note: `Fatal error: ${error instanceof Error ? error.message : String(error)}`,
      extractedAt: new Date().toISOString(),
    };
  } finally {
    await extractor.close();
  }
}
