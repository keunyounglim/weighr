// background.js — Weighr
// 익스텐션 아이콘 클릭 시 사이드패널 열기

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(console.error);

// content_script → sidepanel 메시지 브릿지
// (content_script와 sidepanel은 직접 통신 불가 → background 경유)
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'JOB_SAVED') {
    chrome.runtime.sendMessage({ type: 'REFRESH_LIST' }).catch(() => {});
  }

  if (message.type === 'HISTORY_CLEARED') {
    chrome.tabs.query({ url: ['https://www.wanted.co.kr/*', 'https://wanted.co.kr/*'] }, (tabs) => {
      tabs.forEach((tab) => {
        chrome.tabs.sendMessage(tab.id, { type: 'HISTORY_CLEARED' }).catch(() => {});
      });
    });
  }

  // Claude API 호출 — sidepanel에서 직접 외부 fetch 불가하므로 background 경유
  if (message.type === 'CLAUDE_ANALYZE') {
    const { jobs, apiKey } = message;

    const systemPrompt = `당신은 구직자의 입장에서 채용 공고를 분석해주는 커리어 전문가입니다.
핵심만 짧고 직접적으로 말하세요. 형용사 남발 금지. 실제로 도움이 되는 정보만.`;

    const jobDescriptions = jobs.map((job, i) => {
      const label = `[포지션 ${i + 1}] ${job.company || '회사명 미상'} — ${job.title || '직무 미상'}`;
      const body = (job.body || '').slice(0, 3000);
      const tags = (job.tags || []).join(', ');
      return `${label}\n태그: ${tags}\nJD 내용:\n${body}`;
    }).join('\n\n---\n\n');

    const userPrompt = `다음 ${jobs.length}개 포지션을 구직자 관점에서 비교 분석해주세요.

${jobDescriptions}

아래 JSON 형식으로만 응답하세요. 다른 텍스트 없이 JSON만:
{
  "winner": 0,
  "winner_reason": "한 줄로 핵심 이유",
  "positions": [
    {
      "index": 0,
      "real_work": "실제 하게 될 일 (2-3문장, 구체적으로)",
      "pros": ["장점1", "장점2", "장점3"],
      "cons": ["단점/리스크1", "단점/리스크2"],
      "fit_for": "이런 사람에게 맞음 (1문장)"
    }
  ],
  "head_to_head": [
    {
      "topic": "비교 항목 (예: 성장 기회, 연봉 수준, 자율성 등)",
      "summary": "3개 포지션 직접 비교 (2-3문장)"
    }
  ],
  "must_check": ["입사 전 반드시 확인해야 할 것1", "확인해야 할 것2", "확인해야 할 것3"]
}`;

    fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 1500,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.error) {
          sendResponse({ ok: false, error: data.error.message || 'API 오류' });
          return;
        }
        const text = data.content?.[0]?.text || '';
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          sendResponse({ ok: false, error: '응답 파싱 실패' });
          return;
        }
        try {
          const result = JSON.parse(jsonMatch[0]);
          sendResponse({ ok: true, result });
        } catch {
          sendResponse({ ok: false, error: 'JSON 파싱 오류' });
        }
      })
      .catch((err) => {
        sendResponse({ ok: false, error: err.message });
      });

    return true; // 비동기 sendResponse 유지
  }
});
