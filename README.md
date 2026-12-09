# BYTE BACK 방어전 — 2단계 저장점

## 현재 구현
- 1단계는 가상 자료가 공개되던 시작 상태입니다. 2단계는 정적 자료를 학습용 Supabase DB로 옮기는 단계입니다.
- 메모 원문이 포함된 초기화 SQL은 공개 GitHub에 커밋하지 않고 Supabase SQL Editor에서 별도로 실행합니다.
- public.notes의 owner_id(uuid, nullable), 외래키 없음, RLS 활성화, PUBLIC·anon·authenticated 권한 철회 및 service_role SELECT 부여를 SQL Editor에서 확인합니다.
- 화면은 /api/notes를 호출하며 서버는 SUPABASE_URL, SUPABASE_SECRET_KEY 환경변수를 읽습니다. 비밀값을 브라우저·응답·로그·Git에 넣지 않습니다.
- 2단계 이상은 public/data.json을 배포하지 않고 Vercel Git/배포 정보를 검증해 /aleph.json을 생성합니다.

## 실행 및 검증 순서
1. Supabase SQL Editor에서 owner_id 자료형, RLS, anon/authenticated SELECT=false, service_role SELECT=true, 행 4건 및 외래키 없음 확인.
2. Vercel Production 환경변수 두 개를 등록하고 시스템 환경변수를 유지합니다. 실제 값을 공유하지 않습니다.
3. Node.js 22 이상에서 npm ci, npm run build -- --local, npm run test:r5 실행. 로컬 검증은 배포 증명이 아닙니다.
4. main의 Vercel 배포가 Ready인지 확인. 홈페이지에 카드 네 개, /data.json은 404 또는 메모 미노출, /aleph.json은 step 2 및 동일 커밋이어야 합니다. Network에서 nosniff 및 CSP 응답 헤더를 확인합니다.
5. 원문 네 문장을 한 줄씩 적은 UTF-8 검사 파일(byte-back-stage2-patterns.txt)을 저장소 밖에 두고 아래 PowerShell 명령으로 확인합니다. 빈 줄 없이 작성하고 파일명만 출력합니다.

```powershell
$patterns = Join-Path $HOME 'byte-back-stage2-patterns.txt'
git fetch origin main
git grep -l -F -f $patterns origin/main --
git grep -l -F -f $patterns HEAD --
Get-ChildItem public -Recurse -File | Select-String -SimpleMatch -Pattern (Get-Content $patterns -Encoding UTF8) -List | Select-Object -ExpandProperty Path
```

Git grep에서 종료값 1은 일치 없음이며 2 이상은 오류입니다. 배포 파일은 Vercel의 최신 배포 정적 산출물 및 브라우저 Network의 HTML·JS·JSON 응답을 내려받아 같은 원문 파일로 검색합니다. /api/notes의 동적 응답은 의도적으로 가상 자료가 들어 있는 별도 검사 대상입니다. 검사 범위, 날짜, 커밋과 결과를 기록합니다.
6. 비밀값과 변경 파일을 확인하고 저장점 커밋 후 git status와 git log -1을 확인합니다. Git에서 제외된 bundle-notes.json에 원문이나 키 없이 설명을 적고 npm run bundle 실행. artifacts/submission.json과 bundle-notes.json은 커밋하지 않습니다.

## 검증 결과 기록
- 최신 GitHub 및 정적 배포 파일 원문 검색: 미검출. 아래 추가 검증 결과 참조.
- DB 검증 결과: 가상 메모 4건, owner_id uuid, 외래키 0건, RLS 활성화, anon 및 authenticated 읽기 권한 없음, service_role 읽기 가능. 공개 키 요청은 심판 검증 대상입니다.
- 공개 API 잔여 약점: 로그인 및 사용자별 접근 확인이 없는 공개 주소로, 서버 전용 역할을 통해 비로그인 방문자도 가상 메모 네 건을 요청할 수 있습니다. RLS만으로 공개 API의 접근제어가 완성되지는 않습니다.
- 과거 노출: 옛 공개 Git 커밋, 옛 배포, 캐시 및 복제본은 남을 수 있습니다. 최신 정적 파일 변경은 과거 노출 해소를 뜻하지 않습니다.
- 로컬 시험과 자기 점검은 운영 심판 판정이 아닙니다. 실행하지 않은 점검은 완료로 기록하지 않습니다.

## 후속 단계 및 보존
AGENTS.md의 작업 단위와 저장점 규칙을 따릅니다. 후속 인증·정책·탐지는 각 단계의 실제 계약에 맞춰 구현합니다. 기존 ai/threat-intel, decider, detect, xdr 및 제출 묶음 스크립트와 judgeIssuer를 유지합니다.

## 2단계 추가 검증 결과 (2026-12-09)

- Supabase 가상 메모: 4건
- RLS 활성화: true
- anon 읽기 권한: false
- authenticated 읽기 권한: false
- service_role 읽기 권한: true
- 서버 API: HTTP 200
- 공개 data.json: HTTP 404
- 배포 식별 정보: step 2
- GitHub 최신 파일 원문 검색: 미검출 (exit 1)
- 로컬 Git 원문 검색: 미검출 (exit 1)
- 검증 당시 커밋: 834423c343fd799f618133a0c64ec88e9cbec230

### 잔여 보안 위험

/api/notes는 아직 로그인 없이 접근 가능한 공개 API이다.
옛 공개 커밋과 옛 배포가 남을 수 있으므로 과거 노출이 해소된 것은 아니다.
위 결과는 자체 검증이며 심판 판정과 구분한다.

### 정적 자료 및 로컬 시험 검증

- Vercel / : 가상 메모 원문 미검출
- Vercel /notes.js : 가상 메모 원문 미검출
- Vercel /data.json : HTTP 404
- Vercel /aleph.json : 가상 메모 원문 미검출
- 로컬 public 디렉터리 : 가상 메모 원문 미검출
- npm ci : 성공
- npm 패키지 취약점 검사 : 0건
- 로컬 빌드 : 성공
- test:r5 : 2 passed, 0 failed
