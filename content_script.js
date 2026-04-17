// content_script.js — Weighr
// MutationObserver로 h1 렌더 타이밍을 정확히 감지해서 저장

const DEBUG = false;
function log(...args) { if (DEBUG) console.log('[Weighr]', ...args); }
function warn(...args) { if (DEBUG) console.warn('[Weighr]', ...args); }

log('injected:', location.href);

const MAX_HISTORY = 20;
const TIMEOUT_MS  = 15000; // 최대 대기 15초

let lastSavedKey = null;
let lastSavedAt = 0;
let lastSavedSignature = null;
let localSuspendUntil = 0;
let saveAttemptToken = 0;
let lastObservedPath = location.pathname;

function isJobUrl(urlString = location.href) {
  try {
    const u = new URL(urlString);
    return /\/wd\/\d+/.test(u.pathname);
  } catch {
    return false;
  }
}

function getJobId(urlString = location.href) {
  const m = urlString.match(/\/wd\/(\d+)/);
  return m ? m[1] : null;
}

function extractWdIdFromUrl(urlString = '') {
  const m = String(urlString).match(/\/wd\/(\d+)/);
  return m ? m[1] : null;
}

function getJobTitle() {
  const h1 = document.querySelector('h1')?.innerText?.trim();
  if (h1) return h1;

  const og = document.querySelector('meta[property="og:title"]')?.content?.trim() || '';
  if (og) {
    const stripped = og
      .replace(/^\[[^\]]+\]\s*/g, '')
      .replace(/\s*\|\s*원티드.*$/i, '')
      .trim();
    if (stripped) return stripped;
  }

  const title = (document.title || '')
    .replace(/\s*-\s*원티드.*$/i, '')
    .replace(/\s*\|\s*원티드.*$/i, '')
    .trim();
  return title || '';
}

function cleanText(v = '') {
  return v.replace(/\s+/g, ' ').trim();
}

function normalizeCompanyName(v = '') {
  return cleanText(String(v).replace(/[()[\]{}]/g, ''));
}

function isValidCompanyName(v = '') {
  const s = normalizeCompanyName(v);
  if (!s) return false;
  if (s.length < 2 || s.length > 40) return false;

  const blocked = [
    '원티드', '채용', '포지션', '지원하기', '북마크', '스크랩', '상세', '바로가기',
    '포지션 상세', '기업정보', '연봉', '리뷰', '비교',
  ];
  if (blocked.some((b) => s.includes(b))) return false;
  return true;
}

function parseCompanyFromDocumentTitle(currentTitle = '') {
  const t = cleanText(document.title || '');
  const job = cleanText(currentTitle || '');
  if (job && !t.includes(job)) return null;

  if (job) {
    const escaped = job.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escaped}\\s*-\\s*([^|]+)\\|\\s*원티드`, 'i');
    const m = t.match(re);
    if (m?.[1] && isValidCompanyName(m[1])) return cleanText(m[1]);
  }

  const patterns = [
    /-\s*([^|\-]+)\s*\|\s*원티드/i,
    /\|\s*([^|\-]+)\s*-\s*원티드/i,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m?.[1] && isValidCompanyName(m[1])) return cleanText(m[1]);
  }
  return null;
}

function parseCompanyFromOgTitle() {
  const og = cleanText(document.querySelector('meta[property="og:title"]')?.content || '');
  if (!og) return null;
  const m = og.match(/^\[([^\]]+)\]/);
  if (!m?.[1]) return null;
  const c = normalizeCompanyName(m[1]);
  return isValidCompanyName(c) ? c : null;
}

function parseCompanyFromJsonLd() {
  const nodes = document.querySelectorAll('script[type="application/ld+json"]');
  for (const node of nodes) {
    try {
      const raw = JSON.parse(node.textContent || 'null');
      const queue = Array.isArray(raw) ? [...raw] : [raw];
      while (queue.length) {
        const item = queue.shift();
        if (!item || typeof item !== 'object') continue;
        if (Array.isArray(item)) {
          queue.push(...item);
          continue;
        }

        const org = item.hiringOrganization || item.organization;
        const orgName = typeof org === 'string' ? org : org?.name;
        if (isValidCompanyName(orgName)) return cleanText(orgName);

        Object.values(item).forEach((v) => {
          if (v && typeof v === 'object') queue.push(v);
        });
      }
    } catch {
      // ignore malformed json-ld
    }
  }
  return null;
}

function parseCompanyFromHeaderMetaLine() {
  const titleEl = document.querySelector('h1');
  if (!titleEl) return null;

  const titleRect = titleEl.getBoundingClientRect();
  const scopeRoots = [];
  let cur = titleEl.parentElement;
  for (let i = 0; i < 4 && cur; i += 1) {
    scopeRoots.push(cur);
    cur = cur.parentElement;
  }
  const nodes = [];
  scopeRoots.forEach((root) => {
    root.querySelectorAll(':scope > a, :scope > span, :scope > p, :scope > div').forEach((n) => nodes.push(n));
  });

  let best = null;
  let bestScore = Infinity;

  nodes.forEach((el) => {
    // h1 내부/하위 요소는 제외
    if (titleEl.contains(el)) return;

    const txt = cleanText(el.innerText || '');
    if (!txt || txt.length > 80) return;
    const hasMetaSep = txt.includes('∙') || txt.includes('·') || txt.includes('|');
    if (!hasMetaSep) return;
    const firstRaw = txt.split(/[∙·|]/)[0] || '';
    const first = normalizeCompanyName(firstRaw);
    if (!isValidCompanyName(first)) return;
    if (first.includes('포지션')) return;
    if (first.includes('상세')) return;
    if (first.startsWith('[')) return;

    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    // 제목 바로 위 메타 라인만 허용
    if (r.bottom > titleRect.top + 6) return;
    if (titleRect.top - r.bottom > 84) return;
    // 수평으로 제목과 충분히 겹치거나, 왼쪽 정렬이 매우 유사해야 함
    const overlapX = Math.min(r.right, titleRect.right) - Math.max(r.left, titleRect.left);
    if (overlapX < 20 && Math.abs(r.left - titleRect.left) > 28) return;

    const dy = Math.abs(r.bottom - titleRect.top);
    const dx = Math.abs(r.left - titleRect.left);
    const score = dy * 2 + dx * 0.15;
    if (score < bestScore) {
      bestScore = score;
      best = first;
    }
  });

  return best;
}

function parseMetaInfoNearTitle() {
  const titleEl = document.querySelector('h1');
  if (!titleEl) return { location: null, experience: null };
  const titleRect = titleEl.getBoundingClientRect();
  const scopeRoots = [];
  let cur = titleEl.parentElement;
  for (let i = 0; i < 4 && cur; i += 1) {
    scopeRoots.push(cur);
    cur = cur.parentElement;
  }
  const nodes = [];
  scopeRoots.forEach((root) => {
    root.querySelectorAll(':scope > a, :scope > span, :scope > p, :scope > div').forEach((n) => nodes.push(n));
  });

  let bestText = '';
  let bestScore = Infinity;
  nodes.forEach((el) => {
    const txt = cleanText(el.innerText || '');
    if (!txt || txt.length > 120) return;
    if (!(txt.includes('∙') || txt.includes('·') || txt.includes('|'))) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    if (r.bottom > titleRect.top + 6) return;
    if (titleRect.top - r.bottom > 96) return;
    const dy = Math.abs(r.bottom - titleRect.top);
    const dx = Math.abs(r.left - titleRect.left);
    const score = dy * 2 + dx * 0.2;
    if (score < bestScore) {
      bestScore = score;
      bestText = txt;
    }
  });

  if (!bestText) return { location: null, experience: null };
  const parts = bestText.split(/[∙·|]/).map(cleanText).filter(Boolean);
  const location = parts.find((p) => /(서울|경기|인천|부산|대구|대전|광주|울산|세종|제주|원격|재택|하이브리드)/.test(p)) || null;
  const experience = parts.find((p) => /(\d+\+?년|신입|경력|미만|이상)/.test(p)) || null;
  return { location, experience };
}

function parseResponseRate() {
  const responsePattern = /응답률\s*(매우\s*높음|높음|보통|낮음|\d{1,3}%)/;
  const direct = [...document.querySelectorAll('[class*="response"], [class*="Response"]')]
    .map((el) => cleanText(el.innerText || ''))
    .find((txt) => responsePattern.test(txt));
  if (direct) {
    const m = direct.match(responsePattern);
    return m ? `응답률 ${m[1]}` : direct;
  }

  const elems = document.querySelectorAll('span, p, div, li');
  const limit = Math.min(elems.length, 700);
  for (let i = 0; i < limit; i += 1) {
    const txt = cleanText(elems[i].innerText || '');
    if (!txt || txt.length > 36) continue;
    const m = txt.match(responsePattern);
    if (m) return `응답률 ${m[1]}`;
  }
  return null;
}

function parseCompanyFromNearbyCompanyLink() {
  const titleEl = document.querySelector('h1');
  if (!titleEl) return null;

  const titleRect = titleEl.getBoundingClientRect();
  const scopeRoots = [];
  let cur = titleEl.parentElement;
  for (let i = 0; i < 4 && cur; i += 1) {
    scopeRoots.push(cur);
    cur = cur.parentElement;
  }
  const links = [];
  scopeRoots.forEach((root) => {
    root.querySelectorAll('a[href*="/company/"], a[href*="/companies/"]').forEach((a) => links.push(a));
  });

  let best = null;
  let bestScore = Infinity;
  links.forEach((a) => {
    const c = normalizeCompanyName(a.innerText || '');
    if (!isValidCompanyName(c)) return;
    const r = a.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    if (r.bottom > titleRect.top + 6) return;
    if (titleRect.top - r.bottom > 90) return;
    const score = Math.abs(r.bottom - titleRect.top) * 2 + Math.abs(r.left - titleRect.left) * 0.12;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  });
  return best;
}

function toNorm(v = '') {
  return String(v).replace(/\s+/g, ' ').trim().toLowerCase();
}

function isTitleSimilar(a, b) {
  const x = toNorm(a);
  const y = toNorm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return x.includes(y) || y.includes(x);
}

function parseCompanyFromNextData(jobId, currentTitle) {
  const nextDataEl = document.getElementById('__NEXT_DATA__');
  if (!nextDataEl?.textContent) return null;
  try {
    const data = JSON.parse(nextDataEl.textContent);
    const targetIds = new Set([String(jobId), Number(jobId)]);

    const queue = [data];
    while (queue.length) {
      const node = queue.shift();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        queue.push(...node);
        continue;
      }

      const idKeys = ['id', 'wdId', 'jobId', 'postingId'];
      const isTarget = idKeys.some((k) => targetIds.has(node[k]));
      if (isTarget) {
        const nodeTitle =
          node.title ||
          node.position ||
          node.jobTitle ||
          node.name ||
          node.postingTitle ||
          '';
        if (currentTitle && nodeTitle && !isTitleSimilar(currentTitle, nodeTitle)) {
          // 동일 ID라도 추천/연관 블록에 다른 공고가 섞인 경우 방지
          continue;
        }

        const direct = [
          node.companyName,
          node.company_name,
          node.company?.name,
          node.company?.companyName,
          node.companyInfo?.name,
          node.employer?.name,
        ].find((v) => isValidCompanyName(v));
        if (direct) return cleanText(direct);
      }

      Object.values(node).forEach((v) => {
        if (v && typeof v === 'object') queue.push(v);
      });
    }
  } catch {
    // ignore parse error
  }
  return null;
}

function getCompanyName(jobId) {
  const currentTitle = getJobTitle();
  const candidates = [];
  const pushCandidate = (source, value) => {
    const v = normalizeCompanyName(value);
    if (!isValidCompanyName(v)) return;
    candidates.push({ source, value: v });
  };

  // 1) __NEXT_DATA__ (가장 신뢰, 현재 wd id 기반)
  const nextDataCompany = parseCompanyFromNextData(jobId, currentTitle);
  pushCandidate('next', nextDataCompany);

  // 2) 회사 링크
  const linkCompany = parseCompanyFromNearbyCompanyLink();
  pushCandidate('link', linkCompany);

  // 3) 화면 헤더 라인
  const headerCompany = parseCompanyFromHeaderMetaLine();
  pushCandidate('header', headerCompany);

  // 4) og:title (현재 wd와 동일할 때만)
  const ogCompany = parseCompanyFromOgTitle();
  const ogUrl = document.querySelector('meta[property="og:url"]')?.content || '';
  const ogId = extractWdIdFromUrl(ogUrl);
  if (ogId && String(ogId) === String(jobId)) {
    pushCandidate('og', ogCompany);
  }

  if (!candidates.length) return '알 수 없음';

  // 동일 값이 2회 이상 나오면 최우선
  const counts = new Map();
  candidates.forEach((c) => counts.set(c.value, (counts.get(c.value) || 0) + 1));
  const consensus = [...counts.entries()].find(([, n]) => n >= 2)?.[0];
  if (consensus) return consensus;

  // 합의가 없으면 source 우선순위: next > link > header > og
  const priority = { next: 0, link: 1, header: 2, og: 3 };
  candidates.sort((a, b) => priority[a.source] - priority[b.source]);
  const found = candidates[0]?.value;

  return found || '알 수 없음';
}

// ── h1이 DOM에 나타날 때까지 기다린 후 파싱 ──────────
function waitForH1(callback) {
  // 이미 있으면 즉시
  if (getJobTitle()) {
    callback();
    return;
  }

  const start = Date.now();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    clearInterval(pollTimer);
    observer.disconnect();
    callback();
  };

  const observer = new MutationObserver(() => {
    const title = getJobTitle();
    if (title) {
      log('title detected after', Date.now() - start, 'ms:', title);
      finish();
    } else if (Date.now() - start > TIMEOUT_MS) {
      warn('timeout waiting for title');
      clearInterval(pollTimer);
      observer.disconnect();
    }
  });

  const pollTimer = setInterval(() => {
    const title = getJobTitle();
    if (title) {
      log('title detected by poll after', Date.now() - start, 'ms:', title);
      finish();
      return;
    }
    if (Date.now() - start > TIMEOUT_MS) {
      clearInterval(pollTimer);
      observer.disconnect();
      warn('timeout waiting for title (poll)');
    }
  }, 250);

  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
  });
}

// ── JD 파싱 ──────────────────────────────────────────
function parseAndSave() {
  if (!isJobUrl()) return true;

  const jobId = getJobId();
  if (!jobId) return false;

  const title = getJobTitle();
  if (!title) return false;
  if (title.length < 2) return false;
  const h1El = document.querySelector('h1');
  const h1Title = cleanText(h1El?.innerText || '');

  // 회사명
  const company = getCompanyName(jobId);
  const metaInfo = parseMetaInfoNearTitle();

  // JD 본문
  const bodyEl =
    document.querySelector('[class*="JobDescription"]') ||
    document.querySelector('[class*="job_description"]') ||
    document.querySelector('article') ||
    document.querySelector('main');
  const body = bodyEl?.innerText?.trim().slice(0, 4000) || '';
  const bodyReady = body.length >= 80;
  const titleReady = !!h1El && h1Title.length >= 2;
  const renderReady = titleReady || bodyReady;
  if (!renderReady) return false;

  // 원티드 태그 (연봉·규모·설립연수 등 구조화 정보)
  const tags = [...new Set(
    [...document.querySelectorAll('[class*="tag"],[class*="Tag"],[class*="badge"],[class*="Badge"],[class*="chip"],[class*="Chip"]')]
      .map(el => el.innerText?.trim())
      .filter(t => t && t.length > 1 && t.length < 40)
  )];

  // 원티드 매칭 점수
  const matchRaw = document.querySelector('[class*="MatchRate"],[class*="match_rate"],[class*="matchRate"]')?.innerText;
  const matchScore = matchRaw ? parseInt(matchRaw) || null : null;

  const job = {
    id:        jobId,
    url:       location.href,
    title,
    company,
    location:  metaInfo.location || null,
    experience: metaInfo.experience || null,
    responseRate: parseResponseRate(),
    body,
    tags,
    matchScore,
    savedAt:   Date.now(),
  };

  const saveKey = `${job.id}:${job.title}`;
  const saveSignature = JSON.stringify({
    id: job.id,
    title: job.title,
    company: job.company,
    location: job.location,
    experience: job.experience,
    responseRate: job.responseRate,
    matchScore: job.matchScore,
    body: job.body?.slice(0, 200),
    tags: job.tags,
  });
  if (
    saveKey === lastSavedKey &&
    saveSignature === lastSavedSignature &&
    Date.now() - lastSavedAt < 3000
  ) {
    return true;
  }

  log('saving:', company, '/', title, '| tags:', tags.length);

  if (Date.now() < localSuspendUntil) return false;

  chrome.storage.local.get(['history'], ({ history = [] }) => {
    const prev = history.find((j) => j.id === job.id);
    const sameTags =
      Array.isArray(prev?.tags) &&
      prev.tags.length === job.tags.length &&
      prev.tags.every((t, i) => t === job.tags[i]);
    const unchanged =
      !!prev &&
      prev.title === job.title &&
      prev.company === job.company &&
      prev.body === job.body &&
      prev.responseRate === job.responseRate &&
      prev.matchScore === job.matchScore &&
      sameTags;

    if (unchanged) {
      return true;
    }

    const next = [job, ...history.filter(j => j.id !== job.id)].slice(0, MAX_HISTORY);
    chrome.storage.local.set({ history: next }, () => {
      lastSavedKey = saveKey;
      lastSavedSignature = saveSignature;
      lastSavedAt = Date.now();
      log('saved ✓ total:', next.length);
      chrome.runtime.sendMessage({ type: 'JOB_SAVED' }).catch(() => {});
    });
  });

  return true;
}

function tryParseAndSaveWithRetry(attempts = 8, delayMs = 450) {
  const token = ++saveAttemptToken;
  const run = (left) => {
    if (token !== saveAttemptToken) return;
    const ok = parseAndSave();
    if (ok || left <= 0) return;
    setTimeout(() => run(left - 1), delayMs);
  };
  run(attempts);
  setTimeout(() => {
    if (token !== saveAttemptToken) return;
    parseAndSave();
  }, Math.max(2200, delayMs * 6));
  setTimeout(() => {
    if (token !== saveAttemptToken) return;
    parseAndSave();
  }, Math.max(4200, delayMs * 10));
}

// ── SPA 네비게이션 감지 ──────────────────────────────
// 원티드는 페이지 이동 시 history.pushState를 씀
// popstate + pushState 패치로 URL 변경을 즉시 감지

function onUrlChange(newUrl) {
  if (isJobUrl(newUrl)) {
    log('SPA nav to:', newUrl);
    tryParseAndSaveWithRetry(18, 260);
    waitForH1(() => {
      // h1이 감지됐어도 React가 상세 내용 채우는 데 약간 더 걸릴 수 있음
      setTimeout(() => tryParseAndSaveWithRetry(16, 300), 200);
    });
  }
}

function startUrlFallbackWatcher() {
  setInterval(() => {
    if (location.pathname !== lastObservedPath) {
      lastObservedPath = location.pathname;
      onUrlChange(location.href);
    }
  }, 700);
}

// pushState 인터셉트
const _push = history.pushState.bind(history);
history.pushState = function(...args) {
  _push(...args);
  onUrlChange(location.href);
};
const _replace = history.replaceState.bind(history);
history.replaceState = function(...args) {
  _replace(...args);
  onUrlChange(location.href);
};
window.addEventListener('popstate', () => onUrlChange(location.href));
window.addEventListener('hashchange', () => onUrlChange(location.href));
window.addEventListener('pageshow', () => {
  if (isJobUrl()) tryParseAndSaveWithRetry(12, 260);
});
window.addEventListener('focus', () => {
  if (isJobUrl()) tryParseAndSaveWithRetry(10, 260);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && isJobUrl()) tryParseAndSaveWithRetry(10, 260);
});

if (chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'HISTORY_CLEARED') {
      localSuspendUntil = Date.now() + 2000;
    }
  });
}

// ── 최초 실행 ────────────────────────────────────────
if (isJobUrl()) {
  waitForH1(() => {
    setTimeout(() => tryParseAndSaveWithRetry(16, 300), 200);
  });
}
startUrlFallbackWatcher();
