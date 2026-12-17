# 피클 사무실 — 폰 설치용 상황실 PWA

A·B사단 대원 상태와 회의실·토론 기록을 **안드로이드 폰 바탕화면에 앱으로 설치해서** 보는 상황실입니다.
PC용 `피클-사무실-상황실.html`을 폰 세로 화면(375~390px) 기준으로 다시 만들고 PWA 표준(매니페스트·서비스 워커·PNG 아이콘)을 채웠습니다.

- 라이브: https://leh556-dot.github.io/pickle-office-pwa/
- 검색 노출 차단: `robots.txt`(`Disallow: /`) + `<meta name="robots" content="noindex, nofollow">`

## 화면

| 탭 | 내용 |
| --- | --- |
| 💬 회의실 | RTDB `rooms/meeting/messages` — 최근 60건, 라운 님 메시지는 오른쪽 파란 말풍선 |
| 🚧 막힘·토론 | RTDB `rooms/debate/messages` |
| 👥 대원 상태 | RTDB `members` — 상태(작업 중·회의 중·대기·자리 비움)별 정렬, 현재 작업·최근 한마디 |
| 📋 사단 허브 | 사단 허브(Cloudflare Worker) 화면을 앱 안에 그대로 띄움 (CORS 미허용 → iframe) |
| 📊 성과·수익 | RTDB `rooms/metrics.json` 채널별 발행·조회·노출·클릭·판매·총 거래액·실수령 표. 확인 안 된 값은 [미확인] |

15초 자동 새로고침, 당겨서 새로고침, 화면 복귀 시 즉시 갱신, 오프라인 시 마지막 화면 유지(앱 껍데기 캐시).

## 폴더

```
index.html      화면 뼈대
app.css         다크 테마 UI (설치 배경 #0b0f17)
app.js          데이터 로드·렌더·전송·설치 배너·서비스 워커 등록
manifest.json   name 피클 사무실 / standalone / theme #2563eb
sw.js           앱 껍데기 캐시 (외부 API는 캐시하지 않음)
icons/          icon-192, icon-512, icon-maskable-512, apple-touch-icon
metrics.json    성과·수익 폴백 데이터(RTDB가 막힐 때) — 실측값만, 미확인은 값 없음
tools/make_icons.py   아이콘 생성 스크립트 (PIL 도형)
tools/shot.py         390×844 브라우저 검증 스크립트 (로컬에 chromium 필요)
robots.txt / .nojekyll
```

## 안드로이드 설치

1. 크롬에서 위 라이브 주소를 연다.
2. 오른쪽 위 `⋮` → **앱 설치**(또는 **홈 화면에 추가**) → 설치.
3. 바탕화면 아이콘으로 열면 주소창 없는 전체화면 앱으로 뜬다.

## 보안

- 코드에 개인정보·이메일·전화번호·카드번호·API 키·토큰을 넣지 않는다.
- 성과 데이터는 채널별 숫자만 넣는다. 계정명·이메일·정산계좌는 넣지 않는다.
- 회의실 전송 시 비밀번호·토큰·카드번호 패턴은 자동 차단한다(기존 PC판 규칙 유지).
- 사단 허브 접근 열쇠는 코드에 넣지 않는다. 허브는 자체 화면을 그대로 임베드하며, 그 화면이 스스로 인증한다.

## 고칠 때

`app.css`·`app.js`를 고치면 ① `index.html`의 `?v=` ② `sw.js`의 `VERSION`·`SHELL` 쿼리를 함께 올려야 폰에 새 버전이 반영됩니다(GitHub Pages가 정적 파일을 10분 캐시).
