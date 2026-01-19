# 세무법인 크롤러 (Tax Firm Crawler)

세무법인 웹사이트에서 세무사 정보를 자동으로 수집하는 크롤러입니다.

---

## 목차

1. [개요](#개요)
2. [설치](#설치)
3. [사용법](#사용법)
4. [명령어 옵션](#명령어-옵션)
5. [출력 파일](#출력-파일)
6. [데이터 구조](#데이터-구조)
7. [크롤링 프로세스](#크롤링-프로세스)
8. [설정](#설정)
9. [트러블슈팅](#트러블슈팅)

---

## 개요

이 프로그램은 Claude Code CLI를 활용하여 세무법인 웹사이트를 크롤링하고, 세무사 정보를 추출합니다.

### 주요 기능

- 세무법인 공식 홈페이지 자동 탐색
- 구성원/전문가 페이지 자동 탐색
- 세무사 정보 추출 (이름, 직급, 자격증, 경력, 전문분야)
- 병렬 처리로 빠른 크롤링 (동시 5개)
- 중간 저장으로 데이터 손실 방지
- 재시작 시 이미 처리된 법인 건너뛰기

---

## 설치

### 필수 요구사항

- Node.js 18+
- Claude Code CLI (`npm install -g @anthropic-ai/claude-code`)
- Anthropic API Key 설정

### 설치 방법

```bash
# 의존성 설치
yarn install

# 빌드
yarn build
```

---

## 사용법

### 기본 실행 (전체 크롤링)

```bash
yarn start
```

모든 세무법인(806개)을 크롤링합니다. 이미 처리된 법인은 자동으로 건너뜁니다.

### 샘플 테스트

```bash
yarn start --sample 5
```

처음 5개 법인만 테스트로 크롤링합니다.

### 특정 범위 크롤링

```bash
yarn start --start-from 100 --end-at 200
```

firmId 100번부터 200번까지만 크롤링합니다.

### 강제 재크롤링 (건너뛰기 비활성화)

```bash
yarn start --no-skip
```

이미 처리된 법인도 다시 크롤링합니다.

### 배치 모드 (분석 포함)

```bash
yarn start --batch 50
```

50개 법인을 크롤링하고 결과 분석을 수행합니다.

---

## 명령어 옵션

| 옵션 | 설명 | 예시 |
|------|------|------|
| `--sample N` | N개 법인만 테스트 크롤링 | `--sample 10` |
| `--batch N` | N개 법인 크롤링 + 분석 | `--batch 50` |
| `--start-from N` | firmId N번부터 시작 | `--start-from 100` |
| `--end-at N` | firmId N번까지 처리 | `--end-at 200` |
| `--no-skip` | 이미 처리된 법인도 재크롤링 | `--no-skip` |

### 옵션 조합 예시

```bash
# 100~200번 법인 강제 재크롤링
yarn start --start-from 100 --end-at 200 --no-skip

# 처음 20개만 배치 모드로 테스트
yarn start --batch 20
```

---

## 출력 파일

모든 출력 파일은 `data/output/` 폴더에 저장됩니다.

### 주요 파일

| 파일명 | 설명 |
|--------|------|
| `crawl-results-intermediate.json` | 크롤링 중간 결과 (실시간 저장) |
| `crawl-results-{timestamp}.json` | 배치 완료 시 최종 결과 |
| `staff-data-{timestamp}.json` | 세무사 정보만 추출한 파일 |
| `tax-staff-data-crawl-result.json` | 모든 결과 통합 파일 |

### 분석 파일 (data/analytics/)

| 파일명 | 설명 |
|--------|------|
| `batch-{timestamp}.json` | 배치 실행 통계 |
| `logs-{timestamp}.json` | 상세 로그 |

---

## 데이터 구조

### 크롤링 결과 (crawl-results)

```json
{
  "crawledAt": "2026-01-19T02:00:00.000Z",
  "totalFirms": 805,
  "succeeded": 78,
  "partial": 227,
  "failed": 500,
  "totalStaff": 547,
  "results": [
    {
      "firmId": "1",
      "firmName": "가감세무법인",
      "status": "success",
      "url": "https://example.com",
      "staffPageUrl": "https://example.com/team",
      "staff": [...],
      "attempts": [...],
      "duration": 45000,
      "tokenUsage": { "input": 0, "output": 0 }
    }
  ]
}
```

### 세무사 정보 (staff)

```json
{
  "name": "홍길동",
  "position": "대표세무사",
  "certifications": ["세무사", "공인회계사"],
  "career": ["국세청 10년 근무", "삼일회계법인"],
  "specialties": ["세무조사", "상속증여", "법인세"]
}
```

### 상태 코드

| 상태 | 설명 |
|------|------|
| `success` | 세무사 정보 추출 성공 |
| `partial` | 웹사이트는 찾았으나 세무사 정보 추출 실패 |
| `failed` | 웹사이트를 찾지 못함 |

---

## 크롤링 프로세스

크롤링은 3단계로 진행됩니다:

### 1단계: 웹사이트 찾기 (Site Finding)

- 검색어: "세무법인 {법인명} 공식 홈페이지"
- 전화번호, 지역 정보 활용
- 제외 도메인: 구인사이트, 블로그, 세무사회 등

### 2단계: 구성원 페이지 찾기 (Menu Navigation)

- 키워드: 구성원, 전문가, 세무사 소개, People, Team
- 상위 메뉴: 회사소개, 법인소개, About

### 3단계: 세무사 정보 추출 (Staff Parsing)

- 이름 (필수)
- 직급 (대표세무사, 이사, 파트너 등)
- 자격증 (세무사, 공인회계사, 변호사 등)
- 경력
- 전문분야

---

## 설정

`src/orchestrator.ts`의 CONFIG 객체에서 설정을 변경할 수 있습니다:

```typescript
const CONFIG = {
  CONCURRENCY: 5,        // 동시 처리 수
  MODEL: 'haiku',        // Claude 모델 (haiku, sonnet, opus)
  DELAY_BETWEEN_FIRMS: 500,  // 법인 간 딜레이 (ms)
  SAVE_INTERVAL: 10,     // N개마다 중간 저장
};
```

---

## 트러블슈팅

### Claude Code CLI가 설치되지 않음

```bash
npm install -g @anthropic-ai/claude-code
```

### API 토큰 소진

- 크롤링이 중단되어도 `crawl-results-intermediate.json`에 결과가 저장됨
- 재시작 시 `--start-from`으로 중단된 지점부터 재개 가능

### 진행률 모니터링

```bash
# 실시간 진행률 확인
while true; do
  clear
  echo "=== $(date) ==="
  grep -c firmId data/output/crawl-results-intermediate.json
  sleep 10
done
```

### 결과 파일 합치기

여러 배치의 결과를 합치려면:

```bash
node -e "
const fs = require('fs');
const path = require('path');
const outputDir = './data/output';

// 모든 결과 파일 합치기
const allResults = new Map();
const files = fs.readdirSync(outputDir).filter(f => f.includes('crawl-results'));

for (const file of files) {
  const data = JSON.parse(fs.readFileSync(path.join(outputDir, file)));
  if (data.results) {
    data.results.forEach(r => allResults.set(r.firmId, r));
  }
}

// 통합 파일 저장
const merged = {
  crawledAt: new Date().toISOString(),
  totalFirms: allResults.size,
  results: Array.from(allResults.values()).sort((a,b) => parseInt(a.firmId) - parseInt(b.firmId))
};

fs.writeFileSync(path.join(outputDir, 'merged-results.json'), JSON.stringify(merged, null, 2));
console.log('합쳐진 결과:', allResults.size + '개');
"
```

---

## 입력 데이터

### CSV 파일 형식 (data/input/firms.csv)

```csv
번호,지방회,세무법인명,전화번호
"2","중부지방국세청","가감세무법인","031-732-6634"
"3","중부지방국세청","가람그룹세무법인","031-261-8411"
...
```

---

## 라이선스

Private - 내부 사용 전용
