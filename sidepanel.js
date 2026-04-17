// sidepanel.js
// CSP 준수: 외부 라이브러리 없음, 인라인 스크립트 없음

const MAX_SEL  = 3;
const PALETTE  = ['#9BD8FF', '#FFB56B', '#5AE3C6'];
const GRADIENTS = [
  ['#9BD8FF', '#7B6BFF'],
  ['#FFB56B', '#FFD95C'],
  ['#5AE3C6', '#67B4FF'],
];
const AXES     = ['성장성', '자율성', '안정성', '글로벌', '조직빌딩', '시장도전'];

let history = [];
let sel     = [];
let currentView = 'list';
let radarState = null;
let radarAnimRaf = 0;
let revealSeqTimer = 0;
let revealSeqStep = 0;

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function companyLabel(job) {
  return job.company && job.company !== '알 수 없음' ? job.company : '(기업명 확인중)';
}

function buildJobMetaLine(job) {
  const parts = [job.experience, job.location].filter(Boolean);
  if (job.savedAt) parts.push(formatTime(job.savedAt));
  return parts.length ? parts.join(' · ') : '정보 없음';
}

// ── API 키 관리 ──────────────────────────────────────
function loadApiKeyState() {
  chrome.storage.local.get('anthropicKey', ({ anthropicKey }) => {
    const banner = document.getElementById('api-banner');
    const status = document.getElementById('api-banner-status');
    const sub    = document.getElementById('api-banner-sub');
    if (!banner) return;
    if (anthropicKey) {
      status.textContent = '연결됨';
      status.className = 'api-banner-status on';
      sub.textContent = 'AI 심층 분석이 활성화됐습니다';
    } else {
      status.textContent = '미연결';
      status.className = 'api-banner-status off';
      sub.textContent = 'Anthropic API 키를 연결하면 AI가 직접 비교해줍니다';
    }
  });
}

function toggleApiPanel() {
  const panel = document.getElementById('api-panel');
  const isHidden = panel.style.display === 'none';
  panel.style.display = isHidden ? '' : 'none';
  if (isHidden) {
    chrome.storage.local.get('anthropicKey', ({ anthropicKey }) => {
      const input = document.getElementById('api-key-input');
      if (anthropicKey) input.value = anthropicKey;
      input.focus();
    });
  }
}

function saveApiKey() {
  const key = document.getElementById('api-key-input').value.trim();
  if (!key) {
    chrome.storage.local.remove('anthropicKey', () => {
      loadApiKeyState();
      document.getElementById('api-panel').style.display = 'none';
    });
    return;
  }
  chrome.storage.local.set({ anthropicKey: key }, () => {
    loadApiKeyState();
    document.getElementById('api-panel').style.display = 'none';
  });
}

// ── 초기화 ──────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  loadHistory();
  loadApiKeyState();

  document.getElementById('api-banner').addEventListener('click', toggleApiPanel);
  document.getElementById('api-save-btn').addEventListener('click', saveApiKey);

  if (chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.type === 'REFRESH_LIST') loadHistory();
    });
  }
});

function loadHistory() {
  chrome.storage.local.get('history', ({ history: h = [] }) => {
    history = [...h].sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    sel = sel.filter((id) => history.some((j) => j.id === id));

    document.getElementById('header-count').textContent =
      history.length ? `${history.length}개 저장` : '';

    if (currentView === 'compare' && sel.length >= 2) {
      renderCompare();
    } else {
      renderList();
    }
  });
}

// ── 태그 파싱 ────────────────────────────────────────
function extractMeta(tags = []) {
  const find = (kws) => tags.find((t) => kws.some((k) => t.includes(k))) || null;
  return {
    salary:   find(['연봉상위', '연봉 업계', '연봉']),
    size:     find(['명이하', '51~', '301~', '1000명']),
    age:      find(['설립']),
    invest:   find(['누적투자', '투자']),
    growth:   find(['인원 급성장', '급성장']),
    stock:    find(['스톡옵션']),
    turnover: find(['퇴사율']),
  };
}

// ── 점수 계산 (태그 + JD 기반 휴리스틱) ─────────────
// 기본점 없음 — 키워드 가중합만으로 0~100점 구성
// 직군 범용 키워드 포함 (마케팅·개발·디자인·영업·기획 모두 커버)
function scoreJob(job) {
  const tags = job.tags || [];
  const body = job.body || '';
  const meta = extractMeta(tags);
  const has  = (...kws) => kws.some((kw) => body.includes(kw) || tags.some((t) => t.includes(kw)));
  const clamp = (v) => Math.min(Math.max(v, 15), 100);

  return [
    // 성장성: 조직·비즈니스 성장 신호 (직군 무관)
    clamp(
      (has('급성장', '고성장', '빠르게 성장') ? 30 : 0) +
      (has('성장', '성장 중') ? 12 : 0) +
      (has('스케일', '스케일업', '확장') ? 15 : 0) +
      (has('시리즈', 'IPO', '상장 예정') ? 15 : 0) +
      (has('인원 확대', '조직 확장', '빠르게 커지') ? 12 : 0) +
      (meta.growth ? 15 : 0)
    ),
    // 자율성: 실행 주도권 (기획·개발·디자인·마케팅 공통)
    clamp(
      (has('오너십', 'ownership') ? 30 : 0) +
      (has('리딩', '주도', '주도적') ? 22 : 0) +
      (has('자율', '재량', '스스로') ? 20 : 0) +
      (has('직접 설계', '직접 기획', '직접 개발', '직접 운영') ? 20 : 0) +
      (has('전략 수립', '방향 설정', '의사결정') ? 15 : 0) +
      (has('독립적', 'autonomous') ? 10 : 0)
    ),
    // 안정성: 재무·기업 안정성 (직군 무관, 회사 수준)
    clamp(
      (meta.invest ? 25 : 0) +
      (has('흑자', '흑자 전환', '수익') ? 22 : 0) +
      (has('코스피', '코스닥', '상장사', '유가증권') ? 20 : 0) +
      (meta.age ? (
        meta.age.includes('20년') || meta.age.includes('15년') ? 22 :
        meta.age.includes('10년') ? 15 : 8
      ) : 0) +
      (has('안정적', '장기') ? 10 : 0)
    ),
    // 글로벌: 해외 노출 (직군 무관)
    clamp(
      (has('글로벌', 'Global', 'global') ? 35 : 0) +
      (has('해외', '영어', '영문', 'English') ? 25 : 0) +
      (has('일본', '대만', '동남아', '미국', '유럽', '싱가포르') ? 20 : 0) +
      (has('다국어', '멀티마켓', 'cross-border', '현지화', '로컬라이징') ? 20 : 0)
    ),
    // 조직빌딩: 팀·사람·프로세스 설계 (시니어 이상 공통)
    clamp(
      (has('팀 빌딩', '팀빌딩', '조직 구축', '팀 구성') ? 35 : 0) +
      (has('팀장', '파트장', '리드', 'Lead', 'lead') ? 25 : 0) +
      (has('매니저', 'Manager', '관리') ? 20 : 0) +
      (has('멘토링', '코칭', '육성', '온보딩 설계') ? 18 : 0) +
      (has('채용', '인터뷰', '조직문화') ? 12 : 0) +
      (has('프로세스 설계', '문화 구축') ? 12 : 0)
    ),
    // 시장도전: 신사업·새로운 문제 개척 (직군 무관)
    clamp(
      (has('0에서 1', '0→1', '0to1', '제로투원') ? 40 : 0) +
      (has('신사업', '신규 사업', '사업 개발') ? 30 : 0) +
      (has('카테고리 리더', '카테고리리더') ? 30 : 0) +
      (has('블루오션', '개척', '퍼스트') ? 20 : 0) +
      (has('파이오니어', 'pioneer', '퍼스트무버') ? 20 : 0) +
      (has('카테고리', '신규', '새로운') ? 10 : 0)
    ),
  ];
}

// 스코어의 신뢰도 — floor(15)에 얼마나 몰렸는지 측정
function scoreConfidence(scores) {
  const allFloor = scores.every((s) => s.every((v) => v <= 15));
  const avgScore = scores.flat().reduce((a, b) => a + b, 0) / (scores.length * scores[0].length);
  if (allFloor || avgScore <= 16) return 'low';
  if (avgScore <= 30) return 'medium';
  return 'high';
}

// ── 시간 포맷 ────────────────────────────────────────
function formatTime(ts) {
  const d = Date.now() - ts;
  if (d < 60000) return '방금';
  if (d < 3600000) return `${Math.floor(d / 60000)}분 전`;
  if (d < 86400000) return `${Math.floor(d / 3600000)}시간 전`;
  return `${Math.floor(d / 86400000)}일 전`;
}

// ── 뷰 전환 헬퍼 ────────────────────────────────────
function switchView(showId, hideId, direction = 'forward') {
  const showEl = document.getElementById(showId);
  const hideEl = document.getElementById(hideId);

  const leaveClass = direction === 'forward' ? 'anim-leave-forward' : 'anim-leave-backward';
  const enterClass = direction === 'forward' ? 'anim-enter-forward' : 'anim-enter-backward';

  hideEl.classList.add(leaveClass);
  const onHideEnd = () => {
    hideEl.style.display = 'none';
    hideEl.classList.remove(leaveClass);
    hideEl.removeEventListener('animationend', onHideEnd);
  };
  hideEl.addEventListener('animationend', onHideEnd);

  showEl.style.display = '';
  showEl.classList.remove('anim-enter-forward', 'anim-enter-backward');
  void showEl.offsetWidth; // reflow
  showEl.classList.add(enterClass);
  const onShowEnd = () => {
    showEl.classList.remove(enterClass);
    showEl.removeEventListener('animationend', onShowEnd);
  };
  showEl.addEventListener('animationend', onShowEnd);
}

// ── 리스트 뷰 ────────────────────────────────────────
function renderList(animate = false) {
  stopRevealSequence();
  currentView = 'list';
  const el = document.getElementById('view-list');
  const cmp = document.getElementById('view-compare');

  if (animate && cmp.style.display !== 'none') {
    switchView('view-list', 'view-compare', 'backward');
  } else {
    cmp.style.display = 'none';
    el.style.display = '';
  }

  if (history.length === 0) {
    el.innerHTML = `
      <div class="empty">
        <div class="empty-illust">
          <svg width="32" height="32" viewBox="0 0 32 32" fill="none">
            <rect x="5" y="8" width="22" height="18" rx="3" stroke="#fff" stroke-width="1.5"/>
            <path d="M5 13h22" stroke="#fff" stroke-width="1.5"/>
            <path d="M10 18.5h4M10 22h8" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>
            <circle cx="24" cy="8" r="4" fill="#080808" stroke="#fff" stroke-width="1.5"/>
            <path d="M22.5 8h3M24 6.5v3" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/>
          </svg>
        </div>
        <div class="empty-title">아직 저장된 공고가 없어요</div>
        <div class="empty-desc">
          <b>wanted.co.kr</b>에서 채용 공고를 열면<br>
          자동으로 여기에 저장됩니다
        </div>
      </div>`;
    return;
  }

  const dots = Array.from({ length: MAX_SEL }, (_, i) =>
    `<span class="sel-dot${i < sel.length ? ' filled' : ''}"></span>`
  ).join('');

  const compareLabel = sel.length >= 2
    ? `${sel.length}개 선택됨 — 비교 가능`
    : sel.length === 1
    ? `1개 선택됨 — 1개 더 선택하세요`
    : `최대 ${MAX_SEL}개 선택 후 비교`;

  const rows = history
    .map((j) => {
      const on = sel.includes(j.id);
      const metaLine = buildJobMetaLine(j);
      return `
      <div class="jrow${on ? ' sel' : ''}" data-id="${escapeHtml(j.id)}">
        <div class="chk${on ? ' on' : ''}"></div>
        <div class="jinfo">
          <div class="jco">${escapeHtml(companyLabel(j))}</div>
          <div class="jtitle">${escapeHtml(j.title)}</div>
          <div class="jmeta">${escapeHtml(metaLine)}</div>
        </div>
      </div>`;
    })
    .join('');

  el.innerHTML = `
    <div class="sel-bar">
      <div class="sel-bar-left">
        <div class="sel-dots">${dots}</div>
        <span>${compareLabel}</span>
      </div>
      <span class="sel-bar-right">${history.length}개 저장됨</span>
    </div>
    <div class="job-list">${rows}</div>
    <div class="btn-row">
      <button class="btn btn-ghost" id="btn-clear">기록 지우기</button>
      <button class="btn btn-pri" id="btn-compare" ${sel.length < 2 ? 'disabled' : ''}>비교하기</button>
    </div>`;

  el.querySelectorAll('.jrow').forEach((row) => {
    row.addEventListener('click', () => toggleSel(row.dataset.id));
  });
  el.querySelector('#btn-clear')?.addEventListener('click', clearHistory);
  el.querySelector('#btn-compare')?.addEventListener('click', goCompare);
}

function toggleSel(id) {
  if (sel.includes(id)) {
    sel = sel.filter((x) => x !== id);
  } else {
    if (sel.length >= MAX_SEL) return;
    sel = [...sel, id];
  }
  renderList();
}

function clearHistory() {
  // 이미 confirm UI가 떠있으면 스킵
  if (document.getElementById('clear-confirm-ui')) return;

  const btnRow = document.querySelector('#view-list .btn-row');
  if (!btnRow) return;

  const confirmEl = document.createElement('div');
  confirmEl.id = 'clear-confirm-ui';
  confirmEl.className = 'clear-confirm';
  confirmEl.innerHTML = `
    <span class="clear-confirm-text">기록 <b style="color:#e05555">${history.length}개</b>를 모두 삭제할까요?</span>
    <button class="btn-confirm-no" id="btn-confirm-no">취소</button>
    <button class="btn-confirm-yes" id="btn-confirm-yes">삭제</button>`;
  btnRow.insertAdjacentElement('beforebegin', confirmEl);

  document.getElementById('btn-confirm-no').onclick = () => confirmEl.remove();
  document.getElementById('btn-confirm-yes').onclick = () => {
    confirmEl.remove();
    chrome.storage.local.set({ history: [] }, () => {
      history = [];
      sel = [];
      chrome.runtime.sendMessage({ type: 'HISTORY_CLEARED' }).catch(() => {});
      loadHistory();
    });
  };
}

// ── 비교 뷰 ──────────────────────────────────────────
function goCompare() {
  currentView = 'compare';
  renderCompare(true);
}

function renderCompare(animate = false) {
  const jobs = sel.map((id) => history.find((j) => j.id === id)).filter(Boolean);
  if (jobs.length < 2) {
    currentView = 'list';
    renderList();
    return;
  }

  const scores = jobs.map(scoreJob);
  const ranked = scores
    .map((s, idx) => ({ job: jobs[idx], idx, total: s.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total);
  const rankedIdx = ranked.map((x) => x.idx);
  const rankByIdx = new Map(rankedIdx.map((idx, i) => [idx, i + 1]));

  const listEl = document.getElementById('view-list');
  const cv = document.getElementById('view-compare');

  // 비교 뷰 진입 시 API 배너/패널 숨김
  const apiBanner = document.getElementById('api-banner');
  const apiPanel  = document.getElementById('api-panel');
  if (apiBanner) apiBanner.style.display = 'none';
  if (apiPanel)  apiPanel.style.display  = 'none';

  if (animate && listEl.style.display !== 'none') {
    switchView('view-compare', 'view-list', 'forward');
  } else {
    listEl.style.display = 'none';
    cv.style.display = '';
  }

  // compare-title hidden via CSS; no dynamic update needed

  const pillsEl = cv.querySelector('#pos-pills');
  pillsEl.style.gridTemplateColumns = `repeat(${jobs.length}, minmax(0, 1fr))`;
  pillsEl.innerHTML = jobs
    .map((j, i) => ({ j, i }))
    .sort((a, b) => (rankByIdx.get(a.i) || 99) - (rankByIdx.get(b.i) || 99))
    .map(
      ({ j, i }) => `
    <button class="ppill rank-${rankByIdx.get(i) || 3}" data-job-idx="${i}" data-rank="${rankByIdx.get(i) || 3}" style="--pill-c:${PALETTE[i]}">
      <div class="ppill-accent"></div>
      <div class="pmeta">
        <span class="pco">${escapeHtml(companyLabel(j))}</span>
        <span class="pname">${escapeHtml(j.title)}</span>
      </div>
      <span class="prank">${rankByIdx.get(i) || '-'}위</span>
    </button>`
    )
    .join('');

  drawRadar(jobs, scores);
  updatePillActive();

  cv.querySelectorAll('.ppill').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.jobIdx);
      setRadarActiveJob(idx);
    };
  });

  // API 키 있으면 AI 분석, 없으면 기존 규칙 기반
  const verdictEl = cv.querySelector('#verdict');
  chrome.storage.local.get('anthropicKey', ({ anthropicKey }) => {
    if (anthropicKey) {
      verdictEl.innerHTML = `<div class="ai-loading"><div class="ai-loading-spinner"></div><div class="ai-loading-text">AI가 포지션을 분석하고 있습니다...</div></div>`;
      chrome.runtime.sendMessage({ type: 'CLAUDE_ANALYZE', jobs, apiKey: anthropicKey }, (resp) => {
        if (chrome.runtime.lastError || !resp?.ok) {
          const errMsg = resp?.error || chrome.runtime.lastError?.message || '알 수 없는 오류';
          verdictEl.innerHTML = `<div class="ai-error">AI 분석 실패: ${escapeHtml(errMsg)}<br><small>API 키를 확인하거나 잠시 후 다시 시도해보세요.</small></div>`;
          return;
        }
        verdictEl.innerHTML = buildVerdictAI(resp.result, jobs, scores);
      });
    } else {
      verdictEl.innerHTML = buildVerdict(jobs, scores);
    }
  });

  const backBtn = cv.querySelector('#btn-back');
  backBtn.onclick = () => {
    currentView = 'list';
    const apiBannerEl = document.getElementById('api-banner');
    if (apiBannerEl) apiBannerEl.style.display = '';
    renderList(true);
  };

  const openWantedBtn = cv.querySelector('#btn-open-wanted');
  const winnerIndex = getWinnerIndex(scores);
  const winnerJob = jobs[winnerIndex];
  openWantedBtn.textContent = winnerJob ? `${companyLabel(winnerJob)} 공고 보기` : '공고 바로가기';
  openWantedBtn.onclick = () => {
    if (winnerJob?.url) chrome.tabs.create({ url: winnerJob.url });
  };
}

function renderWinnerCard(jobs, scores, preRanked = null) {
  const el = document.getElementById('winner-card');
  if (!el) return;
  const ranked = preRanked || jobs
    .map((job, idx) => ({ job, idx, total: scores[idx].reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total);

  const winner = ranked[0];
  const color = PALETTE[winner.idx];
  const profile = predictJobProfile(winner.job);
  const subtitle = [profile.role !== '범용' ? profile.role : null, profile.seniority !== '불명확' ? profile.seniority : null]
    .filter(Boolean).join(' · ') || escapeHtml(winner.job.title);

  el.innerHTML = `
    <div class="winner-card" style="--winner-c:${color}">
      <div class="winner-badge"><svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M8 1.5L5.5 5H2L4.5 7.5L3.5 11.5L8 9.5L12.5 11.5L11.5 7.5L14 5H10.5L8 1.5Z" fill="#FFD166" opacity="0.9"/><rect x="5.5" y="13" width="5" height="1.2" rx="0.6" fill="#FFD166" opacity="0.6"/><rect x="6.5" y="12" width="3" height="1.2" rx="0.6" fill="#FFD166" opacity="0.7"/></svg></div>
      <div class="winner-info">
        <div class="winner-company">${escapeHtml(companyLabel(winner.job))}</div>
        <div class="winner-title">${escapeHtml(subtitle)}</div>
      </div>
      <div class="winner-score">${winner.total}점</div>
    </div>`;
}

// ── 레이더 차트 (순수 Canvas) ───────────────────────
function drawRadar(jobs, scores) {
  const canvas = document.getElementById('radar-canvas');
  const ctx = canvas.getContext('2d');

  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.offsetWidth || 320;
  const cssH = canvas.offsetHeight || 260;

  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cx = cssW / 2;
  const cy = cssH / 2;
  const R = Math.min(cssW, cssH) * 0.33;
  const N = AXES.length;
  const step = (Math.PI * 2) / N;
  const startAngle = -Math.PI / 2;

  const prevHover = radarState?.hover || null;
  const prevActive = radarState?.activeJobIdx ?? 0;
  const rankOrder = scores
    .map((s, idx) => ({ idx, total: s.reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.total - a.total)
    .map((x) => x.idx);
  const rankByIdx = new Map(rankOrder.map((idx, i) => [idx, i + 1]));
  const interactedJobs = jobs.map((_, i) => i);
  radarState = {
    canvas,
    ctx,
    cssW,
    cssH,
    cx,
    cy,
    R,
    N,
    step,
    startAngle,
    jobs,
    scores,
    hover: prevHover,
    activeJobIdx: Math.min(Math.max(prevActive, 0), jobs.length - 1),
    interactedJobs,
    revealAll: true,
    rankOrder,
    rankByIdx,
    progress: 0,
  };
  startRevealSequence(true);

  bindRadarInteraction();
  animateRadar();
}

function startRevealSequence(restart = false) {
  if (!radarState?.revealAll) return;
  if (revealSeqTimer && !restart) return;
  stopRevealSequence();
  const order = radarState.rankOrder?.length ? radarState.rankOrder : radarState.jobs.map((_, i) => i);
  revealSeqStep = 0;
  radarState.activeJobIdx = order[0];
  updatePillActive();
  renderRadarFrame();

  revealSeqTimer = setInterval(() => {
    if (!radarState || !radarState.revealAll) return;
    revealSeqStep = (revealSeqStep + 1) % order.length;
    radarState.activeJobIdx = order[revealSeqStep];
    updatePillActive();
    renderRadarFrame();
  }, 1450);
}

function stopRevealSequence() {
  if (revealSeqTimer) {
    clearInterval(revealSeqTimer);
    revealSeqTimer = 0;
  }
}

function animateRadar() {
  const start = performance.now();
  const dur = 480;
  cancelAnimationFrame(radarAnimRaf);

  function tick(now) {
    if (!radarState) return;
    const t = Math.min(1, (now - start) / dur);
    radarState.progress = 1 - Math.pow(1 - t, 3);
    renderRadarFrame();
    if (t < 1) {
      radarAnimRaf = requestAnimationFrame(tick);
    }
  }

  radarAnimRaf = requestAnimationFrame(tick);
}

function bindRadarInteraction() {
  if (!radarState) return;
  const { canvas } = radarState;
  const tip = document.getElementById('radar-tip');

  canvas.onmousemove = (e) => {
    if (!radarState) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hit = findNearestRadarPoint(mx, my);
    radarState.hover = hit;

    if (hit && tip) {
      const job = radarState.jobs[hit.jobIdx];
      const axis = AXES[hit.axisIdx];
      const score = radarState.scores[hit.jobIdx][hit.axisIdx];
      const trend = axisTrend(hit.jobIdx, hit.axisIdx);
      const arrow = trend >= 0 ? '▲' : '▼';
      tip.textContent = `${companyLabel(job)} · ${axis} ${score}점 (${arrow}${Math.abs(trend)})`;
      tip.style.left = `${hit.px}px`;
      tip.style.top = `${hit.py}px`;
      tip.style.opacity = '1';
    } else if (tip) {
      tip.style.opacity = '0';
    }

    renderRadarFrame();
  };

  canvas.onclick = (e) => {
    if (!radarState) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hit = findNearestRadarPoint(mx, my);
    if (hit) {
      setRadarActiveJob(hit.jobIdx);
    }
  };

  canvas.onmouseleave = () => {
    if (!radarState) return;
    radarState.hover = null;
    if (tip) tip.style.opacity = '0';
    renderRadarFrame();
  };
}

function axisTrend(jobIdx, axisIdx) {
  if (!radarState) return 0;
  const { scores } = radarState;
  const base = scores[jobIdx][axisIdx] || 0;
  const others = scores
    .filter((_, idx) => idx !== jobIdx)
    .map((s) => s[axisIdx] || 0);
  if (!others.length) return 0;
  const avg = others.reduce((a, b) => a + b, 0) / others.length;
  return Math.round(base - avg);
}

function setRadarActiveJob(jobIdx) {
  if (!radarState) return;
  radarState.activeJobIdx = jobIdx;
  if (!radarState.interactedJobs.includes(jobIdx)) {
    radarState.interactedJobs.push(jobIdx);
  }
  radarState.revealAll = radarState.interactedJobs.length >= radarState.jobs.length;
  if (radarState.revealAll) {
    const order = radarState.rankOrder?.length ? radarState.rankOrder : radarState.jobs.map((_, i) => i);
    const at = order.indexOf(jobIdx);
    revealSeqStep = at >= 0 ? at : 0;
    startRevealSequence(true);
  } else {
    stopRevealSequence();
  }
  radarState.hover = null;
  updatePillActive();
  renderRadarFrame();
}

function updatePillActive() {
  const active = radarState?.activeJobIdx ?? 0;
  document.querySelectorAll('#pos-pills .ppill').forEach((el, idx) => {
    const jobIdx = Number(el.getAttribute('data-job-idx'));
    if (jobIdx === active) el.classList.add('active');
    else el.classList.remove('active');
  });
}

function findNearestRadarPoint(mx, my) {
  if (!radarState) return null;
  const { scores, cx, cy, R, N, step, startAngle } = radarState;
  let best = null;
  let bestDist = Infinity;

  scores.forEach((s, jobIdx) => {
    for (let axisIdx = 0; axisIdx < N; axisIdx += 1) {
      const a = startAngle + step * axisIdx;
      const val = (s[axisIdx] / 100) * R;
      const px = cx + Math.cos(a) * val;
      const py = cy + Math.sin(a) * val;
      const d = Math.hypot(px - mx, py - my);
      if (d < bestDist) {
        bestDist = d;
        best = { jobIdx, axisIdx, px, py };
      }
    }
  });

  return bestDist <= 16 ? best : null;
}

function renderRadarFrame() {
  if (!radarState) return;
  const {
    ctx, cssW, cssH, cx, cy, R, N, step, startAngle, jobs, scores, hover, progress, activeJobIdx, revealAll, interactedJobs, rankByIdx,
  } = radarState;

  ctx.clearRect(0, 0, cssW, cssH);

  // ── 그리드: 4단계 (25 / 50 / 75 / 100) ──
  const GRID_STEPS = 4;
  const GRID_LABELS = ['25', '50', '75', '100'];
  for (let r = 1; r <= GRID_STEPS; r++) {
    const rr = (R * r) / GRID_STEPS;
    const isOuter = r === GRID_STEPS;
    const isMid   = r === 2;

    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const a = startAngle + step * i;
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = isOuter
      ? 'rgba(255,255,255,0.18)'
      : isMid
      ? 'rgba(255,255,255,0.1)'
      : 'rgba(255,255,255,0.06)';
    ctx.lineWidth = isOuter ? 0.85 : 0.5;
    ctx.stroke();

    // 그리드 수치 레이블 (오른쪽 첫 번째 축 방향에 표시)
    const labelA = startAngle;
    const lx = cx + Math.cos(labelA) * rr;
    const ly = cy + Math.sin(labelA) * rr;
    ctx.save();
    ctx.font = `500 9px 'Pretendard', system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(GRID_LABELS[r - 1], lx + 3, ly - 6);
    ctx.restore();
  }

  // ── 중심 → 꼭짓점 선 ──
  for (let i = 0; i < N; i++) {
    const a = startAngle + step * i;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }

  // ── 중심점 ──
  ctx.beginPath();
  ctx.arc(cx, cy, 2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.15)';
  ctx.fill();

  // ── 축 레이블 — 활성 포지션의 고득점 축 강조 ──
  const activeScores = radarState ? scores[activeJobIdx] : null;
  const maxActiveScore = activeScores ? Math.max(...activeScores) : 0;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < N; i++) {
    const a = startAngle + step * i;
    const dist = R + 22;
    const lx = cx + Math.cos(a) * dist;
    const ly = cy + Math.sin(a) * dist;
    const isHighAxis = activeScores && activeScores[i] === maxActiveScore && maxActiveScore > 30;
    ctx.fillStyle = isHighAxis ? PALETTE[activeJobIdx] : '#4a4a4a';
    ctx.font = isHighAxis
      ? `700 10.5px 'Pretendard', system-ui, sans-serif`
      : `500 10px 'Pretendard', system-ui, sans-serif`;
    ctx.fillText(AXES[i], lx, ly);
  }

  jobs.forEach((job, ji) => {
    const s = scores[ji];
    const isHoveredJob = hover && hover.jobIdx === ji;
    const focusIdx = hover ? hover.jobIdx : activeJobIdx;
    const isVisited = interactedJobs.includes(ji);
    const isFocus = focusIdx === ji;
    const isTopRank = (rankByIdx?.get(ji) || 99) === 1;
    const isVisible = revealAll || isVisited || focusIdx === ji;
    const grad = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    grad.addColorStop(0, GRADIENTS[ji][0]);
    grad.addColorStop(1, GRADIENTS[ji][1]);

    ctx.beginPath();
    for (let i = 0; i < N; i++) {
      const a = startAngle + step * i;
      const val = (s[i] / 100) * R * progress;
      const px = cx + Math.cos(a) * val;
      const py = cy + Math.sin(a) * val;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();

    // 폴리곤 채우기
    ctx.save();
    ctx.globalAlpha = !isVisible ? 0.01
      : isFocus ? (isHoveredJob ? 0.38 : 0.28)
      : isTopRank ? 0.13 : 0.07;
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    // 외곽선 + glow
    ctx.strokeStyle = grad;
    ctx.shadowColor = isFocus
      ? `${PALETTE[ji]}55`
      : isTopRank ? `${PALETTE[ji]}28` : 'transparent';
    ctx.shadowBlur = isFocus ? 8 : isTopRank ? 3 : 0;
    ctx.globalAlpha = !isVisible ? 0.12 : 1;
    ctx.lineWidth = isFocus ? (isHoveredJob ? 2.2 : 1.8) : isTopRank ? 1.2 : 0.7;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;

    for (let i = 0; i < N; i++) {
      const a = startAngle + step * i;
      const val = (s[i] / 100) * R * progress;
      const isHoveredPoint = hover && hover.jobIdx === ji && hover.axisIdx === i;
      if (!isVisible) continue;
      const dotX = cx + Math.cos(a) * val;
      const dotY = cy + Math.sin(a) * val;
      ctx.beginPath();
      ctx.arc(dotX, dotY, isHoveredPoint ? 3.2 : isFocus ? 1.9 : 1.2, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      // 활성 포지션 — 꼭짓점 점수 pill 레이블
      if (isFocus && progress > 0.9) {
        const labelDist = 14;
        const lx = dotX + Math.cos(a) * labelDist;
        const ly = dotY + Math.sin(a) * labelDist;
        const label = String(s[i]);
        ctx.save();
        ctx.font = `700 9px 'Pretendard', system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(label).width;
        const ph = 13; const pw = tw + 10;
        // pill 배경
        ctx.globalAlpha = isHoveredPoint ? 0.95 : 0.75;
        ctx.fillStyle = isHoveredPoint ? '#ffffff' : 'rgba(6,6,6,0.85)';
        ctx.beginPath();
        ctx.roundRect(lx - pw / 2, ly - ph / 2, pw, ph, 99);
        ctx.fill();
        // pill 테두리
        ctx.globalAlpha = isHoveredPoint ? 0 : 0.6;
        ctx.strokeStyle = PALETTE[ji];
        ctx.lineWidth = 0.8;
        ctx.stroke();
        // 텍스트
        ctx.globalAlpha = 1;
        ctx.fillStyle = isHoveredPoint ? '#000' : PALETTE[ji];
        ctx.fillText(label, lx, ly);
        ctx.restore();
      }

      // 최고 점수 꼭짓점에 pulse ring
      const isMaxPoint = isFocus && s[i] === Math.max(...s) && s[i] > 30;
      if (isMaxPoint && progress > 0.95) {
        ctx.save();
        const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 500);
        ctx.globalAlpha = 0.15 + 0.12 * pulse;
        ctx.strokeStyle = PALETTE[ji];
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(dotX, dotY, 5 + 3 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        // 연속 갱신
        requestAnimationFrame(() => renderRadarFrame());
      }
    }
  });
}

function getWinnerIndex(scores) {
  const sums = scores.map((s) => s.reduce((a, b) => a + b, 0));
  return sums.indexOf(Math.max(...sums));
}

function avgByAxis(scores, skipIdx) {
  const filtered = scores.filter((_, idx) => idx !== skipIdx);
  const avg = new Array(AXES.length).fill(0);
  if (filtered.length === 0) return avg;

  filtered.forEach((arr) => {
    arr.forEach((v, i) => {
      avg[i] += v;
    });
  });

  return avg.map((v) => v / filtered.length);
}

// ── JD 기반 신호 키워드 매핑 ─────────────────────────
// 각 축에서 어떤 키워드가 점수에 기여했는지 역추적
function getMatchedSignals(job, axis) {
  const signals = AXIS_SIGNALS[axis] || [];
  const body = job.body || '';
  const tags = job.tags || [];
  return signals.filter((kw) => body.includes(kw) || tags.some((t) => t.includes(kw)));
}

const AXIS_SIGNALS = {
  성장성:   ['급성장', '고성장', '빠르게 성장', '성장', '스케일', '스케일업', '확장', '시리즈', 'IPO', '상장 예정', '인원 확대', '조직 확장'],
  자율성:   ['오너십', 'ownership', '리딩', '주도', '주도적', '자율', '재량', '스스로', '직접 설계', '직접 기획', '직접 개발', '직접 운영', '전략 수립', '방향 설정', '의사결정', '독립적'],
  안정성:   ['흑자', '흑자 전환', '수익', '코스피', '코스닥', '상장사', '유가증권', '안정적', '장기', '누적투자', '투자'],
  글로벌:   ['글로벌', 'Global', '해외', '영어', '영문', 'English', '일본', '대만', '동남아', '미국', '유럽', '싱가포르', '다국어', '멀티마켓', '현지화'],
  조직빌딩: ['팀 빌딩', '팀빌딩', '조직 구축', '팀 구성', '팀장', '파트장', '리드', '매니저', '멘토링', '코칭', '육성', '채용', '조직문화', '프로세스 설계'],
  시장도전: ['0에서 1', '0→1', '0to1', '제로투원', '신사업', '신규 사업', '사업 개발', '카테고리 리더', '블루오션', '개척', '퍼스트', '파이오니어', '카테고리'],
};

// 축별 "낮으면 의미하는 것"
const AXIS_LOW_MEANING = {
  성장성:   'JD에서 성장·확장 관련 언급이 적습니다. 현재 안정기에 있는 조직일 수 있습니다.',
  자율성:   '역할 범위나 의사결정 권한에 대한 명시가 적습니다. 입사 전 직접 확인이 필요합니다.',
  안정성:   '재무·투자 관련 정보가 JD에 없습니다. 회사 재무 현황을 별도로 확인하세요.',
  글로벌:   '해외 업무 관련 언급이 없습니다. 국내 중심 역할로 보입니다.',
  조직빌딩: '팀 리딩이나 조직 설계 관련 언급이 없습니다. 개인 기여자 역할에 가깝습니다.',
  시장도전: '신사업·개척 관련 언급이 없습니다. 기존 사업 운영 또는 개선 역할일 가능성이 높습니다.',
};

// 검증 불가 항목 — JD로 알 수 없는 것들
const UNVERIFIABLE = [
  { key: '조직문화', text: '실제 조직문화와 팀 분위기는 JD만으로 판단할 수 없습니다. 면접에서 직접 확인하세요.' },
  { key: '성장경로', text: '입사 후 실제 커리어 성장 경로는 직접 물어봐야 알 수 있습니다.' },
  { key: '워라밸',   text: '근무 강도와 워라밸은 JD에 거의 드러나지 않습니다.' },
  { key: '보상협상', text: '연봉은 명시된 경우에도 실제 협상 범위와 다를 수 있습니다.' },
];

// ── JD에서 직군·연차 예측 ──────────────────────────────
function predictJobProfile(job) {
  const text = [job.body || '', (job.tags || []).join(' '), job.title || '', job.experience || ''].join(' ');
  const has = (...kws) => kws.some((kw) => text.includes(kw));

  // 직군
  let role = '범용';
  if (has('백엔드', '프론트', '풀스택', 'Engineer', '엔지니어', 'Developer', '개발자', 'iOS', 'Android', 'DevOps'))
    role = '개발';
  else if (has('PM', 'PO', '프로덕트 매니저', '서비스 기획', '기획자', 'Product Manager'))
    role = 'PM/기획';
  else if (has('UX', 'UI', '디자이너', 'Designer', '브랜드 디자인', '프로덕트 디자인'))
    role = '디자인';
  else if (has('마케팅', 'Marketing', '그로스', '퍼포먼스', 'CRM', '콘텐츠 마케'))
    role = '마케팅';
  else if (has('영업', 'Sales', '세일즈', 'BD', '사업개발', '파트너십'))
    role = '영업/BD';
  else if (has('데이터', 'Data', '분석가', 'Analytics', 'ML', 'AI'))
    role = '데이터/AI';
  else if (has('운영', '오퍼레이션', 'Operation', 'CS', '고객'))
    role = '운영';

  // 연차·레벨
  let seniority = '불명확';
  let level = 0; // 0=모름, 1=주니어, 2=미드, 3=시니어+
  const expText = job.experience || '';
  if (has('신입', '경력무관') || /[01]년/.test(expText))
    { seniority = '주니어'; level = 1; }
  else if (has('주니어', '3년', '4년') || /[23][-~]/.test(expText) || /3년.+이상/.test(expText))
    { seniority = '미드레벨'; level = 2; }
  else if (has('시니어', '리드', 'Lead', '팀장', '파트장', '10년') || /[5-9]년/.test(expText))
    { seniority = '시니어'; level = 3; }

  // 규모·단계
  let stage = '';
  if (has('시리즈 A', 'Series A')) stage = '시리즈A';
  else if (has('시리즈 B', 'Series B')) stage = '시리즈B';
  else if (has('시리즈 C', 'Series C', 'IPO', '상장')) stage = '후기/상장';
  else if (has('스타트업', '초기')) stage = '초기 스타트업';
  else if (has('대기업', '코스피', '코스닥', '1000명')) stage = '대기업';

  // 주요 사실 (팩트 기반)
  const meta = extractMeta(job.tags || []);
  const facts = [
    job.experience ? `경력 ${escapeHtml(job.experience)}` : null,
    job.location   ? `${escapeHtml(job.location)} 근무` : null,
    meta.salary    ? `연봉 조건 명시` : null,
    meta.stock     ? `스톡옵션 있음` : null,
    meta.invest    ? `투자유치 이력` : null,
    stage          ? stage : null,
  ].filter(Boolean);

  return { role, seniority, level, stage, facts };
}

// 축별 아이콘 (inline SVG, currentColor 사용)
const AXIS_ICONS = {
  성장성:   `<svg width="11" height="11" viewBox="0 0 11 11" fill="none" style="flex-shrink:0"><path d="M1 9L3.5 5.5L6 8L9.5 2.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 2.5H9.5V4.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  자율성:   `<svg width="11" height="11" viewBox="0 0 11 11" fill="none" style="flex-shrink:0"><circle cx="5.5" cy="5.5" r="4" stroke="currentColor" stroke-width="1.3"/><circle cx="5.5" cy="5.5" r="1.5" fill="currentColor"/></svg>`,
  안정성:   `<svg width="11" height="11" viewBox="0 0 11 11" fill="none" style="flex-shrink:0"><path d="M5.5 1L10 3.5V7C10 8.8 7.8 10.3 5.5 10.5C3.2 10.3 1 8.8 1 7V3.5L5.5 1Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>`,
  글로벌:   `<svg width="11" height="11" viewBox="0 0 11 11" fill="none" style="flex-shrink:0"><circle cx="5.5" cy="5.5" r="4" stroke="currentColor" stroke-width="1.2"/><ellipse cx="5.5" cy="5.5" rx="1.8" ry="4" stroke="currentColor" stroke-width="1"/><line x1="1.5" y1="5.5" x2="9.5" y2="5.5" stroke="currentColor" stroke-width="0.9" stroke-dasharray="1.5 1"/></svg>`,
  조직빌딩: `<svg width="11" height="11" viewBox="0 0 11 11" fill="none" style="flex-shrink:0"><circle cx="3.5" cy="4" r="1.7" stroke="currentColor" stroke-width="1.2"/><circle cx="7.5" cy="4" r="1.7" stroke="currentColor" stroke-width="1.2"/><path d="M0.5 10C0.5 8.3 1.8 7 3.5 7S6.5 8.3 6.5 10" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><path d="M7.5 7C9 7 10.5 8 10.5 10" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`,
  시장도전: `<svg width="11" height="11" viewBox="0 0 11 11" fill="none" style="flex-shrink:0"><path d="M5.5 1.5L7 4.5H10.5L7.5 6.5L9 10L5.5 8L2 10L3.5 6.5L0.5 4.5H4L5.5 1.5Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`,
};

const AXIS_COLORS = {
  성장성:   '#9BD8FF',
  자율성:   '#FFB56B',
  안정성:   '#5AE3C6',
  글로벌:   '#9BD8FF',
  조직빌딩: '#FFB56B',
  시장도전: '#5AE3C6',
};

function buildVerdict(jobs, scores) {
  const winnerIndex = getWinnerIndex(scores);
  const winner = jobs[winnerIndex];
  const winnerScore = scores[winnerIndex];
  const confidence = scoreConfidence(scores);
  const winnerLabel = escapeHtml(companyLabel(winner));
  const profiles = jobs.map(predictJobProfile);
  const winnerProfile = profiles[winnerIndex];

  // 총점 격차
  const totals = scores.map((s) => s.reduce((a, b) => a + b, 0));
  const winnerTotal = totals[winnerIndex];
  const maxOtherTotal = Math.max(...totals.filter((_, i) => i !== winnerIndex));
  const totalGap = winnerTotal - maxOtherTotal;
  const gapPct = maxOtherTotal > 0 ? Math.round((totalGap / maxOtherTotal) * 100) : 0;

  // ── 직군/연차별 중요 축 가중치 ──
  const ROLE_IMPORTANT_AXES = {
    '개발':     ['자율성', '성장성', '시장도전'],
    'PM/기획':  ['자율성', '조직빌딩', '성장성'],
    '디자인':   ['자율성', '성장성', '글로벌'],
    '마케팅':   ['성장성', '글로벌', '시장도전'],
    '영업/BD':  ['성장성', '글로벌', '시장도전'],
    '데이터/AI':['자율성', '성장성', '시장도전'],
    '운영':     ['안정성', '조직빌딩', '성장성'],
    '범용':     ['성장성', '자율성', '안정성'],
  };
  const SENIORITY_IMPORTANT_AXES = {
    '주니어':   ['성장성', '자율성'],
    '미드레벨': ['자율성', '성장성', '조직빌딩'],
    '시니어':   ['자율성', '조직빌딩', '시장도전'],
    '불명확':   ['성장성', '자율성'],
  };

  const importantAxes = [
    ...(ROLE_IMPORTANT_AXES[winnerProfile.role] || ROLE_IMPORTANT_AXES['범용']),
    ...(SENIORITY_IMPORTANT_AXES[winnerProfile.seniority] || []),
  ].filter((v, i, a) => a.indexOf(v) === i).slice(0, 4);

  // ── 우위 축 계산 (diff 기준 내림차순) ──
  const axisAnalysis = AXES.map((axis, i) => {
    const winS = winnerScore[i];
    const otherAvg = scores.filter((_, ji) => ji !== winnerIndex).length
      ? scores.filter((_, ji) => ji !== winnerIndex).reduce((acc, s) => acc + s[i], 0) / scores.filter((_, ji) => ji !== winnerIndex).length
      : winS;
    const diff = Math.round(winS - otherAvg);
    return { axis, winS, diff };
  });

  // 중요 축 중 우위인 것 우선, 최대 3개 표시
  const displayAxes = importantAxes
    .map((axis) => axisAnalysis.find((a) => a.axis === axis))
    .filter(Boolean)
    .sort((a, b) => b.diff - a.diff)
    .slice(0, 3);

  // 핵심 비교: 아이콘 + 텍스트 서술형
  const keyAxisNarrative = displayAxes.map(({ axis, winS, diff }) => {
    const icon = AXIS_ICONS[axis] || '';
    const color = AXIS_COLORS[axis] || '#888';
    const matched = getMatchedSignals(winner, axis);

    let compText = '';
    if (diff >= 10) compText = `상대 포지션보다 <b>+${diff}점</b> 앞서 있습니다.`;
    else if (diff >= 5) compText = `상대 포지션보다 소폭 우위입니다.`;
    else if (diff <= -10) compText = `이 축에서는 상대 포지션이 <b>${Math.abs(diff)}점</b> 우세합니다.`;
    else if (diff <= -5) compText = `이 축에서는 상대 포지션이 소폭 앞서 있습니다.`;
    else compText = `두 포지션의 차이가 크지 않습니다.`;

    let bodyText = '';
    if (matched.length > 0) {
      const kwDisplay = matched.slice(0, 3).map((k) => `'${k}'`).join(', ');
      const more = matched.length > 3 ? ` 외 ${matched.length - 3}개` : '';
      bodyText = `JD에서 ${kwDisplay}${more} 언급이 확인됩니다. ${compText}`;
    } else {
      const interpretation = getAxisInterpretation(axis, winS, diff, winnerProfile);
      bodyText = interpretation ? `${interpretation} ${compText}` : compText;
    }

    return `<div class="vd-narrative-row">
      <span class="vd-narrative-axis" style="color:${color}">${icon}<span>${axis}</span><b>${winS}</b></span>
      <span class="vd-narrative-text">${bodyText}</span>
    </div>`;
  }).join('');

  // ── 이런 분들에게 어울립니다 ──
  // 실제 우위 축 기반으로 합리적 표현 생성
  const FIT_COPY_BY_AXIS = {
    성장성:   '빠르게 성장하는 조직과 함께 커리어를 확장하고 싶은 분',
    자율성:   '실행 권한이 충분한 환경에서 오너십을 발휘하고 싶은 분',
    안정성:   '탄탄한 기반 위에서 안정적으로 전문성을 깊이 쌓고 싶은 분',
    글로벌:   '글로벌 시장이나 해외 협업 경험을 쌓고 싶은 분',
    조직빌딩: '팀을 직접 세우고 조직 문화를 만드는 경험을 원하는 분',
    시장도전: '새로운 판을 스스로 만들어보는 도전적 환경이 맞는 분',
  };

  const checkIcon = `<svg class="vd-fit-icon" width="13" height="13" viewBox="0 0 13 13" fill="none"><circle cx="6.5" cy="6.5" r="5" stroke="#9BD8FF" stroke-width="1.2" opacity="0.45"/><path d="M4 6.5L5.8 8.3L9 5" stroke="#9BD8FF" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/></svg>`;

  // 우위 축 우선 fit items
  const leadAxes = axisAnalysis
    .filter((a) => a.diff >= 5 && a.winS >= 25)
    .sort((a, b) => b.diff - a.diff)
    .slice(0, 3)
    .map((a) => a.axis);

  // 우위 축이 부족하면 상위 점수 축으로 보완
  const fallbackAxes = axisAnalysis
    .sort((a, b) => b.winS - a.winS)
    .filter((a) => a.winS >= 30)
    .map((a) => a.axis);

  const fitAxes = [...new Set([...leadAxes, ...fallbackAxes])].slice(0, 3);

  const fitItems = fitAxes
    .map((ax) => FIT_COPY_BY_AXIS[ax])
    .filter(Boolean)
    .map((text) => `<div class="vd-fit-item">${checkIcon}<span class="vd-fit-text">${text}</span></div>`)
    .join('');

  // ── 헤더 요약 ──
  const gapDesc = totalGap <= 5
    ? `두 포지션의 점수 차이가 크지 않습니다. 아래 항목을 비교해보세요.`
    : `JD 내용 기준으로 <b>${winnerLabel}</b>이 ${gapPct}% 우위입니다.`;

  const confLevel = confidence;
  const confText = {
    low:    'JD 키워드가 부족해 신뢰도가 낮습니다. 수치보다 직접 확인을 우선하세요.',
    medium: '일부 축은 추정값입니다. 격차가 작은 항목은 면접에서 직접 확인하세요.',
    high:   '주요 축에서 충분한 키워드가 감지됐습니다.',
  }[confLevel];

  return `
    <div class="verdict-hero">
      <div class="verdict-trophy">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
          <path d="M9 2C8.5 2 8 2.5 7 4.5H3.5C3.5 4.5 3.5 7.5 6 8.5C6.5 9.2 7.2 9.7 8 9.9V11H6.5C6 11 5.5 11.5 5.5 12H12.5C12.5 11.5 12 11 11.5 11H10V9.9C10.8 9.7 11.5 9.2 12 8.5C14.5 7.5 14.5 4.5 14.5 4.5H11C10 2.5 9.5 2 9 2Z" fill="#FFD166"/>
          <rect x="6" y="13" width="6" height="1.2" rx="0.6" fill="#FFD166" opacity="0.7"/>
          <rect x="5" y="14.5" width="8" height="1.2" rx="0.6" fill="#FFD166" opacity="0.5"/>
          <path d="M3.5 5.5C3.5 5.5 3 7.5 5 8.5" stroke="#FFD166" stroke-width="0.8" stroke-linecap="round" opacity="0.5"/>
          <path d="M14.5 5.5C14.5 5.5 15 7.5 13 8.5" stroke="#FFD166" stroke-width="0.8" stroke-linecap="round" opacity="0.5"/>
        </svg>
      </div>
      <div class="verdict-hero-text">
        <div class="verdict-hero-name">${winnerLabel}</div>
        <div class="verdict-hero-sub">${gapDesc}</div>
      </div>
    </div>

    <div class="vd-section">
      <div class="vd-section-title">앞서는 부분</div>
      ${keyAxisNarrative}
    </div>

    ${fitItems ? `
    <div class="vd-section">
      <div class="vd-section-title">이런 분들에게 어울립니다</div>
      ${fitItems}
    </div>` : ''}

    <div class="vd-confidence">
      <div class="vd-confidence-dot ${confLevel}"></div>
      <span>${confText}</span>
    </div>`;
}

// ── 축·직군·연차별 해석 메시지 ───────────────────────
function getAxisInterpretation(axis, score, diff, profile) {
  const { role, level } = profile;
  const isHigh = score >= 60;
  const isLow  = score < 30;
  const ahead  = diff >= 8;
  const behind = diff <= -8;

  const msg = {
    성장성: () => {
      if (isLow)  return '성장 신호가 JD에 없습니다. 현재 안정기 또는 정보 미기재일 수 있습니다.';
      if (isHigh && ahead) return level <= 1
        ? '빠르게 성장하는 조직에서 실력을 쌓기에 유리한 환경입니다.'
        : '영향력이 빠르게 커지는 환경 — 역할 확장 가능성이 높습니다.';
      if (behind) return '성장 신호는 상대 포지션이 더 강합니다. 단기 성장을 중시한다면 참고하세요.';
      return null;
    },
    자율성: () => {
      if (role === 'PM/기획' || role === '개발') {
        if (isHigh && ahead) return '오너십·주도 권한이 JD에 명시돼 있습니다. 실행 재량이 높은 포지션입니다.';
        if (isLow) return `${role} 직군에서 자율성은 핵심 변수입니다. 입사 전 의사결정 범위를 반드시 확인하세요.`;
      }
      if (isHigh) return '방향 설정과 실행을 직접 결정하는 구조가 JD에 드러납니다.';
      if (isLow)  return '역할 범위나 권한 구조가 JD에 명시되지 않았습니다. 면접에서 확인하세요.';
      return null;
    },
    안정성: () => {
      if (isHigh) return '투자유치·수익화·상장 등 재무 안정 신호가 확인됩니다.';
      if (isLow && level >= 3) return '시니어일수록 회사 재무 상태가 역할 지속성에 영향을 줍니다. 직접 확인하세요.';
      if (isLow)  return '재무·안정성 관련 정보가 JD에 없습니다. 공개된 투자/매출 정보를 참고하세요.';
      return null;
    },
    글로벌: () => {
      if (isHigh && ahead) return '해외 업무 비중이 JD에서 확인됩니다. 영어 실무 경험이 요구될 수 있습니다.';
      if (isLow)  return '해외 노출이 없는 포지션입니다. 글로벌 경험이 목표라면 다른 요소를 봐야 합니다.';
      return null;
    },
    조직빌딩: () => {
      if (level >= 3) {
        if (isHigh) return '팀 리딩·채용·프로세스 설계 권한이 JD에 명시돼 있습니다.';
        if (isLow)  return '시니어 포지션임에도 조직 관여 범위가 불명확합니다. 면접에서 확인하세요.';
      }
      if (level === 2 && isHigh) return '미드레벨에서 조직 기여 기회가 있는 포지션 — 성장 레버리지가 됩니다.';
      return null;
    },
    시장도전: () => {
      if (isHigh && ahead) return '신사업·개척 키워드가 확인됩니다. 불확실성이 높지만 굵직한 경험을 쌓을 수 있습니다.';
      if (isLow)  return '기존 사업 운영·개선 중심 포지션으로 보입니다. 개척보다 깊이 있는 실행에 가깝습니다.';
      return null;
    },
  }[axis];

  return msg ? msg() : null;
}

// ── AI 분석 결과 렌더링 ──────────────────────────────
function buildVerdictAI(result, jobs, scores) {
  const winnerIdx  = result.winner ?? getWinnerIndex(scores);
  const winnerJob  = jobs[winnerIdx];
  const winnerLabel = escapeHtml(companyLabel(winnerJob));

  // 헤더 (트로피 + 추천 이유)
  const header = `
    <div class="verdict-hero">
      <div class="verdict-trophy">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
          <path d="M9 2C8.5 2 8 2.5 7 4.5H3.5C3.5 4.5 3.5 7.5 6 8.5C6.5 9.2 7.2 9.7 8 9.9V11H6.5C6 11 5.5 11.5 5.5 12H12.5C12.5 11.5 12 11 11.5 11H10V9.9C10.8 9.7 11.5 9.2 12 8.5C14.5 7.5 14.5 4.5 14.5 4.5H11C10 2.5 9.5 2 9 2Z" fill="#FFD166"/>
          <rect x="6" y="13" width="6" height="1.2" rx="0.6" fill="#FFD166" opacity="0.7"/>
          <rect x="5" y="14.5" width="8" height="1.2" rx="0.6" fill="#FFD166" opacity="0.5"/>
        </svg>
      </div>
      <div class="verdict-hero-text">
        <div class="verdict-hero-name">${winnerLabel}</div>
        <div class="verdict-hero-sub">${escapeHtml(result.winner_reason || 'AI 추천 포지션')}</div>
      </div>
    </div>`;

  // 포지션별 카드
  const positionCards = (result.positions || []).map((pos) => {
    const job = jobs[pos.index];
    if (!job) return '';
    const color = PALETTE[pos.index] || '#888';
    const pros = (pos.pros || []).map((p) => `<span class="ai-tag pro">${escapeHtml(p)}</span>`).join('');
    const cons = (pos.cons || []).map((c) => `<span class="ai-tag con">${escapeHtml(c)}</span>`).join('');
    return `
      <div class="ai-position-card">
        <div class="ai-pos-header">
          <div class="ai-pos-dot" style="background:${color}"></div>
          <span class="ai-pos-company">${escapeHtml(companyLabel(job))}</span>
        </div>
        <div class="ai-pos-work">${escapeHtml(pos.real_work || '')}</div>
        <div class="ai-tag-row">${pros}${cons}</div>
        ${pos.fit_for ? `<div class="ai-fit-text">${escapeHtml(pos.fit_for)}</div>` : ''}
      </div>`;
  }).join('');

  // 직접 비교 섹션
  const hthItems = (result.head_to_head || []).map((item) => `
    <div class="ai-hth-item">
      <div class="ai-hth-topic">${escapeHtml(item.topic)}</div>
      <div class="ai-hth-summary">${escapeHtml(item.summary)}</div>
    </div>`).join('');
  const hthSection = hthItems ? `
    <div class="ai-hth-section">
      <div class="ai-hth-title">직접 비교</div>
      ${hthItems}
    </div>` : '';

  // 입사 전 확인 사항
  const checkItems = (result.must_check || []).map((item) => `
    <div class="ai-check-item">
      <span class="ai-check-bullet">›</span>
      <span>${escapeHtml(item)}</span>
    </div>`).join('');
  const checkSection = checkItems ? `
    <div class="ai-check-section">
      <div class="ai-check-title">입사 전 반드시 확인</div>
      ${checkItems}
    </div>` : '';

  return `<div class="ai-result">${header}${positionCards}${hthSection}${checkSection}</div>`;
}
