# Weighr — 원티드 포지션 비교 크롬 익스텐션

원티드(wanted.co.kr) 채용 공고를 자동 저장하고,  
최대 3개 포지션을 레이더 차트 + AI 분석으로 비교해주는 사이드패널 익스텐션입니다.

---

## 설치 방법

> Chrome 브라우저 전용입니다. (Chromium 계열 브라우저 동일 적용)

**1단계 — 폴더 다운로드**

이 저장소를 클론하거나 ZIP으로 다운로드합니다.

```
git clone https://github.com/<your-username>/weighr.git
```

**2단계 — 크롬 확장 관리 페이지 열기**

Chrome 주소창에 아래를 입력하고 Enter:

```
chrome://extensions
```

**3단계 — 개발자 모드 ON**

페이지 우측 상단의 **개발자 모드** 토글을 켭니다.

**4단계 — 폴더 로드**

**압축 해제된 확장 프로그램 로드** 버튼 클릭 →  
클론한 폴더를 선택합니다.

**5단계 — 설치 확인**

Chrome 툴바에 **Weighr** 아이콘이 나타나면 설치 완료입니다.  
아이콘이 보이지 않으면 툴바 퍼즐 아이콘 → Weighr 핀 고정을 눌러주세요.

---

## 사용 방법

### 채용 공고 자동 저장

1. [wanted.co.kr](https://www.wanted.co.kr) 에서 채용 공고 페이지를 엽니다.  
   (URL 형식: `wanted.co.kr/wd/...`)
2. 페이지가 로드되면 JD가 **자동으로 저장**됩니다. 별도 조작 불필요.

### 포지션 비교하기

1. 툴바의 **Weighr 아이콘**을 클릭해 사이드패널을 엽니다.
2. 저장된 공고 목록에서 **2~3개 포지션을 선택**합니다.
3. **비교하기** 버튼을 누르면 레이더 차트와 함께 분석 결과가 표시됩니다.

### AI 심층 분석 (선택)

Anthropic API 키를 연결하면 규칙 기반 분석 대신 **Claude AI가 직접 포지션을 비교**합니다.

1. 사이드패널 상단의 **AI 심층 분석** 배너를 클릭합니다.
2. [console.anthropic.com](https://console.anthropic.com) 에서 발급받은 API 키를 입력합니다.
3. 이후 비교 시 AI가 실제 업무 내용, 장단점, 직접 비교를 제공합니다.

> API 키는 기기의 Chrome 로컬 스토리지에만 저장됩니다. 외부로 전송되지 않으며, Anthropic API 호출 시에만 사용됩니다.

### 저장 공고 관리

- 사이드패널 목록에서 개별 공고를 삭제할 수 있습니다.
- 최대 20개까지 저장되며, 초과 시 오래된 공고가 자동 제거됩니다.
- 저장 데이터는 Chrome 로컬 스토리지에 보관됩니다.

---

## 파일 구조

```
weighr/
├── manifest.json       # MV3 설정
├── background.js       # service worker — 사이드패널 열기, 메시지 브릿지, API 프록시
├── content_script.js   # 원티드 JD 페이지 자동 파싱 + storage 저장
├── sidepanel.html      # 사이드패널 UI
├── sidepanel.js        # 사이드패널 로직 (레이더 차트, 점수 계산, AI 분석)
├── icons/
│   ├── 16.png
│   ├── 48.png
│   └── 128.png
└── README.md
```

---

## 문제 해결

**공고가 자동 저장되지 않는 경우**
- URL이 `wanted.co.kr/wd/` 형태인지 확인하세요.
- `chrome://extensions` 에서 Weighr가 활성화 상태인지 확인하세요.
- 페이지를 새로고침한 뒤 다시 시도해보세요.

**사이드패널이 열리지 않는 경우**
- Chrome 버전이 114 이상인지 확인하세요. (사이드패널 API 지원 버전)
- 확장을 삭제 후 재설치해보세요.

**AI 분석이 실패하는 경우**
- API 키가 올바른지 확인하세요. (`sk-ant-`로 시작)
- API 크레딧이 남아있는지 [console.anthropic.com](https://console.anthropic.com)에서 확인하세요.

**수정 후 변경사항이 반영되지 않는 경우**
- `chrome://extensions` 에서 Weighr의 **새로고침(↺) 버튼**을 누르세요.
