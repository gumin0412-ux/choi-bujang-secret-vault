# 케셰브 22단계 실행 결과와 버전 기록

## 검증 중인 버전

- 앱 패키지 0.2.21, 22단계 검증 중. 실제 조치 집행은 UNV이며 v1.0 운영 인증을 선언하지 않는다.
- 저장소 https://github.com/gumin0412-ux/choi-bujang-secret-vault
- 실행 기준 브랜치 feature/keshev-stage21-20261221-162926 / 기준 커밋 96379414f2707aeb89d5bbef12f97ffb2b657125
- 제출 브랜치 feature/keshev-stage22-20261221164341 / 제출 커밋은 이 문서를 처음 추가한 커밋이다.
- 제출한 복제본의 Git 최상위에서 git log -1 --format=%H -- on-client/docs/STUDENT_RELEASE.md 로 40자리 기록 커밋을 확인한다.
- 기준 Git 트리 ce5eba14389905d61203efbb50910b81522495ad / 학생 파일 Git 객체 aef5c0e4aaace84d1a23c74c08a67e63b50a7690
- 이 문서가 들어가는 커밋의 해시는 작성 시 확정되지 않는다. 아래는 문서 추가 전 동일 실행 소스에서 수집한 관찰이다. 최종 커밋은 새 폴더에서 같은 검사를 다시 하며 그 결과와 해시는 저장소 밖 final-evidence.json에 구분해 기록한다.

## 환경과 절차

실행 환경은 win32 10.0.26300 x64, Node.js v24.19.0, git version 2.56.1.windows.2이다. 같은 PC의 빈 폴더 복제 시험이며 별도 PC 설치는 확인하지 않았다.

1. 기존 Git 폴더의 브랜치·HEAD·변경 상태를 확인하고 원본을 유지했다. 새 폴더에 원격 기준 브랜치를 복제해 40자리 커밋을 대조했다.
2. [21단계 실행 설명서](STUDENT_RUNBOOK.md)와 on-client/package.json을 확인했다. 케셰브 자체에 외부 npm 의존성이 없어 앱 폴더에서 별도 의존성 설치를 하지 않았다. 기존 설정·인증 파일과 node_modules는 옮기지 않았다.
3. on-client에서 node --check student/extension.mjs로 문법을 검사했다. npm run demo의 실제 명령인 node src/server.mjs --demo를 실행했다. ON_PORT는 복제본의 자식 프로세스에만 비어 있는 로컬 포트를 지정했다.
4. 기본 주소는 http://127.0.0.1:5189/ 이다. 시험은 아래의 별도 포트를 사용했다. 제공 화면·학생 모듈·예제 API를 확인하고 해당 프로세스만 종료한 후 재실행했다.
5. 제출본 재확인은 새 빈 경로에서 아래 명령을 순서대로 사용한다. COMMIT40 자리에 제출 화면의 실제 해시를 넣는다. 기본 포트가 사용 중이면 기존 프로그램은 유지하고 새 PowerShell에서 $env:ON_PORT에 빈 포트를 지정한다.

~~~powershell
git clone --single-branch --branch feature/keshev-stage22-20261221164341 https://github.com/gumin0412-ux/choi-bujang-secret-vault.git keshev-review
Set-Location .\keshev-review
git switch --detach COMMIT40
git rev-parse HEAD
git diff --name-only 96379414f2707aeb89d5bbef12f97ffb2b657125 HEAD
Set-Location .\on-client
node --version
npm.cmd run check
npm.cmd run demo
~~~

Node.js 22~24를 사용한다. 수업 기준은 24.19.0이다. 기본 버전이 다르면 21단계 설명서의 지정 버전 방법을 참고한다. 브라우저에서 예제 표시를 확인하고 Ctrl+C로 종료한 뒤 같은 명령으로 다시 실행한다.

## 직접 관찰과 자동 검사 구분

- 1회차 · 2026-12-21 16:44:10 KST / http://127.0.0.1:56626 / HTTP 200, 학생 모듈 일치, me=demo, devices=1, sessions=1, apps=3, events=1 / 학생 진술 · 예제 표시와 보호 현황 새로고침 후 계정·기기·세션 확인 / 종료 확인
- 2회차 · 2026-12-21 16:44:14 KST / http://127.0.0.1:56626 / HTTP 200, 학생 모듈 일치, me=demo, devices=1, sessions=1, apps=3, events=1 / 학생 화면 미확인 / 종료 확인

아래 13~20은 학생 함수를 메모리 DOM에 합성 입력으로 호출한 결과다. 13단계 실제 브라우저 새로고침 여부는 위 학생 진술에만 기록했다. 예제와 모의 결과를 운영 기능 재현으로 합산하지 않는다.

| 단계 | 확인 시각 | 방법 | 근거와 범위 |
|---|---|---|---|
| 13 | 2026-12-21 16:43:44 KST | 모의 입력 확인 | renderIdentity · 예제 사용자와 빈 기기·세션 목록 |
| 14 | 2026-12-21 16:43:44 KST | 모의 입력 확인 | renderDecision · 네 판정과 요청 실패 구분 |
| 15 | 2026-12-21 16:43:44 KST | 모의 입력 확인 | renderEvents · 두 기록 필터와 사건 상세 근거 |
| 16 | 2026-12-21 16:43:44 KST | 모의 입력 확인 | renderStatus · 시간 초과, 빈 세션, 재시도 안내, 복사 버튼과 미지원 조치 비활성. 실제 복사 미확인 |
| 17 | 2026-12-21 16:43:44 KST | 모의 입력 확인 | renderAiConnection · 시험 연결과 설명 실행 구분 |
| 18 | 2026-12-21 16:43:44 KST | 모의 입력 확인 | renderExplanation · 사건 근거 연결 및 다른 근거 ID 거부 |
| 19 | 2026-12-21 16:43:44 KST | 모의 입력 확인 | renderAction · 준비, ACK, 불명, 효과 관측 구분. 실제 집행 UNV |
| 20 | 2026-12-21 16:43:44 KST | 모의 입력 확인 | renderVulnerabilities · 일부 실패에서 정확한 버전과 받은 ID 유지. 실제 OSV 미조회 |
| 21 | 2026-12-21 16:44:14 KST | 로컬 실행 확인 | 실행 설명서의 demo 진입점과 HTTP 응답, 종료 후 같은 포트 재실행. 운영 연결 미확인 |

## 확인하지 못한 항목과 원인

- 13~16단계는 실제 SDP 설정을 복제하지 않아 본인 조회와 접근 판정·XDR 운영 결과를 확인하지 못했다. 화면에서 실제 도움정보 복사는 시험하지 않았다.
- 17~18단계는 계정 승인과 유료 모델 요청을 실행하지 않았다. 19단계는 연동 집행기가 준비되지 않아 실집행과 결과 재조회가 UNV다.
- 20단계는 담당자 승인 대상 및 외부 조회를 사용하지 않아 실제 설치 버전과 OSV 대조가 미확인이다. 21단계 공식 계정 실행 도구의 새 환경 인증도 미확인이다.
- 서버의 AI 원문 판정과 학생 진술은 독립적인 실행 증명이나 운영 인증이 아니다. 수정하면 새 커밋을 기준으로 다시 확인한다.

## 데이터 보존·백업·복원

1. 변경 전 git status --short --branch와 git rev-parse HEAD를 기록한다. 저장소 밖 접근 제한된 백업 위치에 git bundle create ../keshev-backup.bundle --all 로 커밋 기록을 백업하고 git bundle verify ../keshev-backup.bundle 로 검증한다. 기존 백업을 덮어쓰지 않도록 매번 새 경로를 사용한다.
2. 커밋하지 않은 학생 문서는 별도 보호 위치에 복사한다. Git 백업에는 미추적 파일·개인 자격 보관소·서버 측 기록이 자동 포함되지 않는다. 비밀값과 실제 사용자 로그는 제출본에 넣지 않는다.
3. 복원 시 원본을 덮어쓰지 않고 git clone ../keshev-backup.bundle keshev-restore 로 새 폴더를 만든다. 기록한 커밋으로 전환해 해시·학생 파일·문법과 예제 화면을 대조한 뒤 필요한 학생 문서만 검토하여 복구한다.
4. 운영 데이터 백업·복원은 담당자의 승인된 절차를 따른다. 인증 정보는 복제하지 않고 공식 실행 도구에서 계정을 다시 승인한다. 복원에 실패하면 기존 폴더를 유지하고 원인을 확인한다. 이 백업·복원 계획의 실제 운영 시험은 미실행이다.
