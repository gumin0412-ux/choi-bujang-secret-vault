# 케셰브 보안 Agent 학생용 실행 설명서

## 1. 목적과 지원 범위

케셰브는 사용자가 자신의 로그인 정보, 등록 기기, 현재 세션,
업무 앱 접근 판정과 접속·XDR 보안 기록을 확인하는 로컬 보안 Agent이다.

AI 설명은 사건의 근거를 이해하기 위한 참고 정보다.
AI 제안만으로 보안 조치가 실행되지 않는다.
조치 요청 접수와 연동 시스템의 실제 효과 관측을 구분한다.

설치 패키지 조회는 정확한 설치 버전에 대한 OSV의 알려진
취약점 정보를 보여 준다. 조회 결과가 없더라도 전체 안전을 보장하지 않는다.

현재 실제 SDP 연동, AI 사용 권한, 조치 집행 및 OSV 조회 대상은
운영 환경의 준비 상태에 따라 이용 가능 여부가 달라진다.

## 2. 실행 환경과 버전

| 항목 | 기준 및 확인 결과 |
|---|---|
| 애플리케이션 | 케셰브 |
| 패키지 이름 | alekov-client-starter |
| 애플리케이션 버전 | 0.2.21 |
| 실행 환경 | Windows PC, Windows PowerShell |
| 수업 기준 Node.js | 24.19.0 |
| 시작 도구 허용 범위 | Node.js 22~24 |
| 문서 작성 PC의 Node.js | v26.14.0 |
| 문서 작성 PC의 npm | 11.21.3 |
| 문서 작성 PC의 Git | git version 2.56.1.windows.2 |
| 문서 작성 PC의 PowerShell | 5.1.26100.10248 |
| 브라우저 | Microsoft Edge에서 로컬 앱 표시 확인 |
| 기본 주소 | http://127.0.0.1:5189/ |

문서 작성 PC의 버전은 문서를 생성할 때 명령으로 조회한 값이다.
Node.js 설치 버전과 공식 실행 도구에서 사용하는 버전은 다를 수 있다.
지원 범위를 벗어난 기본 Node.js 버전은 앱 실행 지원 버전으로 간주하지 않는다.

별도 모의 검증 환경에서는 Node.js 24.24.0과 Chromium으로
예제 화면 표시와 학생 함수 동작을 점검했다.
이 결과는 Windows 운영 연결이나 새 PC 전체 재현을 의미하지 않는다.

## 3. 실제 작업 폴더

Git 최상위 폴더는 keshev-stage13-submit이다.
케셰브 실행 폴더는 그 아래 on-client이다.

다음 표의 경로는 Git 최상위 폴더를 기준으로 한다.

| 경로 | 역할 |
|---|---|
| README.md | 전체 프로젝트와 학생 작성 단계 요약 |
| package-lock.json | 저장소 최상위 기존 프로젝트의 의존성 잠금 파일 |
| on-client/package.json | 케셰브 버전, 실행 명령, Node.js 기준 |
| on-client/README.md | 제공된 시작 틀 안내 |
| on-client/tools/start-alekov.ps1 | 공식 Windows 실행 도구 |
| on-client/src/server.mjs | 로컬 HTTP 서버와 API 처리 |
| on-client/src/engine.mjs | 접근 제어·보안 기록 엔진 연결 |
| on-client/src/engine/sdp-host.mjs | SDP 호스트 연동 |
| on-client/src/ai/service.mjs | AI 연결 점검과 설명 처리 |
| on-client/src/actions/service.mjs | 조치 요청 및 결과 처리 |
| on-client/src/vulnerabilities/project-scan.mjs | 설치 패키지 확인과 취약점 조회 |
| on-client/public/index.html | 제공된 화면 구조 |
| on-client/public/app.js | 조회, 취소, 상태 전달, 화면 갱신 |
| on-client/public/vulnerabilities-view.mjs | 패키지 조회 응답 검증과 제공 화면 |
| on-client/student/extension.mjs | 학생이 구현한 화면 표시 함수 |
| on-client/docs/STUDENT_RUNBOOK.md | 학생 작성 실행 설명서와 구성도 |

## 4. 설치와 실행 준비

Windows에서 Git, Node.js와 npm, 브라우저를 준비한다.
Node.js는 수업 기준인 24.19.0을 권장한다.
공식 설치 안내는 https://nodejs.org/ 에서 확인한다.

기존 프로젝트 폴더와 Git 기록을 보존한다.
13~22단계는 같은 프로젝트에서 이어서 작업한다.

케셰브의 on-client/package.json에는 외부 npm 의존성이 없다.
기본 실행을 위해 on-client에서 npm install이나 npm ci를 할 필요가 없다.
저장소 최상위의 기존 프로젝트 의존성과 케셰브의 실행 환경은 구분한다.
취약점 확인을 위해 패키지 버전을 임의로 변경하지 않는다.

파일 탐색기에서 Git 최상위 프로젝트 폴더를 열고,
주소 표시줄에 powershell을 입력한 뒤 Enter를 누른다.

현재 프로젝트를 사용하는 PC에서는 다음 명령으로 이동할 수 있다.

```powershell
Set-Location "$HOME\keshev-stage13-submit"
git status --short --branch
git log -1 --oneline
Set-Location .\on-client
```

다른 PC에서는 실제 Git 최상위 폴더를 연 다음
Set-Location .\on-client 명령을 실행한다.

실행 위치와 버전을 확인한다.

```powershell
Get-Location
Test-Path .\package.json
Test-Path .\tools\start-alekov.ps1
node --version
npm.cmd --version
git --version
$PSVersionTable.PSVersion
npm.cmd run check
```

두 파일 확인 결과는 True여야 한다.
npm.cmd run check는 학생 JavaScript 문법을 확인한다.
문법 검사를 통과해도 실제 연결이나 과제 통과를 의미하지 않는다.

## 5. 공식 실행 방법

### 5.1 기본 실행

on-client 폴더에서 다음 명령을 사용한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\start-alekov.ps1
```

ExecutionPolicy 옵션은 해당 PowerShell 실행에 적용된다.
PC의 영구 실행 정책을 변경하지 않는다.

현재 PC의 기본 Node.js가 지원 범위를 벗어난 경우에는
기존 작업에서 사용한 다음 실행 방법을 이용할 수 있다.
npm이 지정한 Node.js 버전을 준비할 때 네트워크가 필요할 수 있다.

```powershell
npm.cmd exec --yes --package=node@24.19.0 -- powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\start-alekov.ps1
```

두 실행 명령 중 환경에 맞는 하나를 사용한다.

정상 시작 시 다음 안내를 확인한다.

- 케셰브가 켜졌습니다.
- 브라우저에서 http://127.0.0.1:5189/ 을 여세요.
- 서버가 응답한 것만 확인했습니다. AI 연결 상태는 화면에서 따로 확인해 주세요.

브라우저에서 http://127.0.0.1:5189/ 을 연다.
보호 현황, 업무 앱, 보안 기록 메뉴와 학생 구현 영역을 확인한다.
기본 실행 시 기존 엔진 연결이 없으면 연결 없음으로 표시될 수 있다.

### 5.2 예제 실행과 기본 npm 명령

공식 실행 도구로 실행 중인 서버와 같은 포트를 중복 사용하지 않는다.

```powershell
npm.cmd run demo
```

예제 데이터로 화면을 점검한다.
실제 계정, SDP, AI 연결 또는 실제 보안 조치 성공을 증명하지 않는다.

```powershell
npm.cmd start
```

package.json의 start 명령은 node src/server.mjs를 실행한다.
계정 연결을 위한 자동 준비가 필요하면 공식 start-alekov.ps1을 사용한다.

### 5.3 종료와 재실행

1. 일반 실행은 서버를 실행한 PowerShell 창에서 Ctrl+C를 누른다.
2. 브라우저를 새로 고쳐 기존 서버가 종료되었는지 확인한다.
3. 다시 실행할 때는 같은 on-client 폴더에서 공식 실행 명령을 사용한다.
4. 브라우저에서 시작 메시지에 나타난 주소를 다시 연다.

백그라운드로 실행하려면 공식 실행 도구의 -Background 옵션을 사용한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\start-alekov.ps1 -Background
```

백그라운드 실행을 종료할 때는 실행 도구가 안내한 프로세스와
실제 케셰브 실행 프로세스를 확인한 뒤 작업 관리자에서 종료한다.
다른 Node.js 프로그램을 일괄 종료하지 않는다.

## 6. 시스템 구성도

다음 구성도는 제공 코드의 모듈 관계와 요청 흐름을 표현한다.
운영 연동 경로의 존재와 실제 계정의 연결 성공은 별도로 확인한다.

```mermaid
flowchart TD
    U["사용자 브라우저"]
    P["public/index.html 및 public/app.js"]
    V["학생 화면 student/extension.mjs"]
    S["로컬 앱 서버 src/server.mjs"]
    E["접근 제어 엔진 src/engine.mjs"]
    D["SDP 호스트 src/engine/sdp-host.mjs"]
    X["접근 제어 및 XDR 시스템"]
    A["AI 서비스 src/ai/service.mjs"]
    G["CLCO 수업용 AI 게이트웨이"]
    R["조치 서비스 src/actions/service.mjs"]
    H["지원되는 연동 시스템 집행 경로"]
    C["패키지 검사 src/vulnerabilities/project-scan.mjs"]
    L["승인된 프로젝트의 package-lock.json 및 node_modules"]
    O["OSV 알려진 취약점 데이터베이스"]

    U --> P
    P -->|"로컬 API 요청"| S
    S -->|"조회 결과와 오류"| P
    P -->|"검증된 입력"| V
    V -->|"DOM 반환"| P
    S --> E
    E --> D
    D <-->|"연동 설정이 준비된 경우"| X
    S --> A
    A <-->|"계정 및 앱 권한 필요"| G
    S --> R
    R <-->|"지원 조치와 사람 확인 필요"| H
    S --> C
    C -->|"설치 메타데이터 대조"| L
    C <-->|"승인된 공개 패키지와 정확한 버전"| O
```

### 데이터 흐름

1. 브라우저는 로컬 앱 서버에서 제공하는 화면을 연다.
2. public/app.js가 필요한 로컬 API를 호출한다.
3. 서버는 해당 엔진 또는 서비스에 요청을 전달한다.
4. 제공 화면은 응답 형식과 현재 요청 상태를 확인한다.
5. 학생 함수는 전달받은 데이터로 DOM 요소를 생성한다.
6. 제공 화면은 이전 학생 표시를 새 요소로 교체한다.

학생 화면에서 외부 AI 회사나 OSV에 직접 요청하지 않는다.
학생 함수는 인증 티켓이나 비밀 설정을 보관하지 않는다.

### 주요 API와 처리 경계

| 경로 | 처리 내용 |
|---|---|
| /api/me | 현재 로그인 정보 |
| /api/apps | 업무 앱 목록 |
| /api/events | 접속 및 XDR 기록 |
| /api/devices | 등록 기기 |
| /api/sessions | 현재 검증된 세션 |
| /api/diagnostics | 도움정보에 사용하는 진단 결과 |
| /api/ai/check | AI 연결 점검 |
| /api/ai/explain | 별도 요청에 따른 사건 설명 |
| /api/vulnerabilities | 승인된 설치 패키지 취약점 조회 |

OSV 공개 조회 주소는 https://api.osv.dev/v1/querybatch 이다.
공개 조회가 승인된 패키지만 서버가 처리한다.
개인 프로젝트 경로나 비공개 패키지 이름을 임의로 전송하지 않는다.

## 7. 제공 기능과 학생 구현 구분

### 제공 코드

| 제공 영역 | 담당 기능 |
|---|---|
| tools/start-alekov.ps1 | 실행 환경 검사, 계정 연결 준비, 서버 실행 |
| src/server.mjs | HTTP 처리와 서비스 연결 |
| public/index.html | 메뉴, 입력 요소, 제공 버튼, 학생 표시 영역 |
| public/app.js | 요청, 취소, 응답 처리, 새로고침, 학생 함수 호출 |
| engine 및 ai 모듈 | 기존 시스템과 AI 서비스 연결 |
| actions 모듈 | 사람 확인과 조치 요청 처리 |
| vulnerabilities 모듈 | 설치 메타데이터 대조 및 OSV 조회 |

### 학생 작성 부분

학생 코드는 student/extension.mjs의 createStudentView에서 반환하는
화면 표시 함수로 구성한다.

| 단계 | 함수 | 입력과 구현 내용 |
|---|---|---|
| 13 | renderIdentity | me, devices, sessions를 받아 현재 계정과 기기·세션 표시 |
| 14 | renderDecision | status, mode, data, error, appId를 받아 접근 판정과 이유 표시 |
| 15 | renderEvents | 보안 기록 목록, 최신순 정렬, 필터, 사건 상세와 근거 표시 |
| 16 | renderStatus | devices, sessions, notifications, diagnostics, mode로 오류·빈 상태·도움정보 표시 |
| 17 | renderAiConnection | 연결 상태, 권한 종류, 모델 수, 확인 시각과 오류 구분 |
| 18 | renderExplanation | event, explanation, checkedAt으로 사건별 AI 설명·근거·규칙·미실행 제안 표시 |
| 19 | renderAction | status, event, actionId, target, receipt, observation 등으로 조치 진행과 효과 확인 구분 |
| 20 | renderVulnerabilities | status, mode, data, error로 정확한 설치 버전과 OSV 결과 표시 |

학생 함수는 createElement와 textContent로 표시한다.
제공 서버, 요청 처리 코드, 판정 규칙, 인증 설정은 학생 표시 코드와 분리한다.

### 주요 관측 범위

- 등록 기기는 본인 소유이며 회수되지 않은 기기 최대 100개이다.
- 세션은 현재 검증된 연결 한 개를 대상으로 한다.
- 보안 기록은 제공 화면이 전달한 조회 범위만 표시한다.
- unknown 상태는 확인 불가로 표시한다.
- AI 연결 점검과 실제 사건 설명 실행 결과를 구분한다.
- 접수 응답 ACK만으로 실제 효과를 확인했다고 표시하지 않는다.
- succeeded 상태이고 observation.effectApplied가 true일 때만 효과 확인으로 표시한다.
- none_found는 해당 OSV 조회 범위에서 알려진 항목이 없다는 의미다.

## 8. 화면 확인 순서

### 8.1 보호 현황

1. 브라우저에서 보호 현황을 연다.
2. 현재 로그인과 학생 구현 표시를 비교한다.
3. 내 기기, 내 세션, 학생 상태·알림 표시를 확인한다.
4. 연결 오류가 있으면 오류를 읽고 위쪽 다시 불러오기를 직접 누른다.
5. 조회에 성공한 경우 기존 오류가 사라지는지 확인한다.

도움정보 불러오기 후 학생 영역의 도움정보 복사를 사용한다.
복사 항목은 requestId, component, version, checkedAt,
engine.mode, engine.code로 제한한다.

### 8.2 업무 앱과 보안 기록

업무 앱에서 접근 판정 결과와 이유를 확인한다.
보안 기록에서 기록 종류, 업무 앱, 접속 상태 필터를 확인한다.
사건 상세에서 사건 ID, 근거, 규칙과 상태가 현재 선택과 맞는지 비교한다.

### 8.3 계정과 AI 연결

공식 실행 도구를 사용한 환경에서 진행한다.

1. 보호 현황의 계정 연결 확인에서 계정 연결 시작을 누른다.
2. 계정 확인 페이지 열기를 사용하고 본인 계정과 확인 번호를 대조한다.
3. 포털 승인 후 로그인 확인 완료를 누르고 현재 로그인 확인을 사용한다.
4. AI 연결 시작과 승인 페이지 열기를 순서대로 사용한다.
5. 승인했으며 연결 확인을 누른다.
6. 연결이 준비된 경우 현재 API 연결 점검을 사용한다.

test는 시험 연결이다.
verified는 해당 시각의 앱 권한과 모델 응답 확인이다.
모델 목록 조회만으로 사건 설명까지 실행했다고 판단하지 않는다.

워크벤치 AI는 학습과 구현을 돕는다.
앱 내부 AI는 사용자가 선택한 보안 사건의 설명을 제공한다.
ALEPH 판정 AI는 제출한 커밋을 과제 기준과 대조한다.

실제 유료 설명 요청을 점검 목적으로 반복하지 않는다.

### 8.4 조치 상태

보안 기록의 학생 조치 상태 표시를 확인한다.
지원 조치가 없는 경우 조치 준비 버튼이 표시되지 않는 것이 정상이다.

prepared는 준비됨·미실행이다.
executing은 서버 전달 중이며 pending은 접수·처리 중이다.
unknown은 결과를 단정할 수 없는 상태다.
결과가 불명확할 때는 조치를 중복 전송하지 않고 원천 결과만 재조회한다.
조치 화면 취소는 이미 전달된 조치의 효과를 되돌리지 않는다.

시험을 위한 실제 집행은 요청하지 않는다.

### 8.5 설치 패키지와 취약점

보호 현황에서 설치 패키지 조회를 직접 누른다.
조회 중에는 패키지 조회 취소를 사용할 수 있다.

| 상태 | 해석 |
|---|---|
| complete | 조회 대상 전체 처리 |
| partial | 일부 조회 실패, 이미 받은 취약점 ID 유지 |
| not_checked | 승인된 공개 조회 대상이 없는 미조회 상태 |
| not_configured | 조회 대상 프로젝트 설정 필요 |
| unverifiable | 잠금 파일 또는 조회 결과 확인 불가 |
| known_vulnerabilities | 알려진 취약점 항목 있음 |
| none_found | 조회 범위에서 알려진 항목 없음 |

실제 조회 결과가 제공된 경우 담당자가 지정한 프로젝트의
package-lock.json과 설치된 node_modules의 package.json에서
동일한 패키지 한두 개의 정확한 version을 화면과 비교한다.
package.json의 버전 범위를 설치된 정확한 버전으로 사용하지 않는다.

조회 대상 설정과 공개 패키지 허용 목록은 담당자가 준비한다.
학생이 임의로 조회 대상을 확대하거나 패키지를 낮추지 않는다.

## 9. 장애 확인 및 복구

| 증상 또는 오류 | 확인 순서 | 복구 방법 |
|---|---|---|
| Node.js 명령을 찾을 수 없음 | node --version 확인 | Node.js 24.19.0 설치 후 새 PowerShell 실행 |
| 지원 범위 밖 Node.js | node --version과 실행 도구 메시지 비교 | 지원 버전 또는 문서에 기재한 지정 버전 실행 방법 사용 |
| 앱 폴더 오류 | Get-Location과 package.json 확인 | on-client 폴더로 이동 |
| 5189 포트 사용 중 | 기존 케셰브 실행 여부 확인 | 기존 앱을 사용하거나 실행 도구에 -Port 5190 지정 |
| ERR_CONNECTION_REFUSED | 서버 창과 포트 수신 상태 확인 | 같은 앱 폴더에서 공식 실행 도구 재실행 |
| ENGINE_NOT_CONNECTED | 로컬 서버 응답과 기존 시스템 연결 상태를 분리해 확인 | 담당자에게 SDP 연결 설정과 제공 여부 확인 |
| NATIVE_HOST_DISABLED | 공식 시작 도구 사용 여부와 실행 모드 확인 | 데모 종료 후 공식 실행 도구 사용, 계속되면 담당자 확인 |
| AI 권한·인증 오류 | 본인 계정 승인과 앱 사용 권한 확인 | 담당자 확인 후 직접 재점검 |
| AI 시간 초과·취소 | 현재 요청 상태와 이전 결과 제거 확인 | 잠시 뒤 사용자가 직접 다시 점검 |
| CONTRACT_MISMATCH | 제공 응답 형식 확인 실패 여부 확인 | 임의로 정상 처리하지 않고 다시 조회하거나 담당자 확인 |
| 패키지 조회 실패 | 전체 조회 상태와 오류 메시지 확인 | 설정 상태 확인 후 사용자가 직접 재조회 |
| not_configured | 승인된 프로젝트 설정 여부 확인 | 담당자에게 조회 대상 준비 여부 확인 |
| not_checked | 승인된 공개 패키지 존재 여부 확인 | 설정을 임의 변경하지 않고 미조회로 기록 |
| 결과 불명(unknown) | 현재 사건과 요청 ID 확인 | 조치 재전송 없이 원천 결과만 재조회 |

기본 포트 진단 명령은 다음과 같다.

```powershell
Get-NetTCPConnection -LocalPort 5189 -State Listen -ErrorAction SilentlyContinue
(Invoke-WebRequest -Uri "http://127.0.0.1:5189/" -UseBasicParsing -TimeoutSec 10).StatusCode
```

HTTP 200은 로컬 화면 서버가 응답했다는 뜻이다.
접근 제어 엔진, AI 연결 또는 실제 조치 집행 성공과 구분한다.

다른 포트로 실행하려면 on-client 폴더에서 다음 명령을 사용한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\start-alekov.ps1 -Port 5190
```

이 경우 브라우저 주소는 http://127.0.0.1:5190/ 이다.

## 10. 확인 기록과 미확인 범위

| 항목 | 확인 방법 | 결과 |
|---|---|---|
| 케셰브 버전과 실행 스크립트 | package.json 및 실행 도구 원문 대조 | 확인 |
| 학생 함수 8개 | student/extension.mjs 원문 확인 | 확인 |
| 학생 코드 문법 | node --check 및 npm run check | 확인 |
| Windows 로컬 서버 | 기존 PowerShell 실행 기록과 HTTP 200 | 확인 |
| 보호 현황 화면 | 기존 Windows 브라우저 화면 | 표시 확인 |
| 예제 실행 | 기존 실행 기록 및 별도 Chromium 환경 | 예제 화면 확인 |
| 기기·세션 연결 실패 표시 | 기존 Windows 화면 | ENGINE_NOT_CONNECTED 표시 확인 |
| AI 설명과 근거 연결 | 별도 모의 데이터 검사 | 모의 확인 |
| 조치 상태 및 결과 구분 | 별도 모의 데이터 검사 | 모의 확인 |
| 패키지 부분 실패와 취소·재조회 | 별도 브라우저 모의 응답 검사 | 모의 확인 |
| 실제 SDP 로그인·기기·세션·기록 조회 | 기존 연결 실패 기록 | 미확인 |
| 실제 AI 권한과 유료 사건 설명 | 운영 계정 확인 필요 | 미확인 |
| 실제 보안 조치 집행과 효과 관측 | 연동 시스템 준비 필요 | UNV |
| 실제 OSV 조회와 설치 버전 대조 | 승인된 조회 대상 확인 필요 | 미확인 |
| 새 PC 전체 재현 | 별도 환경 재현 필요 | 미확인 |
| Windows 이외 환경의 공식 실행 도구 | 지원 여부 검증하지 않음 | 미확인 |

## 11. 비밀정보 보호와 참고 문서

비밀번호, 인증 토큰, API 키, 개인 설정의 실제 값은
문서, Git 커밋, 화면 캡처, 도움정보에 포함하지 않는다.

공식 실행 도구가 준비하는 개인 설정은 Git 프로젝트 밖에서 관리한다.
별도의 환경 설정이 필요한 경우 제출에서 제외된 파일과
담당자가 제공한 공식 절차를 사용한다.

제공 문서는 수정하지 않고 다음 파일을 참고한다.

- [공식 실행 안내](STUDENT_LAUNCH_GUIDE.md)
- [AI 설정 안내](AI_SETUP_GUIDE.md)
- [연결 장애 안내](CONNECTION_TROUBLESHOOT.md)
- [케셰브 시작 틀 설명](../README.md)
