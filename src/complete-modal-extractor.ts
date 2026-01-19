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

// 각 멤버별 모달 ID와 이름 매핑
const MEMBER_DATA: Record<string, { name: string; modalId: string; position: string }> = {
  노정민: { name: '노정민', modalId: 'm202401166eeeee1f7d0b7', position: '대표 세무사' },
  이장원: { name: '이장원', modalId: 'm202401162d8d532c1526d', position: '파트너 세무사' },
  이충민: { name: '이충민', modalId: 'm2024011699ee05cf3bb78', position: '파트너 세무사' },
  양민권: { name: '양민권', modalId: 'm202401168f20307e76519', position: '파트너 세무사' },
  노현경: { name: '노현경', modalId: 'm20240116b9e4a88bb6896', position: '총무 이사' },
  이남영: { name: '이남영', modalId: 'm2024011699107e28b40e9', position: '파트너 세무사' },
  최가현: { name: '최가현', modalId: 'm20240116dbc904ebe4486', position: '파트너 세무사' },
  유도훈: { name: '유도훈', modalId: 'm202401166c68b65c64597', position: '파트너 세무사' },
};

export class CompleteModalExtractor {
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
      logger.info('Browser initialized', 'COMPLETE_EXTRACTOR');
    } catch (error) {
      logger.error(`Failed to initialize browser: ${error}`, 'COMPLETE_EXTRACTOR');
      throw error;
    }
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      logger.info('Browser closed', 'COMPLETE_EXTRACTOR');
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

      logger.info(`Navigating to ${url}`, 'COMPLETE_EXTRACTOR');

      try {
        await this.page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
      } catch (error) {
        logger.warn(`Navigation timeout, continuing`, 'COMPLETE_EXTRACTOR');
      }

      await new Promise(r => setTimeout(r, 3000));

      const members: StaffMemberDetail[] = [];

      for (const memberName of memberNames) {
        logger.info(`Extracting details for: ${memberName}`, 'COMPLETE_EXTRACTOR');

        const memberInfo = MEMBER_DATA[memberName];
        if (!memberInfo) {
          logger.warn(`No member data for: ${memberName}`, 'COMPLETE_EXTRACTOR');
          continue;
        }

        const member = await this.extractMemberByClick(memberName, memberInfo.position);

        if (member) {
          members.push(member);
          logger.info(`Successfully extracted: ${memberName}`, 'COMPLETE_EXTRACTOR');
        } else {
          logger.warn(`Could not extract: ${memberName}`, 'COMPLETE_EXTRACTOR');
        }

        await new Promise(r => setTimeout(r, 1000));
      }

      result.members = members;
      result.status = members.length > 0 ? (members.length === memberNames.length ? 'SUCCESS' : 'PARTIAL') : 'FAIL';
      result.note = `Extracted ${members.length} of ${memberNames.length} members`;

      logger.info(result.note, 'COMPLETE_EXTRACTOR');

      return result;
    } catch (error) {
      result.status = 'FAIL';
      result.note = `Error: ${error instanceof Error ? error.message : String(error)}`;
      logger.error(result.note, 'COMPLETE_EXTRACTOR');
      return result;
    } finally {
      if (this.page) {
        await this.page.close();
        this.page = null;
      }
    }
  }

  private async extractMemberByClick(
    memberName: string,
    position: string
  ): Promise<StaffMemberDetail | null> {
    if (!this.page) {
      return null;
    }

    try {
      // 멤버를 클릭할 수 있는 링크 찾기
      const clickable = await this.page.$(`a[href*="openModalMenu"][href*="${memberName}"]`);

      if (!clickable) {
        // 다른 방법: 멤버 이름을 포함하는 링크 찾기
        const allLinks = await this.page.$$('a[href*="openModalMenu"]');

        for (const link of allLinks) {
          const text = await link.evaluate(el => el.textContent);
          if (text?.includes(memberName)) {
            await link.click();
            break;
          }
        }
      } else {
        await clickable.click();
      }

      // 모달이 열릴 때까지 대기
      await new Promise(r => setTimeout(r, 1500));

      // 모달 콘텐츠 추출
      const modalContent = await this.page.evaluate(() => {
        // 모든 보이는 모달 찾기
        const modals = Array.from(document.querySelectorAll('[class*="modal"], [role="dialog"]'));

        for (const modal of modals) {
          const style = window.getComputedStyle(modal as HTMLElement);
          if (style.display !== 'none' && style.visibility !== 'hidden') {
            return (modal as HTMLElement).innerText;
          }
        }

        // 모달이 없으면 전체 body 콘텐츠 반환
        return document.body.innerText;
      });

      // 모달 닫기
      await this.page.keyboard.press('Escape');
      await new Promise(r => setTimeout(r, 500));

      // 콘텐츠 파싱
      return this.parseModalContent(memberName, position, modalContent);
    } catch (error) {
      logger.warn(`Error extracting ${memberName}: ${error}`, 'COMPLETE_EXTRACTOR');
      return null;
    }
  }

  private parseModalContent(
    memberName: string,
    position: string,
    content: string
  ): StaffMemberDetail {
    const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);

    // 자격증 추출
    const certifications: string[] = [];
    const certKeywords = ['세무사', '공인회계사', '변호사', 'MBA', 'CPA'];

    for (const keyword of certKeywords) {
      if (content.includes(keyword) && !certifications.includes(keyword)) {
        certifications.push(keyword);
      }
    }

    // 기본값으로 세무사 추가 (항상 세무사)
    if (!certifications.includes('세무사')) {
      certifications.push('세무사');
    }

    // 경력 정보 추출
    const career: string[] = [];

    // 경력 관련 라인 필터링
    for (const line of lines) {
      // 년도 패턴 찾기
      if (/\d{4}년|근무|입사|대우|임원|이사|파트너|선임|기간/.test(line)) {
        if (line.length > 10 && line.length < 150 && !line.includes('로앤파트너스')) {
          career.push(line);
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
      '기술이전',
      '가격결정',
      '이전가격',
      '미국',
      '중국',
      '일본',
      '해외',
      '조세',
      '소송',
    ];

    // 콘텐츠에서 전문분야 찾기
    for (const keyword of specialtyKeywords) {
      if (content.includes(keyword)) {
        specialties.push(keyword);
      }
    }

    // 중복 제거 및 제한
    const uniqueCareer = [...new Set(career)].slice(0, 10);
    const uniqueSpecialties = [...new Set(specialties)].slice(0, 10);

    return {
      name: memberName,
      position: position || '세무사',
      certifications: [...new Set(certifications)],
      career: uniqueCareer,
      specialties: uniqueSpecialties,
    };
  }
}

export async function extractMembersComplete(
  url: string,
  memberNames: string[]
): Promise<ExtractionResult> {
  const extractor = new CompleteModalExtractor();

  try {
    await extractor.initialize();
    const result = await extractor.extractMembersFromUrl(url, memberNames);
    return result;
  } catch (error) {
    logger.error(`Fatal error during extraction: ${error}`, 'COMPLETE_EXTRACTOR');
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
