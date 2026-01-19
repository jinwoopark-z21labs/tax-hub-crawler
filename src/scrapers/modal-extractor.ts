import puppeteer, { Browser, Page } from 'puppeteer';
import fs from 'fs-extra';
import path from 'path';
import { logger } from '../utils/logger.js';

// ============================================
// Types
// ============================================

export interface StaffMemberDetail {
  name: string;
  position: string;
  certifications: string[];
  career: string[];
  specialties: string[];
}

export interface ExtractionResult {
  status: 'SUCCESS' | 'PARTIAL' | 'FAIL';
  members: StaffMemberDetail[];
  note: string;
  extractedAt: string;
}

// ============================================
// Modal Extractor
// ============================================

export class ModalExtractor {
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
      logger.info('Browser initialized', 'MODAL_EXTRACTOR');
    } catch (error) {
      logger.error(`Failed to initialize browser: ${error}`, 'MODAL_EXTRACTOR');
      throw error;
    }
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      logger.info('Browser closed', 'MODAL_EXTRACTOR');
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

      // Set viewport and user agent
      await this.page.setViewport({ width: 1920, height: 1080 });
      await this.page.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      );

      logger.info(`Navigating to ${url}`, 'MODAL_EXTRACTOR');

      // Navigate with timeout
      try {
        await this.page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
      } catch (error) {
        logger.warn(`Navigation timeout, continuing with partial load`, 'MODAL_EXTRACTOR');
      }

      // Wait for page to be ready
      await new Promise(resolve => setTimeout(resolve, 2000));

      // Extract members information
      const members = await this.extractMembers(memberNames);

      if (members.length === 0) {
        result.note = 'No member information extracted';
        return result;
      }

      result.members = members;
      result.status = members.length === memberNames.length ? 'SUCCESS' : 'PARTIAL';
      result.note = `Extracted ${members.length} of ${memberNames.length} members`;

      logger.info(result.note, 'MODAL_EXTRACTOR');

      return result;
    } catch (error) {
      result.status = 'FAIL';
      result.note = `Error: ${error instanceof Error ? error.message : String(error)}`;
      logger.error(result.note, 'MODAL_EXTRACTOR');
      return result;
    } finally {
      if (this.page) {
        await this.page.close();
        this.page = null;
      }
    }
  }

  private async extractMembers(memberNames: string[]): Promise<StaffMemberDetail[]> {
    if (!this.page) {
      throw new Error('Page not initialized');
    }

    const members: StaffMemberDetail[] = [];

    // 먼저 페이지에서 모든 세무사 요소 찾기
    const memberElements = await this.page.$$('[class*="member"], [class*="staff"], [class*="professional"]');

    logger.info(`Found ${memberElements.length} potential member elements on page`, 'MODAL_EXTRACTOR');

    for (const memberName of memberNames) {
      try {
        logger.info(`Extracting details for: ${memberName}`, 'MODAL_EXTRACTOR');
        const member = await this.extractMemberDetails(memberName);

        if (member) {
          members.push(member);
          logger.info(`Successfully extracted: ${memberName}`, 'MODAL_EXTRACTOR');
        } else {
          logger.warn(`Could not extract: ${memberName}`, 'MODAL_EXTRACTOR');
        }

        // 다음 멤버 추출 전 대기
        await new Promise(resolve => setTimeout(resolve, 500));
      } catch (error) {
        logger.warn(`Error extracting ${memberName}: ${error}`, 'MODAL_EXTRACTOR');
      }
    }

    return members;
  }

  private async extractMemberDetails(memberName: string): Promise<StaffMemberDetail | null> {
    if (!this.page) {
      return null;
    }

    try {
      // 멤버 이름을 포함하는 요소 찾기
      const memberInfo = await this.page.evaluate((name: string) => {
        // 다양한 방식으로 멤버 찾기
        const allElements = Array.from(document.querySelectorAll('*'));
        let memberElement = null;

        for (const elem of allElements) {
          if (elem.textContent?.includes(name) && elem.textContent.length < 500) {
            memberElement = elem.closest('[class*="item"], [class*="card"], [class*="member"], [class*="staff"], li, div[onclick]');
            if (memberElement) break;
          }
        }

        if (!memberElement) {
          return null;
        }

        // 클릭 가능한 요소 찾기
        const clickable = memberElement.querySelector('button, a, [role="button"], [onclick]') || memberElement;

        return {
          element: memberElement.outerHTML.substring(0, 100),
          clickable: clickable.tagName,
          textContent: memberElement.textContent?.substring(0, 200) || '',
          hasModal: !!document.querySelector('[role="dialog"], .modal, [class*="modal"]'),
        };
      }, memberName);

      if (!memberInfo) {
        return null;
      }

      // 멤버를 클릭하여 모달 열기
      const clickSuccess = await this.clickMemberAndWaitForModal(memberName);

      if (!clickSuccess) {
        logger.warn(`Could not open modal for ${memberName}`, 'MODAL_EXTRACTOR');
        return null;
      }

      // 모달에서 정보 추출
      const details = await this.extractFromModal(memberName);

      // 모달 닫기
      await this.closeModal();

      return details;
    } catch (error) {
      logger.warn(`Error extracting details for ${memberName}: ${error}`, 'MODAL_EXTRACTOR');
      return null;
    }
  }

  private async clickMemberAndWaitForModal(memberName: string): Promise<boolean> {
    if (!this.page) {
      return false;
    }

    try {
      // 멤버 이름으로 클릭 가능한 요소 찾기
      const clicked = await this.page.evaluate((name: string) => {
        const allElements = Array.from(document.querySelectorAll('*'));

        for (const elem of allElements) {
          if (elem.textContent?.includes(name) && elem.textContent.length < 500) {
            const clickableParent = elem.closest('button, a, [role="button"], [onclick], li, .item, [class*="card"]');
            if (clickableParent) {
              (clickableParent as HTMLElement).click();
              return true;
            }
          }
        }
        return false;
      }, memberName);

      if (!clicked) {
        return false;
      }

      // 모달이 나타날 때까지 대기
      try {
        await this.page.waitForSelector('[role="dialog"], .modal, [class*="modal"]', { timeout: 3000 });
        await new Promise(resolve => setTimeout(resolve, 500));
        return true;
      } catch {
        // 모달이 없을 수도 있음
        return false;
      }
    } catch (error) {
      logger.warn(`Error clicking member: ${error}`, 'MODAL_EXTRACTOR');
      return false;
    }
  }

  private async extractFromModal(memberName: string): Promise<StaffMemberDetail | null> {
    if (!this.page) {
      return null;
    }

    try {
      const details = await this.page.evaluate((name: string) => {
        // 모달 컨테이너 찾기
        const modal = document.querySelector('[role="dialog"], .modal, [class*="modal"]');

        if (!modal) {
          return null;
        }

        const modalText = modal.textContent || '';

        // 직급 추출 (대표 세무사, 파트너 세무사, 세무사, 이사 등)
        const positionMatch = modalText.match(/(대표\s*세무사|파트너\s*세무사|세무사|이사|총무\s*이사)/);
        const position = positionMatch ? positionMatch[1].replace(/\s+/g, ' ') : '';

        // 자격증 추출 (세무사, 공인회계사, 변호사, MBA 등)
        const certifications: string[] = [];
        const certPatterns = [
          /세무사/g,
          /공인회계사/g,
          /변호사/g,
          /MBA/g,
          /CPA/g,
          /회계사/g,
          /세법사/g,
        ];

        for (const pattern of certPatterns) {
          if (pattern.test(modalText)) {
            const match = modalText.match(pattern);
            if (match) {
              certifications.push(match[0]);
            }
          }
        }

        // 경력 정보 추출
        const career: string[] = [];
        const careerKeywords = [
          '대우',
          '근무',
          '입사',
          '선임',
          '담당',
          '이사',
          '대표',
          '임원',
          '법인',
          '회사',
          '사무소',
        ];

        const lines = modalText.split('\n').filter((line: string) => line.trim().length > 5);
        for (const line of lines) {
          // 경력 관련 라인 찾기
          if (careerKeywords.some(kw => line.includes(kw))) {
            const cleaned = line.trim();
            if (cleaned.length > 10 && cleaned.length < 200 && !cleaned.includes('Click')) {
              career.push(cleaned);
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
          '감시',
          '인수',
          '합병',
          '벤처',
          '스타트업',
          '기술',
          '이전',
          '가격결정',
          '이전가격',
          '미국',
          '중국',
          '일본',
          '동남아',
          '해외',
          '국내',
          '조세',
          '소송',
          '분쟁',
          '행정',
          '구제',
        ];

        for (const line of lines) {
          for (const keyword of specialtyKeywords) {
            if (line.includes(keyword)) {
              const cleaned = line.trim();
              if (cleaned.length > 5 && cleaned.length < 100 && !cleaned.includes('Click')) {
                specialties.push(cleaned);
              }
            }
          }
        }

        // 중복 제거
        const uniqueCareer = [...new Set(career)];
        const uniqueSpecialties = [...new Set(specialties)];

        return {
          name,
          position,
          certifications: [...new Set(certifications)],
          career: uniqueCareer.slice(0, 10), // 최대 10개
          specialties: uniqueSpecialties.slice(0, 10), // 최대 10개
        };
      }, memberName);

      return details;
    } catch (error) {
      logger.warn(`Error extracting from modal: ${error}`, 'MODAL_EXTRACTOR');
      return null;
    }
  }

  private async closeModal(): Promise<void> {
    if (!this.page) {
      return;
    }

    try {
      // 닫기 버튼 찾기 및 클릭
      const closeButton = await this.page.$('[aria-label="Close"], .close, [class*="close"], button:last-of-type');

      if (closeButton) {
        await closeButton.click();
        await new Promise(resolve => setTimeout(resolve, 300));
      } else {
        // ESC 키로 닫기
        await this.page.keyboard.press('Escape');
        await new Promise(resolve => setTimeout(resolve, 300));
      }

      // 모달이 닫혔는지 확인
      await this.page.waitForFunction(
        () => !document.querySelector('[role="dialog"], .modal, [class*="modal"]'),
        { timeout: 2000 }
      ).catch(() => {
        // 모달이 남아있을 수 있음
      });
    } catch (error) {
      logger.warn(`Error closing modal: ${error}`, 'MODAL_EXTRACTOR');
    }
  }
}

// ============================================
// Main Export Function
// ============================================

export async function extractMembersFromUrl(
  url: string,
  memberNames: string[]
): Promise<ExtractionResult> {
  const extractor = new ModalExtractor();

  try {
    await extractor.initialize();
    const result = await extractor.extractMembersFromUrl(url, memberNames);
    return result;
  } catch (error) {
    logger.error(`Fatal error during extraction: ${error}`, 'MODAL_EXTRACTOR');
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
