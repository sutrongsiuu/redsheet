'use strict';
// 단어를 만드는 API를 부르는 부분. 맥 앱(main.js)과 아이폰 앱(web/native.js)이 함께 쓴다.
// fetch는 쓰는 쪽에서 넘겨준다. web이 true면 브라우저에서 부르는 것이다.
const Api = (fetch, web = false) => {
  const PROVIDERS = {
    gemini: { name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com' },
    openai: { name: 'OpenAI', base: 'https://api.openai.com/v1' },
    claude: { name: 'Claude', base: 'https://api.anthropic.com/v1' },
    custom: { name: '직접 입력', base: '' },
  };
  /* 서버가 붐빈다는 답. 회사의 문제라 잠깐 뒤에 다시 하면 되는 경우가 많다 */
  const BUSY = /overload|high demand|capacity|unavailable|try again later/i;
  const fail = (code, detail = '') => Object.assign(new Error(code), { code, detail: String(detail).slice(0, 600) });
  function checkBase(u) {
    let x;
    try {
      x = new URL(String(u).trim());
    } catch {
      throw fail('bad_url');
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname);
    if (x.protocol !== 'https:' && !(x.protocol === 'http:' && local)) throw fail('bad_url');
    return (x.origin + x.pathname).replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
  }
  const headers = (provider, key) => ({
    'content-type': 'application/json',
    ...(provider === 'gemini'
      ? { 'x-goog-api-key': key }
      : provider === 'claude'
        ? {
            'x-api-key': key,
            'anthropic-version': '2023-06-01',
            ...(web ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {}), // 브라우저에서 바로 부를 때 필요한 표시
          }
        : key
          ? { authorization: 'Bearer ' + key }
          : {}),
  });
  async function problem(res) {
    let msg = '';
    try {
      const t = await res.text();
      try {
        const j = JSON.parse(t);
        const e = (Array.isArray(j) ? j[0] : j)?.error;
        msg = e?.message || (typeof e === 'string' ? e : '') || j?.message || '';
      } catch {
        msg = '';
      }
    } catch {}
    const s = res.status;
    if (s === 401 || s === 403 || (s === 400 && /api key/i.test(msg))) return fail('bad_key', msg);
    if (s === 402 || s === 429 || /credit balance/i.test(msg)) return fail('rate_limited', msg);
    if (s === 404) return fail('no_model', msg);
    if (s === 400 || s === 422) return fail('bad_request', msg);
    if ([500, 502, 503, 504, 529].includes(s) || BUSY.test(msg)) return fail('busy', msg || 'HTTP ' + s);
    return fail('server', msg || 'HTTP ' + s);
  }
  async function call(url, opt) {
    let r;
    try {
      r = await fetch(url, opt);
    } catch (e) {
      if (opt.signal?.aborted) throw fail('cancelled');
      throw fail('network', e?.message);
    }
    if (!r.ok) throw await problem(r);
    return r;
  }

  const ver = (s) => Number((s.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1]);
  const NOT_TEXT =
    /(embed|image|tts|audio|realtime|live|transcribe|whisper|moderation|dall|sora|veo|imagen|lyria|robotics|computer-use|search|instruct|codex|cyber|healthcare|aqa|vision|guard|rerank)/i;
  async function models(provider, base, key) {
    const h = headers(provider, key),
      sig = AbortSignal.timeout(20000);
    if (provider === 'gemini') {
      const j = await (await call(base + '/v1beta/models?pageSize=1000', { headers: h, signal: sig })).json();
      const l = (j.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => String(m.name).replace(/^models\//, ''))
        .filter((n) => /^gem/.test(n) && !NOT_TEXT.test(n));
      l.sort((a, b) => ver(b) - ver(a) || a.length - b.length);
      return { list: l, pick: l.find((n) => /^gemini-[\d.]+-flash$/.test(n)) || l.find((n) => /flash/.test(n)) || l[0] };
    }
    const j = await (
      await call(base + (provider === 'claude' ? '/models?limit=100' : '/models'), { headers: h, signal: sig })
    ).json();
    const raw = (j.data || j.models || [])
      .map((m) => ({ id: String(m.id || m.name || ''), t: Date.parse(m.created_at) || m.created || 0 }))
      .filter((m) => m.id);
    let l = raw.filter(
      (m) => provider === 'custom' || (!NOT_TEXT.test(m.id) && (provider !== 'openai' || /^(gpt-|o\d)/.test(m.id))),
    );
    l.sort((a, b) =>
      provider === 'openai' ? ver(b.id) - ver(a.id) || a.id.length - b.id.length : b.t - a.t || a.id.localeCompare(b.id),
    );
    l = l.map((m) => m.id);
    const plain = l.filter((n) => !/-\d{4}-\d\d-\d\d$/.test(n));
    return {
      list: l,
      pick:
        (provider === 'openai'
          ? plain.find((n) => /(terra|mini)$/.test(n))
          : provider === 'claude'
            ? l.find((n) => /haiku/.test(n))
            : null) ||
        plain[0] ||
        l[0],
    };
  }

  /* 답을 빨리 받으려고 모델의 생각을 끄거나 줄이는 옵션. 모델마다 받는 값이 달라서 빠른 것부터 해 보고, 안 받으면 다음 것으로 넘어간다 */
  const gem = (thinkingLevel) => ({ generationConfig: { maxOutputTokens: 16384, thinkingConfig: { thinkingLevel } } }),
    gpt = (effort) => ({ reasoning: { effort } });
  const QUICK = {
    gemini: [gem('minimal'), gem('low'), {}],
    openai: [gpt('none'), gpt('minimal'), gpt('low'), {}],
    claude: [{ thinking: { type: 'disabled' } }, { thinking: { type: 'between_tools' } }, { output_config: { effort: 'low' } }, {}],
    custom: [{}],
  };
  /* 단어 만들기 요청 */
  function request(provider, base, model, prompt, quick) {
    if (provider === 'gemini')
      return [
        `${base}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 16384 },
          ...quick,
        },
      ];
    if (provider === 'openai')
      return [
        base + '/responses',
        { model, input: prompt, stream: true, store: false, ...quick },
      ];
    if (provider === 'claude')
      return [
        base + '/messages',
        { model, max_tokens: 8000, stream: true, messages: [{ role: 'user', content: prompt }], ...quick },
      ];
    return [base + '/chat/completions', { model, stream: true, messages: [{ role: 'user', content: prompt }] }];
  }
  function piece(provider, j) {
    const e = j.error || (j.type === 'response.failed' && j.response?.error);
    if (e)
      throw fail(
        /rate|quota|exhaust|billing/i.test(`${e.code} ${e.type} ${e.status}`)
          ? 'rate_limited'
          : BUSY.test(`${e.code} ${e.type} ${e.status} ${e.message}`)
            ? 'busy'
            : 'server',
        e.message,
      );
    if (provider === 'gemini') {
      if (j.promptFeedback?.blockReason) throw fail('refused');
      return (j.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p.thought)
        .map((p) => p.text || '')
        .join('');
    }
    if (provider === 'openai') return j.type === 'response.output_text.delta' ? j.delta || '' : '';
    if (provider === 'claude')
      return j.type === 'content_block_delta' && j.delta?.type === 'text_delta' ? j.delta.text || '' : '';
    return j.choices?.[0]?.delta?.content || '';
  }
  /* 서버가 붐비면(busy) 1초 쉬고 같은 모델로 한 번 더, 그래도 안 되면 같은 회사의 비슷하거나 가벼운 모델로 바로 넘어가고,
     마지막으로 3초 뒤 처음 모델로 한 번 더 한다. Gemini는 모델마다 사용 한도가 따로라 한도에 걸려도(rate_limited) 다른 모델로 넘어간다.
     비싼 모델로는 넘어가지 않는다. 글자를 받기 시작한 뒤에 끊기면 같은 글자가 두 번 오므로 다시 하지 않는다 */
  const alts = (k) => {
    if (k.provider === 'custom') return [];
    const base = (n) => n.replace(/-(\d{8}|latest)$/, ''),
      tier = k.provider === 'gemini' ? 'flash' : (k.model.match(/haiku|sonnet|opus|nano|mini/) || [])[0];
    if (!tier) return [];
    const seen = new Set([base(k.model)]); // 날짜가 붙은 이름과 안 붙은 이름은 같은 모델이다
    return (k.models || [])
      .filter((n) => n.includes(tier) && !/preview|exp/.test(n) && !seen.has(base(n)) && seen.add(base(n)))
      .slice(0, 2);
  };
  const nap = (ms, signal) =>
    new Promise((ok, no) => {
      if (signal.aborted) return no(fail('cancelled'));
      const t = setTimeout(ok, ms);
      signal.addEventListener('abort', () => (clearTimeout(t), no(fail('cancelled'))), { once: true });
    });
  async function ask(k, key, base, prompt, signal, onText, found) {
    const plan = [[k.model, 0], [k.model, 1000], ...alts(k).map((m) => [m, 0]), [k.model, 3000]],
      hit = new Set(); // 한도에 걸린 모델은 다시 부르지 않는다
    let fed = false,
      er = null;
    for (const [m, w] of plan) {
      if (hit.has(m)) continue;
      if (w && er?.code === 'busy') await nap(w, signal);
      try {
        const feed = (d) => {
          fed = true;
          onText(d);
        };
        return await once({ ...k, model: m }, key, base, prompt, signal, feed, m === k.model ? found : null);
      } catch (e) {
        if (fed || !(e.code === 'busy' || (e.code === 'rate_limited' && k.provider === 'gemini'))) throw e;
        if (e.code === 'rate_limited') hit.add(m);
        er = e;
      }
    }
    throw er;
  }
  /* k.quick = {model, i}: 이 모델이 받아들인 QUICK의 자리. 처음 한 번만 찾고 found로 알려 키와 함께 적어 둔다 */
  async function once(k, key, base, prompt, signal, onText, found) {
    const send = (quick) => {
      const [url, body] = request(k.provider, base, k.model, prompt, quick);
      return call(url, { method: 'POST', headers: headers(k.provider, key), body: JSON.stringify(body), signal });
    };
    const l = QUICK[k.provider],
      old = k.quick?.model === k.model && l[k.quick.i] ? k.quick.i : -1;
    let res;
    for (const i of [...(old < 0 ? [] : [old]), ...l.keys()]) {
      try {
        res = await send(l[i]);
        if (i !== old) found?.({ model: k.model, i });
        break;
      } catch (e) {
        if (e.code !== 'bad_request' || i === l.length - 1) throw e;
      }
    }
    const rd = res.body.getReader(),
      dec = new TextDecoder();
    let buf = '',
      text = '';
    const eat = (line) => {
      if (!line.startsWith('data:')) return;
      const s = line.slice(5).trim();
      if (!s || s === '[DONE]') return;
      let j;
      try {
        j = JSON.parse(s);
      } catch {
        return;
      }
      const d = piece(k.provider, j);
      if (d) {
        text += d;
        onText(d);
      }
    };
    for (;;) {
      let r;
      try {
        r = await rd.read();
      } catch (e) {
        throw fail(signal.aborted ? 'cancelled' : 'network', e?.message);
      }
      if (r.done) break;
      buf += dec.decode(r.value, { stream: true });
      const ls = buf.split(/\r?\n/);
      buf = ls.pop();
      ls.forEach(eat);
    }
    eat(buf);
    if (!text.trim()) throw fail('refused');
    return text;
  }

  /* 키 목록 관리. 저장과 암호화는 쓰는 쪽이 맡는다. 화면 쪽에는 끝 4자리만 보낸다.
     read() 저장된 목록, write(목록), seal(키) 암호화, unseal(암호) 풀기, id() 새 이름, bases 검사용 주소 */
  const ring = ({ read, write, seal, unseal, id, bases }) => {
    const store = async () => {
      const k = await read();
      return k && Array.isArray(k.list) ? k : { list: [], active: null };
    };
    const pub = (k) => ({ active: k.active, list: k.list.map(({ secret, ...r }) => r) });
    const baseOf = (k) => bases?.[k.provider] || (k.provider === 'custom' ? k.base : PROVIDERS[k.provider].base);
    const edit = async (f) => {
      const s = await store();
      await f(s);
      await write(s);
      return pub(s);
    };
    const find = (s, x) => {
      const k = s.list.find((y) => y.id === x);
      if (!k) throw fail('no_key');
      return k;
    };
    return {
      list: async () => pub(await store()),
      add: async (o) => {
        const provider = Object.hasOwn(PROVIDERS, o?.provider) ? o.provider : null,
          key = String(o?.key || '').trim();
        if (!provider) throw fail('bad_request');
        if (!key && provider !== 'custom') throw fail('no_key');
        if (/[^\x21-\x7e]/.test(key)) throw fail('bad_key');
        const secret = key ? await seal(key) : '';
        const base = provider === 'custom' ? checkBase(o.base) : '';
        const m = await models(provider, baseOf({ provider, base }), key);
        if (!m.list.length) throw fail('no_model');
        return edit((s) => {
          const k = {
            id: id(),
            provider,
            base,
            label: String(o.label || '')
              .trim()
              .slice(0, 30),
            last4: key.slice(-4),
            model: m.pick,
            models: m.list.slice(0, 120),
            secret,
          };
          s.list.push(k);
          s.active = k.id;
        });
      },
      set: (x, o) =>
        edit((s) => {
          const k = find(s, x);
          if (o.active) s.active = x;
          if (typeof o.model === 'string' && k.models.includes(o.model)) k.model = o.model;
        }),
      models: async (x) => {
        const k = find(await store(), x),
          m = await models(k.provider, baseOf(k), k.secret ? await unseal(k.secret) : '');
        return edit((s) => {
          const n = find(s, x);
          n.models = m.list.slice(0, 120);
          if (!n.models.includes(n.model)) n.model = m.pick;
        });
      },
      drop: (x) =>
        edit((s) => {
          s.list = s.list.filter((k) => k.id !== x);
          if (s.active === x) s.active = s.list[0]?.id || null;
        }),
      ask: async (prompt, signal, onText) => {
        const s = await store(),
          k = find(s, s.active);
        return ask(k, k.secret ? await unseal(k.secret) : '', baseOf(k), String(prompt), signal, onText, (quick) =>
          edit((n) => {
            const m = n.list.find((x) => x.id === k.id);
            if (m) m.quick = quick;
          }).catch(() => {}),
        );
      },
    };
  };

  return { fail, ring };
};
if (typeof module === 'object') module.exports = Api;
