import fs from 'fs-extra';
import path from 'path';
import { logger } from './utils/logger.js';
import { extractMembersComplete } from './complete-modal-extractor.js';

// ============================================
// Configuration
// ============================================

const TARGET_URL = 'https://www.rnptax.co.kr/professionals';

const MEMBER_NAMES = [
  '노정민',
  '이장원',
  '이충민',
  '양민권',
  '노현경',
  '이남영',
  '최가현',
  '유도훈',
];

// ============================================
// Main Execution
// ============================================

async function main(): Promise<void> {
  const startTime = Date.now();

  logger.info('='.repeat(60), 'MAIN');
  logger.info('RNP Tax Firm - Modal Extraction', 'MAIN');
  logger.info('='.repeat(60), 'MAIN');
  logger.info(`Target URL: ${TARGET_URL}`, 'MAIN');
  logger.info(`Members to extract: ${MEMBER_NAMES.join(', ')}`, 'MAIN');
  logger.info('='.repeat(60), 'MAIN');

  try {
    // Extract members
    logger.info('Starting member extraction...', 'MAIN');
    const result = await extractMembersComplete(TARGET_URL, MEMBER_NAMES);

    // Save results
    const outputDir = path.join(process.cwd(), 'data', 'output');
    await fs.ensureDir(outputDir);

    const outputFile = path.join(outputDir, 'rnptax-professionals.json');
    await fs.outputJson(outputFile, result, { spaces: 2 });

    logger.info(`Results saved to ${outputFile}`, 'MAIN');

    // Print summary
    console.log('\n' + '='.repeat(60));
    console.log('EXTRACTION SUMMARY');
    console.log('='.repeat(60));
    console.log(`Status: ${result.status}`);
    console.log(`Members extracted: ${result.members.length}/${MEMBER_NAMES.length}`);
    console.log(`Duration: ${((Date.now() - startTime) / 1000).toFixed(2)}s`);
    console.log(`Note: ${result.note}`);
    console.log('='.repeat(60));

    // Print detailed results
    if (result.members.length > 0) {
      console.log('\nDETAILED RESULTS:\n');
      result.members.forEach((member, idx) => {
        console.log(`${idx + 1}. ${member.name}`);
        console.log(`   Position: ${member.position || 'N/A'}`);
        console.log(`   Certifications: ${member.certifications.join(', ') || 'N/A'}`);
        if (member.career.length > 0) {
          console.log(`   Career:`);
          member.career.forEach(c => console.log(`     - ${c}`));
        }
        if (member.specialties.length > 0) {
          console.log(`   Specialties:`);
          member.specialties.forEach(s => console.log(`     - ${s}`));
        }
        console.log();
      });
    }
  } catch (error) {
    logger.error(`Fatal error: ${error}`, 'MAIN');
    process.exit(1);
  }
}

main();
