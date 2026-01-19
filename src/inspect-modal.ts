import puppeteer from 'puppeteer';
import fs from 'fs-extra';

const MEMBER_IDS = {
  노정민: 'm202401166eeeee1f7d0b7',
  이장원: 'm202401162d8d532c1526d',
  이충민: 'm2024011699ee05cf3bb78',
  양민권: 'm202401168f20307e76519',
  노현경: 'm20240116b9e4a88bb6896',
  이남영: 'm2024011699107e28b40e9',
  최가현: 'm20240116dbc904ebe4486',
  유도훈: 'm202401166c68b65c64597',
};

async function inspectModal() {
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36');

    console.log('Navigating to page...');
    await page.goto('https://www.rnptax.co.kr/professionals', {
      waitUntil: 'networkidle2',
      timeout: 30000,
    });

    await new Promise(r => setTimeout(r, 2000));

    // Click on first member to open modal
    console.log('Clicking on 노정민 to open modal...');
    await page.click('a[href*="openModalMenu"][href*="m202401166eeeee1f7d0b7"]');

    await new Promise(r => setTimeout(r, 2000));

    // Get modal content
    const modalContent = await page.evaluate(() => {
      // Find all modal containers
      const modals = Array.from(document.querySelectorAll('[class*="modal"]'));
      const results: any[] = [];

      for (const modal of modals) {
        const style = window.getComputedStyle(modal);
        if (style.display !== 'none' && style.visibility !== 'hidden') {
          results.push({
            classes: (modal as HTMLElement).className,
            id: modal.id,
            textContent: modal.textContent?.substring(0, 2000),
            innerHTML: (modal as HTMLElement).innerHTML.substring(0, 2000),
            visible: true,
          });
        }
      }

      return results;
    });

    console.log('\n=== MODAL CONTENT ===');
    console.log(JSON.stringify(modalContent, null, 2));

    // Check for iframe
    const iframes = await page.$$eval('iframe', (els) =>
      els.map((el) => ({
        src: (el as HTMLIFrameElement).src,
        id: el.id,
        class: (el as HTMLElement).className,
      }))
    );

    console.log('\n=== IFRAMES ===');
    console.log(JSON.stringify(iframes, null, 2));

    // Try to find all visible content
    const allVisibleText = await page.evaluate(() => {
      const walker = document.createTreeWalker(
        document.body,
        NodeFilter.SHOW_TEXT,
        null
      );

      const texts: string[] = [];
      let node;
      while ((node = walker.nextNode())) {
        const text = (node as any).textContent?.trim();
        if (text && text.length > 0 && text.length < 500) {
          texts.push(text);
        }
      }

      return texts.slice(0, 100);
    });

    console.log('\n=== ALL VISIBLE TEXT ===');
    allVisibleText.forEach((text, idx) => {
      console.log(`${idx}: ${text}`);
    });

    // Save full HTML
    const fullHtml = await page.content();
    await fs.writeFile('/Users/zinoo_park/Desktop/tax-firm-crawler/modal-opened.html', fullHtml);
    console.log('\nFull HTML saved to modal-opened.html');

  } catch (error) {
    console.error('Error:', error);
  } finally {
    await browser.close();
  }
}

inspectModal();
