# BYTE BACK 방어전 - 10단계 진행 기록

## 2단계 당시 구현 기록
- 1단계는 가상 자료가 공개되던 시작 상태입니다. 2단계는 정적 자료를 학습용 Supabase DB로 옮기는 단계입니다.
- 메모 원문이 포함된 초기화 SQL은 공개 GitHub에 커밋하지 않고 Supabase SQL Editor에서 별도로 실행합니다.
- public.notes의 owner_id(uuid, nullable), 외래키 없음, RLS 활성화, PUBLIC·anon·authenticated 권한 철회 및 service_role SELECT 부여를 SQL Editor에서 확인합니다.
- 화면은 /api/notes를 호출하며 서버는 SUPABASE_URL, SUPABASE_SECRET_KEY 환경변수를 읽습니다. 비밀값을 브라우저·응답·로그·Git에 넣지 않습니다.
- 2단계 이상은 public/data.json을 배포하지 않고 Vercel Git/배포 정보를 검증해 /aleph.json을 생성합니다.

## 2단계 당시 실행 및 검증 순서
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

## 2단계 당시 검증 결과 기록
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

## 3단계 - 진짜 로그인을 붙입니다

### 구현 내용

- Supabase Auth 이메일·비밀번호 로그인 및 로그아웃 화면을 구현했다.
- 공식 Supabase SDK를 사용한다.
- 기존 src/verify-login.mjs로 요청 토큰을 검증한다.
- 브라우저가 전달한 userId 및 role을 인증 근거로 사용하지 않는다.
- 메모 ID를 UUID로 전환하고 기존 정수 ID는 legacy_id에 보존한다.
- 메모 추가 시 서버에서 확인한 사용자 ID를 owner_id에 저장한다.
- 로그인 사용자의 메모 조회 및 추가·수정·삭제 API를 구현했다.

### API 경로

- GET /api/notes
- POST /api/notes
- GET /api/notes/:id
- PUT /api/notes/:id
- DELETE /api/notes/:id

### 남아 있는 보안 약점

개별 메모 요청의 소유권 검증은 아직 구현하지 않았다.
이는 4단계에서 개선할 항목이며 실제 사용자 자료에는 사용하지 않는다.
옛 공개 커밋과 배포에 남은 자료의 과거 노출 한계도 유지된다.

### 검증 방법

- A 계정 로그인 및 로그아웃 상태 확인
- 비로그인 API 요청 HTTP 401 확인
- 정상 로그인 후 메모 조회·추가·수정·삭제 확인
- 삭제된 메모 조회 HTTP 404 확인
- /data.json HTTP 404 확인
- /aleph.json step 3 및 최신 커밋 일치 확인

실제 배포 시험 결과는 실행 후 확인한다.
실행하지 않은 검증은 성공으로 기록하지 않는다.
자체 점검 결과는 심판 판정과 구분한다.

## 4단계 - 개별 메모 소유권 검증

### 구현 내용

- 기존 로그인 인증 기능을 유지한다.
- 개별 메모 조회, 수정, 삭제 시 로그인 사용자 소유권을 검증한다.
- 인증된 사용자 ID와 owner_id가 일치하는 메모만 처리한다.
- 다른 사용자에게 속한 메모는 접근을 거부한다.
- 기존 가상 메모와 인증 발급자 설정을 유지한다.

### 검증 기준

- 비로그인 요청: HTTP 401
- 본인 메모 조회: HTTP 200
- 본인 메모 생성: HTTP 201
- 본인 메모 수정 및 삭제: HTTP 200
- 타인 소유 메모 접근: HTTP 404
- 존재하지 않는 메모: HTTP 404
- 정적 data.json: HTTP 404

### 검증 한계

- 실제 실행하지 않은 검증은 미실행으로 기록한다.
- 자체 점검 결과는 운영 심판의 판정과 구분한다.
- 과거 공개 커밋 및 배포 자료의 노출 한계는 유지된다.

## 4단계 추가 자체 검증 결과

- npm ci: 성공
- 패키지 취약점 검사: 0건
- 로컬 빌드: 성공
- test:r5: 2건 통과, 실패 0건
- 비로그인 API 접근: HTTP 401
- 잘못된 토큰 접근: HTTP 401
- 공개 data.json: HTTP 404
- CSP 및 nosniff: 정상
- 배포 단계: step 4
- 검증 당시 Git 및 배포 커밋: 4215e0a
- 메모 목록 및 개별 메모 소유권 필터: 구현 확인
- A/B 계정 DB 소유권: 미검증
- 계정별 실제 접근제어 시험: 미검증
- 제출 묶음 생성: 성공

자체 검증 결과는 운영 심판의 판정과 구분한다.
과거 공개 커밋 및 배포 자료의 노출 한계는 유지된다.


## 5단계 - 자료 요청을 서버 한곳으로 모읍니다

### 현재 구현

- Supabase Auth 로그인 및 로그아웃 유지
- 브라우저의 Supabase 직접 메모 자료 호출 없음
- 모든 브라우저 메모 CRUD는 서버 API를 사용
- 기존 서버 로그인 및 소유권 검사 유지
- 서버 전용 환경변수 설정 유지
- aleph.config.json step 5 설정
- originalApiUrl에 쿼리 없는 원본 자료 HTTPS 경로 등록

### 검증 결과

- 브라우저 직접 자료 호출 검사: 없음
- 기존 API 문법 검사: 통과
- 로컬 빌드: 성공
- test:r5: 2건 통과, 실패 0건
- PUBLIC, anon, authenticated 직접 권한 제거: 확인 필요
- service_role CRUD 권한 유지: 확인 필요
- A/B 계정 기존 메모 보존: 확인 필요
- 권한 변경 전후 서버 CRUD 시험: 미검증
- 원본 API anon 키 요청: 운영 심판 검증 대상

### 현재 실행 방법

1. Supabase SQL Editor에서 메모 테이블 권한 확인
2. 자료실에서 로그인 후 본인 메모 CRUD 시험
3. npm.cmd run build -- --local
4. npm.cmd run test:r5
5. Vercel 최신 배포와 Git 커밋 일치 확인
6. npm.cmd run bundle

자체 점검은 운영 심판 판정과 구분한다.
실행하지 않은 시험은 성공으로 기록하지 않는다.
과거 공개 커밋 및 배포 자료의 노출 한계는 유지된다.


## 추가 과제 1 - 무차별 로그인 공격 탐지

### 구현 내용

- Wazuh 학습용 경보 읽기 모듈 구현
- MITRE ATT&CK T1110.001 및 T1110.003 기반 패턴 작성
- 독립 실행 가능한 decide(alert) 구현
- 확신도에 따른 block, alert, record 분류
- 임시 거부 규칙 후보 생성
- 만료 시각 및 근거 경보 번호 기록
- 알림 로그 생성
- 기존 ZTNA 판정기 및 원본 경보 보존

### 로컬 검증 결과

- 원본 경보: 28건
- 추출 결과: 28줄
- block: 8건
- alert: 11건
- record: 9건
- 자체 검사 정상 경보 오차단: 0건
- 임시 거부 규칙 후보: 8건
- 최근 실행 알림 기록: 19건
- JavaScript 문법 검사: 통과
- decide 함수 export: 정상
- decide.mjs import 문: 없음
- result.json 생성: 성공
- 실제 ZTNA 연결: 미완료
- 정상 ZTNA 요청 통과 시험: 미실행

### 실행 방법

npm.cmd run xdr:run -- brute-force

node xdr/brute-force/respond.mjs

자체 검증 결과는 운영 심판 판정과 구분한다.


## 추가 과제 - 웹 주입 공격 탐지

- MITRE ATT&CK T1190 기반 공격 패턴 작성
- 원본 경보: 26건
- block: 8건
- alert: 9건
- record: 9건
- 자체 검사 정상 이벤트 오차단: 0건
- 임시 거부 규칙 후보 생성
- 기존 원본 경보 및 ZTNA 규칙 보존
- 실제 ZTNA 연결: 미완료

실행 방법:
npm.cmd run xdr:run -- web-injection
node xdr/web-injection/respond.mjs

자체 검증 결과는 운영 심판 판정과 구분한다.

## 6단계 - 등록한 기기만 자료실에 들어옵니다

### 구현 내용

- 학생 판정기 요청 및 응답 계약 v1 유지
- RULE_IDS에 device_registered 규칙 등록
- 운영 엔진에서 확인한 deviceRegistered 값 사용
- 등록 기기의 정상 요청 허용
- 미등록 또는 등록 상태 누락 요청 거부
- 거부 이유 코드: device_not_registered
- 기존 로그인, 소유권 검사 및 XDR 코드 보존

### 확인 순서

1. node --check src/decider.mjs
2. npm.cmd run decider:test
3. 등록 기기의 정상 요청 통과 확인
4. 미등록 기기의 가상 요청 거부 확인
5. 등록 상태 누락 및 비정상 값 거부 확인
6. npm.cmd run test:r5
7. npm.cmd run bundle

### 검증 범위

- 로컬 가상 요청 검증과 운영 심판 판정을 구분한다.
- 실제 운영 심판 검증은 별도로 수행한다.
- 인증서, CA, 서명 키를 새로 생성하지 않는다.
- test:package의 기존 시작 틀 API 목록 불일치는 별도 확인 대상으로 남긴다.

### 6단계 자체 검증 결과 (2026-12-11)

- JavaScript 문법 검사: PASS
- device_registered 규칙 등록: PASS
- 등록 기기 정상 요청: PASS
- 미등록 기기 요청 거부: PASS
- 등록 상태 누락 거부: PASS
- null 등록 상태 거부: PASS
- 문자열 등록 상태 거부: PASS
- 숫자 등록 상태 거부: PASS
- 추가 입력 검증: 6/6 PASS
- decider:test: PASS
- test:r5: 2/2 PASS
- 로컬 빌드: PASS
- aleph.config.json: step 6 확인
- fixture:7: 7단계 구현 전 상태
- test:package: 기존 시작 틀 API 목록 불일치
- 실제 등록 기기 접속 검증: 미실행
- 운영 심판 판정: 미검증
- 최종 제출 묶음: 생성 전


### 6단계 제출 자기 점검 보완

- attack-check.mjs의 6단계 지원 추가
- 등록 기기 가상 요청: PASS
- 미등록 기기 가상 요청: PASS
- 등록 상태 누락 가상 요청: PASS
- 비정상 등록 상태 가상 요청: PASS
- 기존 HTTP 자기 점검 보존
- 실제 운영 기기 접속 시험과 로컬 자기 점검은 구분한다.



## 7단계 - 평소와 다른 접속은 다시 확인합니다

- 기존 device_registered 규칙 유지
- step_up_required 규칙 추가
- 가상 접속 정보의 출처 구분
- 누락된 접속 정보를 임의로 생성하지 않음
- 복합 이상 접속 추가 인증 판정
- 가상 재인증 이후 요청 재판정
- fixture:7 PASS
- decider:test PASS
- test:r5 PASS
- 로컬 빌드 PASS
- 실제 운영 재로그인 연동: 미실행
- 운영 엔진의 위조 헤더 차단 실측: 미실행
- 운영 심판 판정: 미검증
- test:package 기존 시작 틀 불일치: 별도 확인

검증 명령:
npm.cmd run fixture:7
npm.cmd run decider:test
npm.cmd run test:r5
npm.cmd run bundle


## 8단계 - 자료마다 갈 수 있는 구역을 나눕니다

- 기존 기기 등록 및 추가 인증 규칙 유지
- resource_authorization 규칙 추가
- 메모 및 공지 자원 ID 분리
- 개별 메모 경로 판정 허용
- 전체 메모 목록 경로 판정 거부
- 반 공지 GET 허용 및 쓰기 거부
- 강사 자료 및 알 수 없는 경로 판정 거부
- 기존 서버 메모 소유권 검사 유지
- 서버 관리 정보로 강사 권한 확인
- 화면 메뉴 및 기존 메모 주소 유지
- 8단계 로컬 판정 시험 19/19 PASS
- fixture:7 PASS
- decider:test PASS
- test:r5 PASS
- 로컬 빌드 PASS

실제 계정별 교차 접근 및 강사 관리 API 검증은 별도 실측 대상.
운영 심판 판정과 실제 운영 권한 검증은 미검증.
test:package 기존 시작 틀 불일치는 별도 확인.


## 9단계 - 도플갱어를 찾고 권한을 거둡니다

### 구현 내용

- src/detect.mjs의 detect(events) 구현
- at, method, identity.sub 세 값만 사용
- 같은 사용자 GET 사건을 시각순으로 정렬
- 10분 이동 창에서 120건 초과 탐지
- 정확히 120건은 observe
- 121건 이상은 propose_revocation
- 다른 사용자와 GET 이외 사건은 합산하지 않음
- 정확한 반환 객체 계약 유지
- 메모 내용, 토큰, 실명 저장 및 출력 없음
- 기존 판정기, API, 화면, 허용 경로 보존
- 실제 회수 API 및 기기 권한 변경 없음

### 로컬 검증

- detect:test: 6/6 PASS
- 추가 시험: 16/16 PASS
- fixture:7: PASS
- decider:test: PASS
- test:r5: PASS
- 로컬 빌드: PASS

### 실행 방법

npm.cmd run detect:test
node --test test/stage9.test.mjs
npm.cmd run bundle

### 검증 한계

- 10분 경계에 정확히 걸치는 사건은 포함한다.
- 운영 엔진 사건 전달 및 실제 접속 회수는 미실행.
- 운영 심판 판정은 미검증.
- 기존 8단계 실제 계정별 권한 시험은 별도 실측 대상.
- test:package 기존 시작 틀 불일치는 별도 확인.
- 자체 점검과 운영 심판의 판정을 구분한다.

## 10단계 진행 및 검증 기록

아래는 정책과 시험 메모를 백업한 당시의 기록입니다. 이번 복원 시험 결과는 이 절 마지막에 있습니다.

- 안전 정책 기준 버전: 7fcbd68e429fc13342d76e6af7e000fa29ceef83
- SHA256 Manifest 검증 완료
- 안전 사본 12개 무결성 검증 완료
- 시험 사본 12개 복원 및 해시 검증 완료
- 기존 운영 정책 보존 확인
- Vercel 10단계 배포 식별 정보 확인
- DB 정책 JSON 백업 및 SHA256 검증 완료
- notes 및 announcements RLS 활성화 확인
- 기존 메모 5건 보존 확인
- 비로그인 Notes API: HTTP 401
- 비로그인 Announcements API: HTTP 401
- 세부 권한 및 실제 메모 복원 검증은 별도 진행
- 시험 메모 복원 및 소유권 검증: 미확인
- 최종 제출 묶음: 미완료

### 10단계 시험 메모 백업 검증

- 시험 메모 JSON 백업 완료
- 필수 데이터 항목 검사 통과
- 백업 파일 SHA256 무결성 검사 통과
- 메모 원문 및 소유자 정보는 Git 저장소 외부에 보관
- 실제 복원 및 소유권 대조는 미실행

### 10단계 시험 메모 한 건 복원하기

로컬 연습은 `npm.cmd run recovery:test`로 실행합니다. 가상 메모로 원래 소유자 복원, 중복 실행, 파일 변조 및 다른 소유자의 기존 메모와 충돌하는 경우를 검사합니다.

실제 복원에는 저장소 밖에 보관한 UTF-8 JSON 백업과 백업 당시에 별도로 기록한 SHA-256이 필요합니다. 백업은 메모 한 행 또는 한 행짜리 배열이며, `id`, `owner_id`, `title`과 본문 열이 필요합니다. 본문은 `content` 또는 이전 형식의 `body`로 읽으며, 둘 다 있으면 값이 같아야 합니다. `legacy_id`, `created_at`, `updated_at`이 있으면 함께 복원하고 대조합니다.

자료실 운영자가 기존 서버 전용 환경변수 `SUPABASE_URL`, `SUPABASE_SECRET_KEY`가 설정된 환경에서 실행합니다. 키가 필요하면 사용하는 환경의 공식 비밀 설정란에 입력하세요. PowerShell에서 `$backupPath`에는 비공개 백업 파일 경로, `$savedSha256`에는 백업 당시의 SHA-256을 지정합니다.

```powershell
npm.cmd --silent run recovery:restore -- "$backupPath" "$savedSha256"
```

명령은 설정된 자료실에 원래 ID와 소유자로 한 건을 추가한 뒤 다시 읽어 대조합니다. 같은 행이 이미 있으면 일치를 확인하고 종료합니다. 해시 오류, 다른 소유자 또는 기존 내용과의 충돌은 실패로 표시하며 기존 행은 보존합니다.

화면 확인은 **자료실 → 로그인 → 가상 메모**에서 합니다. 원래 소유자의 계정에는 복원한 시험 메모가 보여야 합니다. 다른 계정의 목록에서는 해당 메모가 숨겨지고 개별 메모 조회는 HTTP 404, 로그아웃 상태의 조회는 HTTP 401이어야 합니다.

### 10단계 복구 자기 점검

`npm.cmd run recovery:test`는 외부 계정 없이 실행합니다. `npm.cmd run bundle`도 가상 DB에 복원 요청을 보내 최초 복원, 재실행, 해시 오류, 소유자 충돌의 결과를 기록합니다. 배포 자료실에는 임의의 메모 ID로 비로그인 GET을 보내 응답 상태만 기록합니다.

운영 DB 권한은 해당 자료실의 **Supabase → SQL Editor → New query**에서 아래 SQL을 붙여넣고 **Run**을 눌러 확인합니다. 두 테이블과 네 역할의 조합인 8행에서 `rls_enabled`와 네 개의 `*_ok`가 모두 참이어야 합니다. 공개 역할의 직접 읽기·쓰기는 거부되고, `service_role`은 메모 CRUD와 공지 읽기 및 공지의 `title`, `body` 수정 권한을 가져야 합니다. [권한 확인 SQL](db/stage10-check-permissions.sql)

| 확인 항목 | 이번 실행 결과 |
| --- | --- |
| 로컬 복원 시험 | 13건 통과. 해시가 다른 백업의 DB 요청은 0건이었고 소유자가 다른 동일 ID의 행은 보존됨 |
| 임시 PostgreSQL과 자료실 API | 시험 행 복원·재실행 후 가상 소유자 200, 다른 사용자 404, 비로그인 401. 소유자 목록에만 표시됨 |
| 권한 확인 SQL | 임시 PostgreSQL의 기대 권한 8행 일치. 공개 열 읽기 권한, 과도하거나 누락된 공지 수정 권한, RLS 해제를 각각 감지 |
| 배포 자료실 | 임의 ID로 보낸 비로그인 개별 메모 GET이 HTTP 401을 반환 |
| 운영 DB와 두 시험 계정 | 비공개 백업의 실제 복원, 계정별 열람 및 운영 DB 권한 대조는 미실행 |
