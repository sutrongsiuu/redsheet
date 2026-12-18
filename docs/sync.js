'use strict';
// 기기 연동: 단어장을 GitHub 비공개 저장소에 두고 맥, 아이폰, 아이패드를 같은 내용으로 맞춘다.
// 맥 앱(main.js), 아이폰 앱(web/native.js), 화면(app.js의 Sync.merge)이 함께 쓴다.
//
// 저장소의 파일: state.json 설정과 공부한 날, covered.json 이미 아는 단어,
//               words/YYYY-MM.json 단어, prog/YYYY-MM.json 외운 정도
// 합치는 방법: 마지막으로 맞춘 내용(base)과 견줘 각 기기에서 바뀐 것만 골라 더한다.
const Sync = (() => {
  const fail = (code, detail = '') => Object.assign(new Error(code), { code, detail: String(detail).slice(0, 200) });
  const obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

  /* ── 합치기 ── */
  const eq = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => eq(x, b[i]));
    const on = (o) => Object.keys(o).filter((k) => o[k] !== undefined),
      k = on(a);
    return k.length === on(b).length && k.every((x) => b[x] !== undefined && eq(a[x], b[x]));
  };
  /* 한쪽만 바꿨으면 바꾼 쪽, 둘 다 바꿨으면 both(b, l, r) */
  const pick = (b, l, r, both) => (eq(l, r) || eq(r, b) ? l : eq(l, b) ? r : both(b, l, r));
  const bigger = (_, l, r) => (l === undefined ? r : r === undefined ? l : l > r ? l : r);
  const keysOf = (...o) => [...new Set(o.flatMap((x) => Object.keys(x || {})))];
  const tidy = (o) => {
    for (const k in o) if (o[k] === undefined) delete o[k];
    return o;
  };
  const each = (b, l, r, f) => tidy(Object.fromEntries(keysOf(l, r).map((k) => [k, f(k, b?.[k], l?.[k], r?.[k])])));
  /* 횟수는 두 기기에서 늘어난 만큼 더한다. 맞춘 적이 없으면 큰 쪽 */
  const sum = (b, l, r) => {
    if (b === undefined && l !== undefined && r !== undefined) return Math.max(l, r);
    return Math.max(0, (b || 0) + ((l || 0) - (b || 0)) + ((r || 0) - (b || 0)));
  };
  const mergeProg = (b, l, r) =>
    pick(b, l, r, () => {
      if (!l || !r) return l || r;
      // 같은 때에 매긴 것이면 같은 기록이다
      const last = (l.t || 0) !== (r.t || 0) ? ((l.t || 0) > (r.t || 0) ? l : r) : (l.r || 0) + (l.x || 0) > (r.r || 0) + (r.x || 0) ? l : r,
        once = l.t && l.t === r.t;
      return each(b, l, r, (k, x, y, z) =>
        k === 'r' || k === 'x' ? (once ? Math.max(y || 0, z || 0) : sum(b ? x || 0 : undefined, y || 0, z || 0)) : k === 'star' ? pick(x, y, z, bigger) : last[k],
      );
    });
  const norm = (s) => String(s ?? '').toLowerCase().trim();
  const mergeSet = (b, l, r) => {
    const B = new Map((b?.words || []).map((w) => [w.id, w])),
      L = new Map((l?.words || []).map((w) => [w.id, w])),
      R = new Map((r?.words || []).map((w) => [w.id, w])),
      words = [],
      more = [],
      moved = {};
    for (const [id, w] of R) {
      if (L.has(id)) words.push(pick(B.get(id), L.get(id), w, () => L.get(id)));
      else if (!B.has(id)) words.push(w); // 없으면 이 기기에서 지운 것
    }
    for (const [id, w] of L) {
      if (R.has(id) || B.has(id)) continue; // B에만 있으면 다른 기기에서 지운 것
      const twin = l.kind === 'mine' && [...R.values()].find((x) => !B.has(x.id) && norm(x.w) === norm(w.w));
      if (twin) moved[id] = twin.id; // 두 기기에서 같은 단어를 따로 추가했다
      else more.push(w);
    }
    if (!words.length && !more.length) return null;
    const top = l || r,
      all = top.kind === 'mine' ? [...more, ...words] : [...words, ...more],
      have = new Set(all.map((w) => w.id)),
      lp = { ...l?.prog };
    for (const id in moved) {
      if (lp[id]) lp[moved[id]] = lp[id];
      delete lp[id];
    }
    const s = each(b, l, r, (k, x, y, z) => (k === 'words' || k === 'prog' ? null : !l ? z : !r ? y : pick(x, y, z, bigger)));
    s.words = all;
    s.prog = each(b?.prog, lp, r?.prog, (id, x, y, z) => (have.has(id) ? mergeProg(x ?? (b && {}), y, z) : undefined));
    return s;
  };
  const byId = (d) => new Map((d?.sets || []).map((s) => [s.id, s]));
  /* base가 없으면(처음 맞추면) 양쪽 것을 모두 남기고, 설정은 저장소 것을 따른다 */
  const merge = (base, l, r) => {
    const B = byId(base),
      L = byId(l),
      R = byId(r),
      sets = [];
    for (const id of new Set([...R.keys(), ...L.keys()])) {
      const s = mergeSet(B.get(id), L.get(id), R.get(id));
      if (s) sets.push(s);
    }
    return {
      v: 1,
      sets,
      cfg: base
        ? each(base.cfg, l.cfg, r.cfg, (k, x, y, z) =>
            pick(x, y, z, () => (k === 'turn' ? z : k === 'autoLast' || k === 'autoFrom' ? bigger(x, y, z) : y)),
          )
        : { ...l.cfg, ...r.cfg, autoLast: bigger(0, l.cfg?.autoLast, r.cfg?.autoLast) },
      days: each(base?.days, l.days, r.days, (d, x, y, z) => each(x, y, z, (k, p, q, s) => sum(base ? p || 0 : undefined, q || 0, s || 0))),
      covered: [...new Set([...(r.covered || []), ...(l.covered || [])])],
    };
  };
  /* 순서와 상관없이 같은 내용인가 */
  const same = (a, b) => {
    const A = byId(a),
      C = byId(b),
      x = new Set(a.covered),
      y = new Set(b.covered);
    return (
      eq(a.cfg || {}, b.cfg || {}) &&
      eq(a.days || {}, b.days || {}) &&
      x.size === y.size &&
      [...x].every((w) => y.has(w)) &&
      A.size === C.size &&
      [...A].every(([id, s]) => C.has(id) && eq(s, C.get(id)))
    );
  };

  /* ── 파일로 나누고 모으기: 자주 바뀌는 기록과 거의 안 바뀌는 단어를 달마다 따로 둔다 ── */
  const OURS = /^(state|covered|(words|prog)\/\d{4}-\d\d)\.json$/;
  const month = (s) => (String(s.id).match(/\d{4}-\d\d/) || [String(s.date).slice(0, 7)])[0];
  const split = (d, seen) => {
    const f = { 'state.json': { v: 1, cfg: d.cfg || {}, days: d.days || {}, seen }, 'covered.json': d.covered || [] };
    for (const s of [...d.sets].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const { prog, studied, quiz, ...rest } = s,
        m = month(s);
      (f[`words/${m}.json`] ??= []).push(rest);
      (f[`prog/${m}.json`] ??= {})[s.id] = tidy({ studied, quiz, prog: prog || {} });
    }
    return f;
  };
  const join = (f) => {
    const st = f['state.json'];
    if (st?.v > 1) throw fail('sync_new');
    if (!obj(st) || !obj(st.cfg) || !obj(st.days)) throw fail('sync_bad');
    const sets = [],
      prog = Object.assign({}, ...Object.keys(f).filter((p) => p.startsWith('prog/')).map((p) => f[p]));
    for (const p of Object.keys(f).filter((p) => p.startsWith('words/')).sort()) {
      if (!Array.isArray(f[p])) throw fail('sync_bad');
      for (const s of f[p]) if (obj(s) && typeof s.id === 'string' && Array.isArray(s.words)) sets.push({ prog: {}, ...s, ...prog[s.id] });
    }
    return {
      data: { v: 1, sets, cfg: st.cfg, days: st.days, covered: Array.isArray(f['covered.json']) ? f['covered.json'] : [] },
      seen: obj(st.seen) ? st.seen : {},
    };
  };

  /* ── GitHub ── */
  const enc = new TextEncoder();
  const b64 = (t) => btoa(String.fromCharCode(...enc.encode(t)));
  const unb64 = (t) => new TextDecoder().decode(Uint8Array.from(atob(t), (c) => c.charCodeAt(0)));
  const gitSha = async (text) => {
    const b = enc.encode(text),
      h = enc.encode(`blob ${b.length}\0`),
      a = new Uint8Array(h.length + b.length);
    a.set(h);
    a.set(b, h.length);
    return [...new Uint8Array(await crypto.subtle.digest('SHA-1', a))].map((x) => x.toString(16).padStart(2, '0')).join('');
  };
  /* miss: 오류로 치지 않고 null로 돌려줄 응답 번호 */
  const client = (fetch, api, token) => async (path, { method = 'GET', body, raw, miss = [] } = {}) => {
    let r, t;
    try {
      r = await fetch(api + path, {
        method,
        cache: 'no-store',
        signal: AbortSignal.timeout(30000),
        headers: {
          accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          authorization: 'Bearer ' + token,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      t = await r.text();
    } catch (e) {
      throw fail('network', e?.message);
    }
    if (r.ok) {
      try {
        return JSON.parse(t);
      } catch {
        throw fail('sync_bad');
      }
    }
    if (miss.includes(r.status)) return null;
    let msg = '';
    try {
      msg = JSON.parse(t).message || '';
    } catch {}
    if (r.status === 401) throw fail('sync_token', msg);
    if (r.status === 429 || (r.status === 403 && /rate limit|abuse/i.test(msg))) throw fail('sync_limit', msg);
    if (r.status === 403) throw fail('sync_write', msg);
    if (r.status === 404) throw fail('sync_repo', msg);
    throw fail('sync_server', msg || 'HTTP ' + r.status);
  };
  /* 맥이 만들어 아이폰에 붙여넣는 연결 코드 */
  const MARK = 'REDSHEET1-';
  const toCode = (repo, token) => MARK + b64(JSON.stringify([repo, token])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromCode = (t) => {
    try {
      const [repo, token] = JSON.parse(unb64(t.slice(MARK.length).replace(/-/g, '+').replace(/_/g, '/')));
      return { repo: String(repo), token: String(token) };
    } catch {
      throw fail('sync_code');
    }
  };

  /* 기기마다 하나씩 만든다. fetch, read()와 write(v) 연동 상태 저장, seal과 unseal 토큰 암호화, id() 기기 이름
     연동 상태 = {id, repo, branch, secret, n 올린 횟수, at 맞춘 때,
       marks 맞춘 내용들 {rev, data, seen, shas, tree}, sent 올리려던 내용들 {n, rev, data}} */
  const make = ({ fetch, read, write, seal, unseal, id, api = 'https://api.github.com' }) => {
    let era = 0; // 연결하거나 끊을 때마다 는다. 맞추는 중에 끊으면 남은 일을 그만둔다
    const info = async () => {
      const s = await read();
      return s?.repo ? { on: true, id: s.id, repo: s.repo, at: s.at || 0 } : { on: false };
    };
    const on = async (o) => {
      let token = String(o?.code || '').replace(/\s+/g, ''),
        name = String(o?.repo || '').trim() || 'vocabulary-data';
      if (token.startsWith(MARK)) ({ repo: name, token } = fromCode(token));
      if (!token) throw fail('sync_empty');
      if (!/^(github_pat_|ghp_|gho_)\w+$/.test(token)) throw fail('sync_code');
      name = name.replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/*$/, '');
      const gh = client(fetch, api, token);
      if (!name.includes('/')) name = (await gh('/user')).login + '/' + name;
      if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw fail('sync_repo');
      const r = await gh('/repos/' + name);
      if (r.private !== true) throw fail('sync_public');
      const secret = await seal(token),
        old = await read(),
        keep = old?.repo === r.full_name ? old : { id: id(), n: 0, marks: [], sent: [] };
      era++;
      await write({ ...keep, repo: r.full_name, branch: r.default_branch || 'main', secret });
      return info();
    };
    const off = async () => {
      era++;
      await write(null);
      return { on: false };
    };
    const code = async () => {
      const s = await read();
      if (!s?.repo) throw fail('sync_off');
      return toCode(s.repo, await unseal(s.secret));
    };

    const pull = async (gh, st) => {
      const ref = await gh(`/git/ref/heads/${encodeURIComponent(st.branch)}`, { miss: [404, 409] });
      if (!ref) return { rev: '', data: null, seen: {}, shas: {}, tree: '' };
      const rev = ref.object.sha,
        old = st.marks.at(-1),
        hit = st.marks.find((m) => m.rev === rev);
      if (hit) return hit;
      const tree = (await gh('/git/commits/' + rev)).tree.sha,
        l = await gh(`/git/trees/${tree}?recursive=1`);
      if (l.truncated) throw fail('sync_bad');
      const shas = Object.fromEntries(l.tree.filter((x) => x.type === 'blob' && OURS.test(x.path)).map((x) => [x.path, x.sha]));
      if (!shas['state.json']) return { rev, data: null, seen: {}, shas, tree };
      const had = old ? split(old.data, old.seen) : {},
        files = {},
        want = Object.keys(shas).filter((p) => !(had[p] && old.shas[p] === shas[p] && (files[p] = had[p])));
      const next = async () => {
        for (let p; (p = want.pop()); ) files[p] = await gh('/git/blobs/' + shas[p], { raw: true });
      };
      await Promise.all([next(), next(), next(), next()]);
      return { rev, ...join(files), shas, tree };
    };
    /* 바뀐 파일만 한 번에 올린다. 그사이 다른 기기가 올렸으면 null */
    const push = async (gh, st, from, data, seen) => {
      let { rev, tree, shas } = from;
      if (!rev) {
        // 빈 저장소에는 첫 파일을 먼저 만들어야 나머지를 올릴 수 있다
        const c = await gh('/contents/README.md', {
          method: 'PUT',
          body: {
            message: '저장소 준비',
            content: b64('# Vocabuλary 데이터\n\n맥, 아이폰, 아이패드의 단어장을 맞추는 곳이에요. 앱이 알아서 고치니 직접 바꾸지 마세요.\n'),
          },
          miss: [409, 422],
        });
        if (!c) return null;
        rev = c.commit.sha;
        tree = c.commit.tree.sha;
      }
      const list = [],
        now = {};
      for (const [path, v] of Object.entries(split(data, seen))) {
        const content = JSON.stringify(v, null, 1) + '\n';
        now[path] = await gitSha(content);
        if (now[path] !== shas[path]) list.push({ path, mode: '100644', type: 'blob', content });
      }
      for (const path in shas) if (!now[path]) list.push({ path, mode: '100644', type: 'blob', sha: null });
      const t = await gh('/git/trees', { method: 'POST', body: { base_tree: tree, tree: list } }),
        c = await gh('/git/commits', { method: 'POST', body: { message: '단어장 맞춤', tree: t.sha, parents: [rev] } }),
        ok = await gh(`/git/refs/heads/${encodeURIComponent(st.branch)}`, { method: 'PATCH', body: { sha: c.sha, force: false }, miss: [409, 422] });
      return ok && { rev: c.sha, data, seen, shas: now, tree: t.sha };
    };
    /* 이 기기의 내용 l을 저장소와 맞춘다. l은 이미 이 기기에 저장된 것이어야 한다.
       돌려주는 값: rev 맞춘 자리(단어장과 함께 저장한다), data 이 기기에 반영할 내용(바뀐 것이 없으면 null) */
    const run = async (l) => {
      const now = era,
        st = await read(),
        keep = async () => {
          if (now !== era) throw fail('sync_off');
          await write(st);
        };
      if (!st?.repo) throw fail('sync_off');
      const call = client(fetch, api, await unseal(st.secret)),
        gh = (p, o) => call('/repos/' + st.repo + p, o),
        rev = l.rev || '';
      for (let i = 0; i < 6; i++) {
        if (i) await new Promise((r) => setTimeout(r, 150 * i + Math.random() * 400));
        const r = await pull(gh, st),
          // 올리기는 됐는데 답을 못 받았거나 앱이 꺼졌으면, 그때 올린 내용이 기준이다
          base = (st.sent.find((s) => s.rev === rev && s.n === r.seen[st.id]) || st.marks.find((m) => m.rev === rev))?.data || null,
          m = r.data ? merge(base, l, r.data) : merge(null, l, { sets: [], cfg: {}, days: {}, covered: [] });
        let done = r;
        if (!r.data || !same(m, r.data)) {
          st.n++;
          st.sent = [...st.sent.filter((s) => s.rev === rev).slice(-2), { n: st.n, rev, data: l }];
          await keep();
          done = await push(gh, st, r, m, { ...r.seen, [st.id]: st.n });
          if (!done) continue;
        }
        st.marks = [...st.marks.filter((x) => x.rev === rev && x.rev !== done.rev), done];
        st.sent = st.sent.filter((s) => s.rev === rev && s.n === done.seen[st.id]);
        st.at = Date.now();
        await keep();
        return { rev: done.rev, at: st.at, data: same(m, l) ? null : m };
      }
      throw fail('sync_busy');
    };
    /* 아직 올리지 않은 것이 있는가 */
    const dirty = async (l) => {
      const s = await read(),
        m = s?.marks?.find((x) => x.rev === (l.rev || ''));
      return !!s?.repo && !(m && same(m.data, l));
    };
    return { info, on, off, code, run, dirty };
  };
  /* 저장소와 토큰을 만드는 페이지. 이름과 권한은 미리 채워진다 */
  const LINKS = {
    ghrepo: 'https://github.com/new?name=vocabulary-data&visibility=private&description=' + encodeURIComponent('Vocabuλary 데이터'),
    ghtoken: 'https://github.com/settings/personal-access-tokens/new?name=vocabulary&contents=write&expires_in=366&description=' + encodeURIComponent('Vocabuλary 기기 연동'),
  };
  return { make, merge, same, LINKS };
})();
if (typeof module === 'object') module.exports = Sync;
