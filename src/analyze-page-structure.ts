import puppeteer from 'puppeteer';
import fs from 'fs-extra';
import path from 'path';

async function analyzePageStructure() {
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');

    console.log('Navigating to https://www.rnptax.co.kr/professionals...');
    await page.goto('https://www.rnptax.co.kr/professionals', {
      waitUntil: 'networkidle2',
      timeout: 30000,
    });

    console.log('Waiting for content to load...');
    await new Promise(r => setTimeout(r, 3000));

    // Get page content
    const html = await page.content();
    const screenshots = await page.screenshot({ path: '/Users/zinoo_park/Desktop/tax-firm-crawler/page-screenshot.png' });

    // Save HTML for analysis
    const htmlPath = '/Users/zinoo_park/Desktop/tax-firm-crawler/page-content.html';
    await fs.writeFile(htmlPath, html);
    console.log(`HTML saved to: ${htmlPath}`);

    // Analyze structure
    const structure = await page.evaluate(() => {
      const info = {
        title: document.title,
        bodyClasses: document.body.className,
        bodyId: document.body.id,
        allClickableElements: 0,
        elementsWithNames: [] as any[],
        allText: document.body.innerText.substring(0, 1000),
      };

      // Find elements with staff names
      const names = ['노정민', '이장원', '이충민', '양민권', '노현경', '이남영', '최가현', '유도훈'];
      const bodyText = document.body.innerText;

      names.forEach(name => {
        if (bodyText.includes(name)) {
          const elements = Array.from(document.querySelectorAll('*')).filter(
            el => el.textContent?.includes(name) && el.textContent.length < 500
          );
          info.elementsWithNames.push({
            name,
            count: elements.length,
            elementTypes: elements.map((el: Element) => ({
              tag: el.tagName,
              class: (el as HTMLElement).className,
              id: el.id,
            })).slice(0, 3),
          });
        }
      });

      // Count clickable elements
      info.allClickableElements = document.querySelectorAll('button, a, [role="button"], [onclick]').length;

      // Look for modal containers
      const modals = document.querySelectorAll('[role="dialog"], .modal, .popup, [class*="modal"]');

      return { ...info, hasModalContainer: modals.length > 0 };
    });

    console.log('\n=== PAGE STRUCTURE ===');
    console.log(JSON.stringify(structure, null, 2));

    // Check for iframe
    const iframes = await page.$$('iframe');
    console.log(`\nFound ${iframes.length} iframes`);

    // Get all text content with formatting
    const allText = await page.evaluate(() => document.body.innerText);
    console.log('\n=== PAGE TEXT CONTENT (first 2000 chars) ===');
    console.log(allText.substring(0, 2000));

    // Look for staff section
    const staffSection = await page.evaluate(() => {
      const names = ['노정민', '이장원', '이충민', '양민권', '노현경', '이남영', '최가현', '유도훈'];
      const bodyText = document.body.innerText;

      // Find all occurrences
      const occurrences: any[] = [];
      names.forEach(name => {
        let index = 0;
        while ((index = bodyText.indexOf(name, index)) !== -1) {
          const start = Math.max(0, index - 100);
          const end = Math.min(bodyText.length, index + 200);
          occurrences.push({
            name,
            context: bodyText.substring(start, end),
          });
          index += name.length;
        }
      });

      return occurrences;
    });

    console.log('\n=== STAFF NAMES OCCURRENCES ===');
    staffSection.forEach(occ => {
      console.log(`\nName: ${occ.name}`);
      console.log(`Context: ${occ.context}`);
    });

  } catch (error) {
    console.error('Error:', error);
  } finally {
    await browser.close();
  }
}

analyzePageStructure();
