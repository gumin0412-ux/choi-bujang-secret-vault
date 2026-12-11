# 학생 자료실의 기기 승인

이 작업본은 학생의 Vercel 원본 API와 Supabase DB에서 독립적으로 기기를 승인합니다. 여기서 기기는 **현재 탭의 임시 P-256 개인키를 사용할 수 있는 브라우저 세션**을 뜻합니다. 하드웨어 증명과 영구적인 물리 기기 식별은 지원 범위 밖입니다. 공식 반 기기 승인·심판 호환성은 미확인입니다. 11단계 저장점 `e48618d`의 설정은 11이며, 이후 작전실 작업본은 12입니다.

## 관리자 설치와 권한 확인

1. 적용 대상 프로젝트와 관리 권한을 먼저 확인합니다. 승인된 시험용 Supabase 프로젝트의 **SQL Editor → New query**에서 기기 마이그레이션을 열어 한 번 실행합니다. 한 트랜잭션에서 승인·증명 테이블 두 개와 함수 하나를 만듭니다. 기존 메모·공지·복구 테이블을 수정하는 구문은 없습니다. [설치 SQL](../db/stage11-devices.sql)
2. 같은 화면에서 별도의 읽기 전용 SQL을 실행합니다. 두 테이블과 함수 각각에 대해 네 역할을 검사한 **12행 모두** `permissions_ok = true`여야 합니다. 두 테이블에는 RLS가 켜져 있습니다. `PUBLIC`, `anon`, `authenticated`는 직접 읽기·쓰기·함수 실행 권한이 없습니다. 서버의 `service_role`은 등록 정보 조회, 주체·공개키 열 삽입과 검증 함수 실행만 할 수 있습니다. 상태 열 수정은 DB 관리자가 수행합니다. [11단계 권한 확인](../db/stage11-check-permissions.sql) · [Supabase 함수 권한](https://supabase.com/docs/guides/database/functions)
3. 기존 메모와 공지의 직접 접근 권한도 기존 SQL의 8행으로 확인합니다. Vercel 함수는 기존 서버 설정 `SUPABASE_URL`과 `SUPABASE_SECRET_KEY`의 연결을 사용합니다. 키가 필요할 때는 관리자가 공식 설정 화면의 비밀 입력란을 이용합니다. [기존 권한 확인](../db/stage10-check-permissions.sql)

## 신청과 관리자 결정

학생이 **자료실 → 로그인 → 기기 승인 요청**을 누르면 요청 번호가 표시됩니다. 관리자는 학생과 별도로 확인한 요청 번호와 **Supabase → Authentication → Users**의 계정 UUID를 대조합니다. SQL 예시의 꺾쇠 문자열은 두 확인값으로 교체합니다. 대기 기한은 신청 후 15분입니다.

```sql
select id, owner_id, status, requested_at, expires_at
from public.stage11_devices
where id = '<요청 번호>'::uuid and owner_id = '<확인한 계정 UUID>'::uuid
  and identity_scope = 'student';
```

확인한 대기 요청 한 건을 승인할 때 **SQL Editor → New query → Run**에서 다음을 실행합니다. 예시의 승인 기한은 8시간입니다. 반환 행이 0개면 번호·소유자·상태·기한을 다시 확인합니다.

```sql
update public.stage11_devices
set status = 'approved', expires_at = clock_timestamp() + interval '8 hours'
where id = '<요청 번호>'::uuid and owner_id = '<확인한 계정 UUID>'::uuid
  and identity_scope = 'student' and status = 'pending' and expires_at > clock_timestamp()
returning id, status, expires_at;
```

대기 신청을 거절할 때는 같은 두 식별자·주체 조건과 `status = 'pending'` 조건으로 `status`를 `denied`로 설정합니다. 이미 승인한 키를 회수할 때는 아래 구문을 사용합니다. 학생 화면에는 이러한 결정 권한이 없습니다.

```sql
update public.stage11_devices set status = 'revoked'
where id = '<요청 번호>'::uuid and owner_id = '<확인한 계정 UUID>'::uuid
  and identity_scope = 'student' and status = 'approved'
returning id, status;
```

학생은 **승인 상태 확인**을 누르거나 열려 있는 탭에서 자동 확인을 기다립니다. 거절·회수·만료 뒤 **새 기기 승인 요청**은 새 키로 대기 신청을 만듭니다. 같은 키의 등록 재시도는 원래 요청 번호만 돌려주며 이전 결정을 유지합니다.

## HTTP와 증명 형식

| 자료실 경로 | 요구 사항과 반환값 |
| --- | --- |
| `POST /api/device/registration` | 기존 검증기를 통과한 로그인과 JSON `{"publicKey":"<공개 SPKI의 base64url>"}`. 다른 필드는 400. 서버가 확인한 주체로 등록하며 응답은 `{"id":"<요청 UUID>"}`. |
| `GET /api/device/registration` | 같은 로그인과 해당 키의 새 서명. 응답은 `status`와 `expiresAt`뿐이다. 대기·승인·거절·회수·만료를 조회할 수 있다. |
| 기존 메모·공지·강사·복원 API | 같은 로그인, 새 서명, DB가 확인한 `approved` 상태를 요구한다. 이후 메모 소유자, 공지 대상, 서버 발급 강사 역할, 백업·복원 대상 검사를 수행한다. |

브라우저는 Web Crypto로 비추출 개인키를 생성하고 공개키만 SPKI DER로 내보냅니다. 서버는 정확한 P-256 공개키 인코딩을 확인합니다. 요청 키와 로그인 토큰은 탭 메모리에만 있으며 로그아웃·새로고침·탭 종료·브라우저 재시작 후 새 승인이 필요합니다. [브라우저 서명](../public/device-proof.js) · [Web Crypto 키 추출 설정](https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/generateKey)

서명 입력은 아래 순서의 **문자열 9개**에 `JSON.stringify`를 적용한 UTF-8 바이트입니다. 구분용 공백·줄바꿈은 없습니다. 서명은 ECDSA P-256/SHA-256이며 64바이트 IEEE P1363 `r || s`를 패딩 없는 base64url로 보냅니다. [서버 검증](../src/device-approval.mjs) · [Node 서명 인코딩](https://nodejs.org/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback)

```text
["vault-device-v1",scope,userId,deviceId,method,target,bodyDigest,issuedAt,proofId]
```

- `scope`는 실제 검증된 학생 신원이면 `student`입니다. 기존 검증기가 확인한 심판 신원은 `judge:<소문자 run UUID>:<a 또는 b>`로 분리합니다. `userId`는 검증한 로그인 주체의 소문자 UUID입니다.
- `deviceId`와 `proofId`는 소문자 UUID v4입니다. `issuedAt`은 Unix 초를 나타내는 10자리 십진 문자열입니다. 헤더는 각각 `x-vault-device`, `x-vault-proof`, `x-vault-time`, `x-vault-signature`입니다.
- `method`는 수신한 HTTP 메서드입니다. `target`은 Node가 받은 origin-form `req.url` 전체로, 경로와 `?` 뒤 쿼리의 순서·중복·이스케이프를 보존합니다. 전달 헤더를 사용하지 않습니다. 개별 자료 ID도 이 경로에서 읽습니다.
- `bodyDigest`는 전달된 **실제 본문 바이트 전체**의 SHA-256을 패딩 없는 base64url로 표현한 값입니다. 본문이 없으면 빈 바이트열을 해시합니다. JSON 공백 한 바이트가 달라져도 서명 검증이 실패합니다. 보호 핸들러는 검증한 바이트에서 파싱한 JSON을 사용합니다. [Vercel Node 요청 스트림 구현](https://github.com/vercel/vercel/blob/main/packages/node/src/serverless-functions/helpers.ts)

서버는 로그인 주체와 등록 번호로 키를 조회해 서명을 확인합니다. 이어 DB 함수가 같은 주체·키의 행을 잠그고 DB 시각 기준 ±60초, 승인 상태와 만료를 확인합니다. `(device_id, proof_id)` 기본키와 `INSERT … ON CONFLICT DO NOTHING`이 한 번의 사용만 허용합니다. 대기 상태의 상태 조회도 증명 ID를 소비합니다. ID는 해당 등록 행이 존재하는 동안 보관합니다. DB 오류는 503, 누락·변조·기한 초과·재사용 증명은 403입니다. 회수 결정이 커밋된 뒤의 승인 검사는 거부되며, 앞서 검사를 통과해 이미 진행 중인 작업은 완료될 수 있습니다. [PostgreSQL 행 잠금](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS) · [PostgreSQL 중복 처리](https://www.postgresql.org/docs/17/sql-insert.html)

## 화면과 검증 범위

로그인 직후에는 메모를 요청하지 않습니다. 서명한 상태 조회에서 승인과 기한을 확인한 뒤 서명한 메모 요청을 보냅니다. 보이는 탭은 대기·승인을 10초마다 다시 확인하며 자료 요청 자체는 매번 검증됩니다. 로그아웃, 탭 숨김, 연결 해제, 권한 실패, 승인 서비스 장애, 만료 또는 회수 확인 시 화면·편집 내용을 지웁니다. 복귀 시 다시 확인하며 이전 응답은 화면에 반영되지 않습니다. 요청과 보호 응답 모두 `no-store`를 사용합니다. 설치용 manifest와 아이콘은 공개 정적 자원입니다.

저장소 루트에서 다음 한 줄을 실행합니다. 개발 의존성 설치에는 `npm.cmd ci`를 사용합니다. 복구 시험은 Git 원본 커밋 `7fcbd68e429fc13342d76e6af7e000fa29ceef83`의 파일과 경로 목록을 읽어 기존 정책 지문과 대조합니다.

```powershell
node --test test/stage11.test.mjs test/stage11-browser-local.test.mjs
```

정상 결과는 승인 기기의 본인 CRUD, 반 공지 조회, 권한이 있는 강사의 공지 작업과 소유자의 지정 메모 복원입니다. 비로그인은 401, 미승인·회수·만료·다른 키·변조·재사용은 403, 승인된 타인의 메모는 404, 학생의 강사 자료 요청은 403이어야 합니다. 독립적으로 생성한 계정·키, 실제 경로 함수와 격리된 PostgreSQL(PGlite)에서 SQL 및 API를 검증합니다. 브라우저 시험은 DOM·로그인 알림을 모의하고 실제 앱 모듈, 서명, 서버 검증을 사용합니다.

이번 로컬 검증에서는 같은 서명으로 경로 함수를 동시에 8번 호출해 쓰기 1건과 403 응답 7건을 확인했습니다. 별도의 루프백 HTTP 시험은 UTF-8 본문의 공백 변경을 거부했습니다. 권한 확인 SQL은 12행 모두 통과했습니다. PGlite는 DB 연결 하나를 사용합니다. Windows 샌드박스에서 추가로 시도한 네이티브 PostgreSQL 서버 실행이 차단되어 두 독립 DB 연결 간의 잠금 대기는 미검증입니다.

| 실행한 로컬 검증 | 결과 |
| --- | --- |
| 11단계 서버·SQL·제출 점검 / 브라우저 fixture | 19/19, 11/11 통과 |
| `decider:test` / `detect:test` | 가상 요청 4/4, 가상 사건 6/6 통과 |
| `recovery:test` / `test:package` / `test:r5` | 27/27, 3/3, 2/2 통과 |
| 전체 `node --test` | 85/85 통과, 건너뜀 0 |
| `npm.cmd run build -- --local` / `git diff --check` | 두 명령 모두 종료 코드 0 |

11단계 자기 점검은 이전 복구·정책·탐지 증거를 포함해 20개로 기록합니다. 가상 승인 요청은 격리된 로컬 결과이며 배포 확인은 실제 요청한 HTTP 응답만 기록합니다. 관리자와 로그인 탭이 필요한 실계정 승인·회수는 수동 시험으로 미실행 표시합니다. 11단계 저장점의 로컬 제출 JSON에는 step 11, 커밋 `e48618d`, 자기 점검 20개와 실계정 승인·회수 미실행이 기록되어 있습니다. [자기 점검](../src/attack-check.mjs)

## 운영 연동 대기

공식 릴레이가 사용하는 경로·기기 식별자와 이 앱의 등록 번호는 별개입니다. 기존 릴레이는 메모 목록·생성, 강사 경로 등을 거부합니다. 원본 웹앱에서 승인 후 이용하는 CRUD와 강사 API는 각 원본 경로의 소유권·역할 검사를 따릅니다. 릴레이 경로 재작성, 서명 전달, `deviceRegistered` 매핑, 추가 인증·사건 전달·접속 회수에 대한 공식 계약은 제공되지 않았습니다. 심판 신원에도 동일한 키 등록·승인·서명 조건을 적용합니다. 실제 접속의 경로·쿼리·본문 바이트가 달라지면 검증이 거부됩니다. [기존 판정기 계약](DECIDER_REQUEST.md) · [기존 경로와 발급자 설정](../aleph.config.json)

11단계 저장점의 작업자 기록에는 DB 권한 검사 20/20이 있습니다. 실계정 승인·회수, 동적 경로·본문의 릴레이 전달, 공식 회차 복구와 심판 판정은 12단계에서 독립적으로 확인하지 못했습니다. `blockedAt`은 `stage10_restore_pending`입니다. 최신 배포 실측과 로컬 검증은 자료실 안내에 있습니다. [12단계 검증 기록](../README.md)

## 이번에 작성하거나 수정한 파일

| 범위 | 파일 |
| --- | --- |
| DB | `db/stage11-devices.sql`, `db/stage11-check-permissions.sql` |
| 서버 인증과 자료 경로 | `src/device-approval.mjs`, `src/notes-api.mjs`, `src/announcements-api.mjs`, `api/device/registration.js`, `api/notes/[id].js`, `api/instructor/announcements/[id].js` |
| 기존 웹앱 | `public/index.html`, `public/notes.js`, `public/device-proof.js` |
| 자기 점검과 과거 백업 시험 | `src/attack-check.mjs`, `scripts/recovery-access-check.mjs`, `scripts/recovery-check.mjs`, `test/stage10-policy-fixture.mjs` |
| 로컬 시험과 개발 의존성 | `test/stage11.test.mjs`, `test/stage11-browser-local.test.mjs`, `test/fixtures/stage11-vault.mjs`, `package.json`, `package-lock.json` |
| 사용 안내 | `README.md`, `docs/STAGE11_DEVICE_APPROVAL.md` |
