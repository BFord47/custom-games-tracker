// Custom Games Tracker
{
const CFG = window.CGT_CONFIG || {};
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) { CFG.url = location.origin; CFG.key = ''; }
const $app = document.getElementById('app');
const LS = 'cgt_login';

const S = {
  me: null, data: null, mine: null, admin: null,
  view: 'home', tab: 'nights', atab: 'night', pid: null,
  cal: null, lb: 'all', showPins: false, draft: {}, loginStep: 'login', loginTag: '', busy: false
};
try { S.me = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) {}

// ---------- helpers ----------
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TAG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FF7A1A" stroke-width="2" aria-hidden="true"><path d="M8 3h8l3 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7l3-4z"/><circle cx="12" cy="8" r="1.2"/><path d="M9 13h6M9 16h4"/></svg>';
const LOGO = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#FF7A1A" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/></svg>';
const MON = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const pad = n => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const niceDate = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); const dt = new Date(y, m - 1, d); return `${DOW[dt.getDay()]}, ${MON[m - 1].slice(0, 3)} ${d}`; };
const ago = s => { const d = new Date(s); return `${MON[d.getMonth()].slice(0, 3)} ${d.getDate()}`; };
const P = id => (S.data?.players || []).find(p => p.id === id) || (S.admin?.players || []).find(p => p.id === id);
const name = id => P(id)?.gamertag || 'Removed player';
const isAdmin = () => S.me && ['owner', 'admin'].includes(S.me.role);
const auth = () => ({ p_tag: S.me.tag, p_pin: S.me.pin });
const num = v => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };
const setting = k => S.data?.settings?.[k];

let toastT;
function toast(msg, bad) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toastT); toastT = setTimeout(() => t.className = '', 3200);
}

async function rpc(fn, args = {}) {
  if (!CFG.url) throw new Error('The site isn\'t connected to its database yet.');
  const r = await fetch(CFG.url.replace(/\/$/, '') + '/rest/v1/rpc/' + fn, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json', apikey: CFG.key || '' }, /^sb_/.test(CFG.key || '') ? {} : { Authorization: 'Bearer ' + (CFG.key || '') }),
    body: JSON.stringify(args)
  });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(j?.message || 'Something went wrong. Try again.');
  if (j && j.error) {
    if ([-1, -2, -5].includes(j.code) && S.me && fn !== 'login') { logout(); }
    throw new Error(j.error);
  }
  return j;
}

async function load(all) {
  const jobs = [rpc('get_state').then(d => S.data = d), rpc('get_kills').then(d => S.kills = d).catch(() => S.kills = [])];
  if (S.me) jobs.push(rpc('my_state', auth()).then(d => { S.mine = d; S.me.role = d.role; save(); }));
  if (S.me && isAdmin() && (all || S.view === 'admin')) jobs.push(rpc('admin_state', auth()).then(d => S.admin = d));
  await Promise.all(jobs);
}
function save() { try { localStorage.setItem(LS, JSON.stringify(S.me)); } catch (e) {} }
function logout() { S.me = null; S.mine = null; S.admin = null; S.loginStep = 'login'; try { localStorage.removeItem(LS); } catch (e) {} render(); }

async function act(fn, args, ok) {
  if (S.busy) return;
  S.busy = true;
  try {
    const r = await rpc(fn, { ...auth(), ...args });
    await load();
    if (ok) toast(typeof ok === 'function' ? ok(r) : ok);
    render();
    return r;
  } catch (e) { toast(e.message, true); }
  finally { S.busy = false; }
}

// ---------- routing ----------
function readHash() {
  const h = location.hash.replace(/^#/, '').split('/');
  if (h[0] === 'players') S.view = 'players';
  else if (h[0] === 'player') { S.view = 'player'; S.pid = num(h[1]); }
  else if (h[0] === 'admin') { S.view = 'admin'; if (h[1]) S.atab = h[1]; }
  else { S.view = 'home'; if (h[1]) S.tab = h[1]; }
}
function go(h) { if (location.hash === '#' + h) { readHash(); render(); } else location.hash = h; }
addEventListener('hashchange', async () => { readHash(); if (S.view === 'admin' && !S.admin && isAdmin()) { try { await load(true); } catch (e) {} } render(); scrollTo(0, 0); });

// ---------- stats ----------
function stats(nights) {
  const st = {};
  for (const p of S.data.players) st[p.id] = { id: p.id, m: 0, w: 0, l: 0, d: 0, nights: 0, bounties: 0, k: 0, dd: 0, wk: {} };
  for (const n of nights) {
    const seen = new Set();
    for (const m of n.matches) {
      for (const [team, ids] of [['A', m.a], ['B', m.b]]) for (const id of ids) {
        const s = st[id]; if (!s) continue;
        s.m++; seen.add(id);
        if (m.winner === 'draw') s.d++; else if (m.winner === team) s.w++; else if (m.winner) s.l++;
      }
    }
    for (const id of seen) if (st[id]) st[id].nights++;
  }
  const ids = new Set(nights.map(n => n.id));
  for (const k of S.kills || []) if (ids.has(k.n)) { if (st[k.k]) { st[k.k].k++; st[k.k].wk[k.w || 0] = (st[k.k].wk[k.w || 0] || 0) + 1; } if (st[k.v]) st[k.v].dd++; }
  for (const b of S.data.bounties) if (b.status === 'claimed' && st[b.claimed_by]) st[b.claimed_by].bounties++;
  return st;
}
const pct = s => s.m ? Math.round(100 * s.w / (s.w + s.l + s.d || 1)) + '%' : '—';
const kd = s => s.dd ? (s.k / s.dd).toFixed(2) : (s.k ? s.k.toFixed(2) : '—');

// ---------- views ----------
function header() {
  const me = S.data.players.find(p => p.id === S.mine?.id);
  const a = v => S.view === v ? 'on' : '';
  return `<header><div class="hwrap">
    <a class="logo" href="#home">${LOGO}<span>CUSTOM GAMES TRACKER</span></a>
    <nav class="top"><a href="#home" class="${a('home')}">Home</a><a href="#players" class="${a('players') || a('player')}">Players</a>${isAdmin() ? `<a href="#admin" class="admlink ${a("admin")}">Admin</a>` : ''}</nav>
    <div class="me"><a class="pill" href="#player/${S.mine?.id}" style="color:var(--ink)">${esc(me?.gamertag || S.me.tag)}</a>
      <span class="pill tags">${TAG}${me?.tags ?? 0} Dog Tags</span>
      <button class="linkbtn" data-act="logout">Log out</button></div>
  </div></header>`;
}

function homeView() {
  const tabs = [['nights', 'Game nights'], ['board', 'Leaderboard'], ['awards', 'Leaderboard Stats'], ['bounties', 'Bounties'], ['shop', 'Shop'], ['history', 'Match nights']];
  const body = { nights: calendarTab, board: boardTab, awards: awardsTab, bounties: bountyTab, shop: shopTab, history: historyTab }[S.tab] || calendarTab;
  return `<main>
    <section><p class="eyebrow">INVITE-ONLY CALL OF DUTY CUSTOM GAMES</p><h1>Custom Games Tracker</h1>
    <p class="lead">${esc(setting('about') || '')}</p></section>
    <div class="tabs" role="tablist">${tabs.map(([id, l]) => `<button role="tab" aria-selected="${S.tab === id}" class="${S.tab === id ? 'on' : ''}" data-act="tab" data-v="${id}">${l}</button>`).join('')}</div>
    ${body()}
  </main>`;
}

function calendarTab() {
  const today = S.data.today;
  if (!S.cal) { const [y, m] = today.split('-').map(Number); S.cal = { y, m: m - 1, sel: today }; }
  const { y, m, sel } = S.cal;
  const first = new Date(y, m, 1).getDay(), total = new Date(y, m + 1, 0).getDate();
  const by = {};
  for (const a of S.data.availability) (by[a.d] ||= []).push(a.p);
  const n = S.data.players.length;
  let cells = DOW.map(d => `<div class="dow">${d.toUpperCase()}</div>`).join('');
  for (let i = 0; i < first; i++) cells += '<div></div>';
  for (let d = 1; d <= total; d++) {
    const k = ymd(y, m, d), who = by[k] || [], mine = who.includes(S.mine?.id), past = k < today;
    cells += `<button class="day${mine ? ' mine' : ''}${k === sel ? ' sel' : ''}${past ? ' past' : ''}${who.length >= Math.min(6, n) && who.length > 1 ? ' hot' : ''}" data-act="pickday" data-v="${k}" aria-label="${niceDate(k)}, ${who.length} available">
      <span class="n">${d}</span><span class="c">${past ? '' : who.length + '/' + n}</span></button>`;
  }
  const who = by[sel] || [], mineSel = who.includes(S.mine?.id), pastSel = sel < today;
  return `<section class="sec">
    <div class="sechead"><div><h2>Game nights</h2><p>This isn't a sign-up. Tap the nights you're free so we can see when there are enough of us for a lobby.</p></div>
      <div class="btns" style="align-items:center"><button class="btn ghost" data-act="mon" data-v="-1" aria-label="Previous month">‹</button>
      <span class="osw" style="min-width:160px;text-align:center;font-size:20px">${MON[m]} ${y}</span>
      <button class="btn ghost" data-act="mon" data-v="1" aria-label="Next month">›</button></div></div>
    <div class="row">
      <div class="card grow" style="padding:14px"><div class="cal">${cells}</div>
        <div class="legend"><span><i class="sw" style="background:#3A2614;border:1px solid var(--or)"></i>You're available</span><span><i class="sw" style="border:2px solid var(--ink)"></i>Selected night</span><span>Count = players available out of ${n}</span></div></div>
      <aside class="card side stack">
        <div><div class="mute small">Selected night</div><div class="osw" style="font-size:26px">${niceDate(sel)}</div></div>
        <div class="mono"><span class="or" style="font-size:28px">${who.length}</span> / ${n} available</div>
        ${pastSel ? '<span class="mute small">This night has passed.</span>' : `<button class="btn ${mineSel ? 'ghost' : 'pri'}" data-act="avail" data-v="${sel}">${mineSel ? 'I can\'t make it' : 'I\'m available'}</button>`}
        <div style="border-top:1px solid var(--line);padding-top:14px" class="stack"><span class="mute small">Who's in</span>
        ${who.length ? `<div class="chips">${who.map(id => `<span class="chip">${esc(name(id))}</span>`).join('')}</div>` : '<span class="dim">No one yet</span>'}</div>
      </aside>
    </div></section>`;
}

function boardTab() {
  const real = S.data.nights.filter(n => n.matches.length || (S.kills || []).some(k => k.n === n.id));
  const nights = S.lb === 'last' ? real.slice(0, 1) : real;
  const st = stats(nights);
  const rows = S.data.players.map(p => ({ p, s: st[p.id] }))
    .sort((a, b) => b.s.w - a.s.w || (b.s.w / (b.s.m || 1)) - (a.s.w / (a.s.m || 1)) || b.s.m - a.s.m || b.p.tags - a.p.tags);
  const btn = (v, l) => `<button class="btn ${S.lb === v ? 'pri' : 'ghost'}" data-act="lb" data-v="${v}">${l}</button>`;
  return `<section class="sec">
    <div class="sechead"><div><h2>Leaderboard</h2>${S.lb === 'last' && real[0] ? `<p>${niceDate(real[0].date)}</p>` : ''}</div><div class="btns">${btn('all', 'All time')}${btn('last', 'Last night')}</div></div>
    <div class="scroll"><table class="t" style="min-width:860px"><thead><tr><th>Rank</th><th>Player</th><th class="r">Matches</th><th class="r">Wins</th><th class="r">Win %</th><th class="r">Kills</th><th class="r">Deaths</th><th class="r">K/D</th><th class="r">Bounties</th><th class="r">Dog Tags</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr><td class="mono ${i ? 'mute' : 'or'}">${pad(i + 1)}</td><th><a href="#player/${r.p.id}" style="color:var(--ink)">${esc(r.p.gamertag)}</a></th>
      <td class="r mono">${r.s.m}</td><td class="r mono">${r.s.w}</td><td class="r mono">${pct(r.s)}</td><td class="r mono">${r.s.k}</td><td class="r mono">${r.s.dd}</td><td class="r mono">${kd(r.s)}</td><td class="r mono">${r.s.bounties}</td><td class="r mono" style="color:var(--or3)">${r.p.tags}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="note">${real.length ? '' : 'No matches recorded yet. '}Kills and deaths come from the kill-feed capture.</p>
  </section>`;
}

function awardsTab() {
  return `<section class="sec"><div class="sechead"><h2>Leaderboard Stats</h2><span class="mute small">Handed out at the end of every match night</span></div>
    <div class="empty"><b>Leaderboard Stats coming soon</b>The Leaderboard Stats list is still being written. Once it's in, winners show up here after each match night.</div></section>`;
}

function bountyTab() {
  const me = S.mine?.id;
  const open = S.data.bounties.filter(b => b.status === 'open');
  const claimed = S.data.bounties.filter(b => b.status === 'claimed').sort((a, b) => String(b.claimed_at).localeCompare(a.claimed_at)).slice(0, 8);
  const myOpen = open.find(b => b.poster === me);
  const posterCan = setting('poster_can_claim') === true;
  const ws = S.data.weapons.filter(w => w.payout > 0);
  const max = Math.max(1, ...ws.map(w => w.payout));
  const targets = S.data.players.filter(p => p.id !== me);
  const card = b => `<div class="bounty ${b.poster === me ? 'mine-b' : ''}">
    <div class="who"><span class="mute small">Bounty on</span><span class="tgt or">${esc(name(b.target))}</span>
      <span style="color:var(--soft)">Has to die to: <strong>${esc(b.weapon)}</strong></span>
      <span class="mute small">Posted by ${esc(name(b.poster))} · ${ago(b.created_at)} · Anyone can claim it except ${esc(name(b.target))}${posterCan ? '' : ' and ' + esc(name(b.poster))}</span></div>
    <span class="pay">${TAG}${b.payout}</span>
    ${b.poster === me ? `<button class="btn danger" data-act="cancelb" data-v="${b.id}">Take it down</button>` : ''}
  </div>`;
  return `<section class="sec">
    <div class="sechead"><div><h2>Bounties</h2><p>Everyone gets one bounty up at a time, and posting is free. Pick who it's on and what they have to die to. The harder the weapon, the bigger the payout. Whoever lands it gets the Dog Tags once an admin confirms it.</p></div></div>
    <div class="row">
      <div class="grow stack"><span class="label">Open bounties (${open.length})</span>
        ${open.length ? open.map(card).join('') : '<div class="empty"><b>No open bounties</b>Post the first one.</div>'}
        ${claimed.length ? `<span class="label" style="margin-top:12px">Recently claimed</span>
        <div class="scroll"><table class="t" style="min-width:520px"><thead><tr><th>Claimed by</th><th>On</th><th>With</th><th class="r">Paid</th></tr></thead><tbody>
        ${claimed.map(b => `<tr><th>${esc(name(b.claimed_by))}</th><td>${esc(name(b.target))}</td><td class="mute">${esc(b.weapon)}</td><td class="r mono" style="color:var(--or3)">${b.payout}</td></tr>`).join('')}</tbody></table></div>` : ''}
      </div>
      <div class="side stack">
        <form class="card stack" data-form="bounty">
          <h3>Post a bounty</h3>
          ${myOpen ? `<p class="note">You already have a bounty up on <strong style="color:var(--ink)">${esc(name(myOpen.target))}</strong>. Take it down or wait for someone to claim it before posting another.</p>` : ''}
          <label class="f">Who's it on<select id="b_target" ${myOpen ? 'disabled' : ''}><option value="">Pick a player</option>${targets.map(p => `<option value="${p.id}">${esc(p.gamertag)}</option>`).join('')}</select></label>
          <label class="f">What they have to die to<select id="b_weapon" ${myOpen ? 'disabled' : ''}>${ws.map(w => `<option value="${w.id}">${esc(w.name)} · ${w.payout} Dog Tags</option>`).join('')}</select></label>
          <div class="mono" id="b_preview" style="font-size:15px">Payout: <span class="or" style="font-size:22px">${ws[0]?.payout ?? 0}</span> Dog Tags</div>
          <p class="note">Free to post. The payout comes from the house, not your balance.</p>
          <button class="btn pri" ${myOpen ? 'disabled' : ''}>Post bounty</button>
        </form>
        <div class="card stack"><span class="label">Payouts</span>
          <div class="scale">${[...ws].sort((a, b) => a.payout - b.payout).map(w => `<div><span>${esc(w.name)}</span><span class="bar"><i style="width:${Math.round(100 * w.payout / max)}%"></i></span><span class="mono r" style="color:var(--or3)">${w.payout}</span></div>`).join('')}</div>
        </div>
      </div>
    </div></section>`;
}

function shopTab() {
  const me = S.data.players.find(p => p.id === S.mine?.id);
  const items = S.data.items;
  const mine = S.mine?.purchases || [];
  return `<section class="sec">
    <div class="sechead"><div><h2>Shop</h2><p>Spend your Dog Tags.</p></div><span class="pay" style="font-size:18px">${TAG}You have ${me?.tags ?? 0} Dog Tags</span></div>
    <span class="label">How to earn</span>
    <div class="grid">
      <div class="card stack" style="gap:2px;padding:16px"><span class="mono" style="font-size:20px;color:var(--or3)">+${num(setting('win_tags'))}</span><strong>Win a match</strong><span class="mute small">Every player on the winning team.</span></div>
      <div class="card stack" style="gap:2px;padding:16px"><span class="mono" style="font-size:20px;color:var(--or3)">+${num(setting('show_tags'))}</span><strong>Show up</strong><span class="mute small">For each game night you play in.</span></div>
      <div class="card stack" style="gap:2px;padding:16px"><span class="mono" style="font-size:20px;color:var(--or3)">+payout</span><strong>Land a bounty</strong><span class="mute small">Rarer weapons pay more. See the Bounties tab.</span></div>
    </div>
    <span class="label">For sale</span>
    ${items.length ? `<div class="grid">${items.map(it => `<div class="card stack" style="gap:10px;padding:18px">
      <h3>${esc(it.name)}</h3><span class="mute" style="font-size:14px">${esc(it.description)}</span><span class="small dim">${esc(it.limit_text)}</span>
      <div style="margin-top:auto;padding-top:10px;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;gap:8px">
        <span class="pay" style="font-size:17px">${TAG}${it.price}</span>
        <button class="btn light" data-act="buy" data-v="${it.id}" ${(me?.tags ?? 0) < it.price ? 'disabled title="Not enough Dog Tags"' : ''}>Buy</button></div></div>`).join('')}</div>`
      : '<div class="empty"><b>Shop opens soon</b>Items get added by the admins.</div>'}
    ${mine.length ? `<span class="label">Your purchases</span><div class="scroll"><table class="t" style="min-width:460px"><thead><tr><th>Item</th><th>When</th><th class="r">Price</th><th>Status</th></tr></thead><tbody>
      ${mine.map(p => `<tr><th>${esc(p.item)}</th><td class="mute">${ago(p.at)}</td><td class="r mono">${p.price}</td><td class="mute">${{ pending: 'Waiting on admin', done: 'Done', refunded: 'Refunded' }[p.status]}</td></tr>`).join('')}</tbody></table></div>` : ''}
  </section>`;
}

function matchLine(m) {
  const t = ids => ids.map(id => esc(name(id))).join(', ');
  const res = m.winner === 'A' ? '<span class="or">Team A won</span>' : m.winner === 'B' ? '<span class="blue">Team B won</span>' : m.winner === 'draw' ? 'Draw' : '<span class="dim">No result</span>';
  return `<tr><th>Match ${m.num}</th><td class="mute">${esc([m.mode, m.map].filter(Boolean).join(' · ') || '—')}</td><td><span class="or">A:</span> ${t(m.a)}<br><span class="blue">B:</span> ${t(m.b)}</td><td>${res}</td></tr>`;
}

function historyTab() {
  const ns = S.data.nights.filter(n => n.matches.length);
  return `<section class="sec"><h2>Match nights</h2>
    ${ns.length ? ns.map(n => `<div class="stack"><div class="sechead"><h3>${niceDate(n.date)}</h3><span class="mute small">${n.matches.length} match${n.matches.length === 1 ? '' : 'es'}${n.status === 'open' ? ' · in progress' : ''}</span></div>
      <div class="scroll"><table class="t" style="min-width:620px"><thead><tr><th>Match</th><th>Mode · Map</th><th>Teams</th><th>Result</th></tr></thead><tbody>${n.matches.map(matchLine).join('')}</tbody></table></div></div>`).join('')
    : '<div class="empty"><b>No match nights yet</b>Each night shows up here once matches are recorded.</div>'}
  </section>`;
}

function playersView() {
  const st = stats(S.data.nights);
  return `<main><section class="sec"><div class="sechead"><div><h1>Players</h1><p>${S.data.players.length} on the roster</p></div></div>
    <div class="grid">${S.data.players.map(p => { const s = st[p.id]; return `<a class="card stack" href="#player/${p.id}" style="color:var(--ink);gap:8px">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h3>${esc(p.gamertag)}</h3>${p.role !== 'player' ? `<span class="badge">${p.role === 'owner' ? 'OWNER' : 'ADMIN'}</span>` : ''}</div>
      <div class="kv small"><span><b class="mono" style="font-size:18px">${s.m}</b><br><span class="mute">matches</span></span><span><b class="mono" style="font-size:18px">${s.w}</b><br><span class="mute">wins</span></span><span><b class="mono" style="font-size:18px;color:var(--or3)">${p.tags}</b><br><span class="mute">Dog Tags</span></span></div>
      ${p.has_pin ? '' : '<span class="small dim">Hasn\'t logged in yet</span>'}</a>`; }).join('')}</div></section></main>`;
}

function playerView() {
  const p = S.data.players.find(x => x.id === S.pid);
  if (!p) return '<main><div class="empty"><b>Player not found</b><a href="#players">Back to players</a></div></main>';
  const s = stats(S.data.nights)[p.id];
  const ms = [];
  for (const n of S.data.nights) for (const m of n.matches) if (m.a.includes(p.id) || m.b.includes(p.id)) ms.push({ n, m });
  const onThem = S.data.bounties.filter(b => b.status === 'open' && b.target === p.id);
  const landed = S.data.bounties.filter(b => b.status === 'claimed' && b.claimed_by === p.id);
  const isMe = p.id === S.mine?.id;
  const stat = (v, l) => `<div class="card stat" style="padding:16px"><span class="mute small">${l}</span><b>${v}</b></div>`;
  return `<main>
    <section><p class="eyebrow"><a href="#players">PLAYERS</a></p><h1>${esc(p.gamertag)}</h1></section>
    <div class="kv" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr))">${stat(s.m, 'Matches')}${stat(s.w, 'Wins')}${stat(pct(s), 'Win %')}${stat(s.k, 'Kills')}${stat(s.dd, 'Deaths')}${stat(kd(s), 'K/D')}${stat(s.nights, 'Nights played')}${stat(s.bounties, 'Bounties landed')}${stat(`<span style="color:var(--or3)">${p.tags}</span>`, 'Dog Tags')}</div>
    ${Object.keys(s.wk).length ? `<section class="sec"><span class="label">Kills by weapon</span><div class="chips">${Object.entries(s.wk).sort((a, b) => b[1] - a[1]).map(([w, n]) => `<span class="chip">${esc((S.data.weapons.find(x => x.id === +w) || {}).name || 'Unknown weapon')} · ${n}</span>`).join('')}</div></section>` : ''}
    ${onThem.length ? `<section class="sec"><span class="label">Bounties on ${esc(p.gamertag)}</span>${onThem.map(b => `<div class="bounty"><div class="who"><span>Die to <strong>${esc(b.weapon)}</strong></span><span class="mute small">Posted by ${esc(name(b.poster))}</span></div><span class="pay">${TAG}${b.payout}</span></div>`).join('')}</section>` : ''}
    <section class="sec"><span class="label">Match history</span>
      ${ms.length ? `<div class="scroll"><table class="t" style="min-width:520px"><thead><tr><th>Night</th><th>Match</th><th>Mode · Map</th><th>Result</th></tr></thead><tbody>
      ${ms.map(({ n, m }) => { const team = m.a.includes(p.id) ? 'A' : 'B'; const r = !m.winner ? '—' : m.winner === 'draw' ? 'Draw' : m.winner === team ? '<span class="or">Win</span>' : '<span class="mute">Loss</span>'; return `<tr><td>${niceDate(n.date)}</td><td>Match ${m.num}</td><td class="mute">${esc([m.mode, m.map].filter(Boolean).join(' · ') || '—')}</td><td>${r}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="note">No matches yet.</p>'}
    </section>
    ${landed.length ? `<section class="sec"><span class="label">Bounties landed</span><div class="chips">${landed.map(b => `<span class="chip">${esc(name(b.target))} · ${esc(b.weapon)} · +${b.payout}</span>`).join('')}</div></section>` : ''}
    ${isMe && S.mine?.ledger?.length ? `<section class="sec"><span class="label">Your Dog Tag history</span><div class="scroll"><table class="t" style="min-width:420px"><thead><tr><th>When</th><th>What</th><th class="r">Dog Tags</th></tr></thead><tbody>
      ${S.mine.ledger.map(l => `<tr><td class="mute">${ago(l.at)}</td><td>${esc(l.reason)}</td><td class="r mono" style="color:${l.amount < 0 ? 'var(--red)' : 'var(--or3)'}">${l.amount > 0 ? '+' : ''}${l.amount}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
  </main>`;
}

// ---------- admin ----------
function adminView() {
  if (!isAdmin()) return '<main><div class="empty"><b>Admins only</b><a href="#home">Back home</a></div></main>';
  if (!S.admin) return '<main><div class="boot">Loading admin…</div></main>';
  const tabs = [['night', 'Match night'], ['bounties', 'Bounty claims & payouts'], ['players', 'Players & access'], ['shop', 'Shop & purchases'], ['settings', 'Dog Tags & settings'], ['obs', 'Kill-feed capture'], ['icons', 'Kill feed icons']];
  const pend = S.admin.purchases.filter(p => p.status === 'pending').length;
  const openB = S.data.bounties.filter(b => b.status === 'open').length;
  const body = { night: aNight, bounties: aBounties, players: aPlayers, shop: aShop, settings: aSettings, obs: aObs, icons: () => window.CGT_CAPTURE ? window.CGT_CAPTURE.iconsView() : '' }[S.atab] || aNight;
  return `<div class="adm"><aside>
    <div style="display:flex;align-items:center;gap:8px;padding:0 10px 14px"><span class="osw" style="font-size:17px">Admin</span><span class="badge">${S.me.role === 'owner' ? 'OWNER' : 'CO-ADMIN'}</span></div>
    ${tabs.map(([id, l]) => `<button class="${S.atab === id ? 'on' : ''}" data-act="atab" data-v="${id}">${l}${id === 'shop' && pend ? ` <span class="or">(${pend})</span>` : ''}${id === 'bounties' && openB ? ` <span class="or">(${openB})</span>` : ''}</button>`).join('')}
  </aside><div class="body">${body()}</div></div>`;
}

function aNight() {
  const open = S.admin.nights.find(n => n.status === 'open');
  const players = S.data.players;
  const past = S.admin.nights.filter(n => n.status === 'closed').slice(0, 6);
  if (!open) {
    return `<div><p class="eyebrow">MATCH NIGHT</p><h1>Start a night</h1></div>
    <form class="card stack" data-form="startnight" style="max-width:520px">
      <label class="f">Date<input type="date" id="n_date" value="${S.data.today}"></label>
      <label style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="n_test"> <span><strong>Test mode</strong><br><span class="mute small">For setup sessions. Nothing counts: no stats, no Dog Tags, and it's wiped when you end it.</span></span></label>
      <button class="btn pri">Start match night</button></form>
    ${past.length ? `<section class="sec"><h3>Recent nights</h3><div class="scroll"><table class="t" style="min-width:420px"><thead><tr><th>Night</th><th class="r">Matches</th></tr></thead><tbody>${past.map(n => `<tr><td>${niceDate(n.date)}</td><td class="r mono">${n.matches.filter(m => !m.discarded).length}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
  }
  const live = open.matches.filter(m => !m.discarded);
  const played = new Set(live.flatMap(m => [...m.a, ...m.b]));
  const modes = [...new Set(S.admin.nights.flatMap(n => n.matches.map(m => m.mode)).filter(Boolean))];
  const maps = [...new Set(S.admin.nights.flatMap(n => n.matches.map(m => m.map)).filter(Boolean))];
  return `<div class="sechead"><div><p class="eyebrow">MATCH NIGHT · ${esc(niceDate(open.date).toUpperCase())}</p><h1>${open.test ? 'Test session' : 'Tonight\'s session'}</h1></div>
    <button class="btn danger" data-act="endnight" data-v="${open.id}">${open.test ? 'End test & wipe it' : 'End night'}</button></div>
    ${open.test ? '<div class="testbar"><b>TEST MODE: NOTHING COUNTS</b>Matches here never reach the leaderboard, profiles or anyone\'s Dog Tags. Ending the session deletes it.<div style="margin-top:10px"><button class="btn light" data-act="exittest" data-v="' + open.id + '">Exit test mode</button></div></div>' : ''}
    <div class="kv"><div class="card stat"><span class="mute small">Matches tonight</span><b>${live.length}</b></div><div class="card stat"><span class="mute small">Players so far</span><b>${played.size}</b></div>
      <div class="card stat"><span class="mute small">Show-up Dog Tags</span><b>+${open.test ? 0 : num(S.admin.settings.show_tags)}</b><span class="small mute">each, paid when you end the night</span></div></div>
    <form class="card stack" data-form="match">
      <h3>Record match ${live.length + 1 + open.matches.filter(m => m.discarded).length}</h3>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">
        <label class="f">Mode<input id="m_mode" list="modes" placeholder="e.g. Search & Destroy"></label>
        <label class="f">Map<input id="m_map" list="maps" placeholder="e.g. Rust"></label>
        <label class="f">Winner<select id="m_win"><option value="">Pick one</option><option value="A">Team A</option><option value="B">Team B</option><option value="draw">Draw</option></select></label>
      </div>
      <datalist id="modes">${modes.map(x => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="maps">${maps.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <span class="mute small">Teams (stay set between matches). Out = sitting this one out.</span>
      <div class="teams">${players.map(p => { const t = S.draft[p.id] || 'O'; return `<div class="tp"><span>${esc(p.gamertag)}</span><span class="seg">${['A', 'B', 'O'].map(x => `<button type="button" class="${t === x ? x.toLowerCase() : ''}" data-act="team" data-v="${p.id}:${x}" aria-pressed="${t === x}">${x === 'O' ? 'Out' : x}</button>`).join('')}</span></div>`; }).join('')}</div>
      <div class="btns"><button class="btn pri">Save match</button><span class="mute small" style="align-self:center">${open.test ? 'Test: no Dog Tags paid.' : `Each winner gets +${num(S.admin.settings.win_tags)} Dog Tags.`}</span></div>
    </form>
    <section class="sec"><h3>Tonight's matches</h3><p class="note">Forgot to turn on test mode, or entered something wrong? Discard a match to wipe it and its Dog Tags.</p>
      ${open.matches.length ? `<div class="scroll"><table class="t" style="min-width:640px"><thead><tr><th>Match</th><th>Mode · Map</th><th>Teams</th><th>Result</th><th class="r"></th></tr></thead><tbody>
      ${open.matches.map(m => m.discarded ? `<tr><th class="dim">Match ${m.num}</th><td class="dim" colspan="3">Discarded</td><td></td></tr>` : matchLine(m).replace('</tr>', `<td class="r"><button class="btn danger" style="min-height:36px" data-act="discard" data-v="${m.id}">Discard</button></td></tr>`)).join('')}</tbody></table></div>` : '<p class="note">No matches yet.</p>'}
    </section>`;
}

function aBounties() {
  const open = S.data.bounties.filter(b => b.status === 'open');
  const posterCan = setting('poster_can_claim') === true;
  return `<div><p class="eyebrow">BOUNTIES</p><h1>Claims & payouts</h1></div>
    ${window.CGT_CAPTURE ? window.CGT_CAPTURE.bountyHints() : ''}
    <section class="sec"><div class="sechead"><div><h3>Open bounties</h3><p>Pick who landed it, then pay it out. Until OBS reads the kill feed, you confirm these by hand.</p></div></div>
    ${open.length ? open.map(b => `<div class="bounty"><div class="who"><span class="tgt" style="font-size:19px">${esc(name(b.target))} <span class="mute" style="font-size:15px">· ${esc(b.weapon)}</span></span><span class="mute small">Posted by ${esc(name(b.poster))} · ${ago(b.created_at)}</span></div>
      <span class="pay" style="font-size:17px">${TAG}${b.payout}</span>
      <select id="k_${b.id}" style="width:auto;min-width:170px"><option value="">Who landed it?</option>${S.data.players.filter(p => p.id !== b.target && (posterCan || p.id !== b.poster)).map(p => `<option value="${p.id}">${esc(p.gamertag)}</option>`).join('')}</select>
      <div class="btns"><button class="btn light" data-act="claim" data-v="${b.id}">Pay out</button><button class="btn danger" data-act="cancelb" data-v="${b.id}">Remove</button></div></div>`).join('') : '<div class="empty"><b>No open bounties</b></div>'}
    </section>
    <section class="sec"><div class="sechead"><div><h3>Weapon payouts</h3><p>What each bounty pays. The more unique the weapon, the bigger the number should be. Changes apply to new bounties; ones already posted keep their payout. Leave a price blank (or 0) to keep that item off the bounty list. These starting amounts are placeholders.</p></div><button class="btn pri" data-act="addweapon">Add weapon</button></div>
    <div class="scroll"><table class="t" style="min-width:640px"><thead><tr><th>Weapon / equipment</th><th>Type</th><th class="r">Payout</th><th class="r"></th></tr></thead><tbody>
    ${S.admin.weapons.filter(w => w.active).map(w => `<tr><td><input id="w_n_${w.id}" value="${esc(w.name)}"></td>
      <td><select id="w_c_${w.id}">${[['any', 'Anything'], ['gun', 'Any gun'], ['equipment', 'Equipment'], ['launcher', 'Launcher'], ['melee', 'Melee']].map(([v, l]) => `<option value="${v}" ${w.category === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td class="r"><input id="w_p_${w.id}" inputmode="numeric" value="${w.payout ?? ''}" placeholder="None" style="width:90px;text-align:right"></td>
      <td class="r"><div class="btns" style="justify-content:flex-end"><button class="btn sub" data-act="saveweapon" data-v="${w.id}">Save</button><button class="btn danger" style="min-height:38px" data-act="delweapon" data-v="${w.id}">Remove</button></div></td></tr>`).join('')}
    </tbody></table></div></section>`;
}

function aPlayers() {
  const owner = S.me.role === 'owner';
  const ps = S.admin.players.filter(p => p.active);
  const gone = S.admin.players.filter(p => !p.active);
  return `<div class="sechead"><div><p class="eyebrow">PLAYERS & ACCESS</p><h1>Roster</h1></div>
    <button class="btn ghost" data-act="pins">${S.showPins ? 'Hide PINs' : 'Show PINs'}</button></div>
    <form class="card" data-form="addplayer" style="display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end">
      <label class="f" style="flex:1 1 240px">Add a player (exact gamertag)<input id="ap_tag" autocomplete="off"></label><button class="btn pri">Add player</button>
      <p class="note" style="flex-basis:100%">They log in with this gamertag and make their own 4-digit PIN the first time.</p></form>
    <div class="scroll"><table class="t" style="min-width:760px"><thead><tr><th>Gamertag</th><th>PIN</th><th>Role</th><th class="r">Dog Tags</th><th class="r">Actions</th></tr></thead><tbody>
    ${ps.map(p => `<tr><th>${esc(p.gamertag)}${p.locked ? ' <span class="small" style="color:var(--red)">locked</span>' : ''}</th>
      <td class="mono">${p.pin ? (S.showPins ? esc(p.pin) : '••••') : '<span class="dim">Not set yet</span>'}</td>
      <td>${p.role === 'owner' ? 'Owner' : p.role === 'admin' ? 'Co-admin' : 'Player'}</td>
      <td class="r mono" style="color:var(--or3)">${p.tags}</td>
      <td class="r"><div class="btns" style="justify-content:flex-end">
        <button class="btn sub" data-act="rename" data-v="${p.id}">Rename</button>
        ${p.pin ? `<button class="btn sub" data-act="resetpin" data-v="${p.id}">Reset PIN</button>` : ''}
        ${p.locked ? `<button class="btn sub" data-act="unlock" data-v="${p.id}">Unlock</button>` : ''}
        ${owner && p.role === 'player' ? `<button class="btn sub" data-act="role" data-v="${p.id}:admin">Make co-admin</button>` : ''}
        ${owner && p.role === 'admin' ? `<button class="btn sub" data-act="role" data-v="${p.id}:player">Remove admin</button>` : ''}
        ${p.role !== 'owner' ? `<button class="btn danger" style="min-height:38px" data-act="removep" data-v="${p.id}">Remove</button>` : ''}
      </div></td></tr>`).join('')}</tbody></table></div>
    <form class="card stack" data-form="adjust" style="max-width:640px"><h3>Adjust Dog Tags</h3>
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(170px,1fr))">
        <label class="f">Player<select id="aj_p">${ps.map(p => `<option value="${p.id}">${esc(p.gamertag)}</option>`).join('')}</select></label>
        <label class="f">Amount (use - to take away)<input id="aj_n" inputmode="numeric" placeholder="10"></label>
        <label class="f">Reason<input id="aj_r" placeholder="Admin adjustment"></label></div>
      <div><button class="btn pri">Apply</button></div></form>
    ${gone.length ? `<section class="sec"><h3>Removed players</h3><div class="chips">${gone.map(p => `<button class="chip btn sub" data-act="restorep" data-v="${p.id}">Restore ${esc(p.gamertag)}</button>`).join('')}</div></section>` : ''}`;
}

function aShop() {
  const items = S.admin.items.filter(i => i.active);
  const pu = S.admin.purchases;
  return `<div><p class="eyebrow">SHOP</p><h1>Shop & purchases</h1></div>
    <section class="sec"><div class="sechead"><div><h3>Purchases</h3><p>When someone buys something, mark it done once they've used it. Refund puts the Dog Tags back.</p></div></div>
    ${pu.length ? `<div class="scroll"><table class="t" style="min-width:620px"><thead><tr><th>Player</th><th>Item</th><th>When</th><th class="r">Price</th><th class="r">Status</th></tr></thead><tbody>
    ${pu.map(p => `<tr><th>${esc(name(p.player))}</th><td>${esc(p.item)}</td><td class="mute">${ago(p.at)}</td><td class="r mono">${p.price}</td>
      <td class="r">${p.status === 'pending' ? `<div class="btns" style="justify-content:flex-end"><button class="btn sub" data-act="purch" data-v="${p.id}:done">Done</button><button class="btn danger" style="min-height:38px" data-act="purch" data-v="${p.id}:refunded">Refund</button></div>` : `<span class="mute">${p.status === 'done' ? 'Done' : 'Refunded'}</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note">No purchases yet.</p>'}</section>
    <section class="sec"><div class="sechead"><h3>Items for sale</h3><button class="btn pri" data-act="additem">Add item</button></div>
    ${items.length ? `<div class="scroll"><table class="t" style="min-width:760px"><thead><tr><th>Item</th><th>What it does</th><th class="r">Price</th><th>Limit</th><th class="r"></th></tr></thead><tbody>
    ${items.map(i => `<tr><td><input id="i_n_${i.id}" value="${esc(i.name)}"></td><td><input id="i_d_${i.id}" value="${esc(i.description)}"></td><td><input id="i_p_${i.id}" inputmode="numeric" value="${i.price}" style="width:80px;text-align:right"></td><td><input id="i_l_${i.id}" value="${esc(i.limit_text)}" style="width:150px"></td>
      <td class="r"><div class="btns" style="justify-content:flex-end"><button class="btn sub" data-act="saveitem" data-v="${i.id}">Save</button><button class="btn danger" style="min-height:38px" data-act="delitem" data-v="${i.id}">Remove</button></div></td></tr>`).join('')}</tbody></table></div>` : '<p class="note">No items yet. Add your shop list here.</p>'}
    </section>`;
}

function aSettings() {
  const st = S.admin.settings;
  return `<div><p class="eyebrow">SETTINGS</p><h1>Dog Tags & settings</h1></div>
    <form class="card stack" data-form="settings">
      <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(200px,1fr))">
        <label class="f">Per match win (each winner)<input id="s_win" inputmode="numeric" value="${num(st.win_tags)}"></label>
        <label class="f">Per game night played<input id="s_show" inputmode="numeric" value="${num(st.show_tags)}"></label>
        <label class="f">Starting balance for new players<input id="s_start" inputmode="numeric" value="${num(st.start_tags)}"></label>
      </div>
      <label style="display:flex;gap:10px;align-items:center"><input type="checkbox" id="s_pcc" ${st.poster_can_claim === true ? 'checked' : ''}> <span>Players can claim their own bounties<br><span class="mute small">Off by default, so nobody posts a bounty and collects it themselves.</span></span></label>
      <label class="f">Home page description<textarea id="s_about">${esc(st.about || '')}</textarea></label>
      <div><button class="btn pri">Save settings</button></div></form>
    ${S.me.role === 'owner' ? `<section class="card" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px">
      <span class="mute small">Danger zone: wipe all matches, Dog Tags, bounties and purchases for a new season. Players and PINs stay. Owner only.</span>
      <button class="btn danger" data-act="reset">Reset season</button></section>` : ''}`;
}

function aObs() {
  return window.CGT_CAPTURE ? window.CGT_CAPTURE.view() : '<div class="empty"><b>Capture didn\'t load</b>Refresh the page.</div>';
}

// ---------- login ----------
function loginView() {
  const st = S.loginStep;
  const title = { login: 'Log in', set_pin: 'Create your PIN', setup: 'Set up the site' }[st];
  const help = {
    login: 'Enter your gamertag and your 4-digit PIN. First time? Just enter your gamertag and you\'ll make a PIN.',
    set_pin: `Welcome, ${esc(S.loginTag)}. Pick a 4-digit PIN. You'll use it every time you log in.`,
    setup: 'No one is on the roster yet. You\'ll be the owner. Enter your gamertag and pick a 4-digit PIN.'
  }[st];
  return `<div class="login"><form class="card" data-form="login">
    <a class="logo" href="#home">${LOGO}<span>CUSTOM GAMES TRACKER</span></a>
    <div><h2>${title}</h2><p class="mute small" style="margin:6px 0 0">${help}</p></div>
    ${!CFG.url ? '<p class="err">This site isn\'t connected to its database yet.</p>' : ''}
    ${st !== 'set_pin' ? `<label class="f">Gamertag<input id="l_tag" autocomplete="username" value="${esc(S.loginTag)}" required></label><p class="note" style="color:var(--or3);margin-top:-8px">Your gamertag needs to be 100% accurate for this to work.</p>` : ''}
    <label class="f">${st === 'login' ? 'PIN' : 'New PIN'}<input id="l_pin" class="pinin" type="password" inputmode="numeric" maxlength="4" pattern="\\d{4}" autocomplete="${st === 'login' ? 'current-password' : 'new-password'}" ${st === 'login' ? '' : 'required'}></label>
    ${st !== 'login' ? '<label class="f">Type it again<input id="l_pin2" class="pinin" type="password" inputmode="numeric" maxlength="4" autocomplete="new-password" required></label>' : ''}
    <div class="err" id="l_err"></div>
    <button class="btn pri">${st === 'login' ? 'Log in' : st === 'setup' ? 'Create owner account' : 'Save PIN & log in'}</button>
    ${st === 'set_pin' ? '<button type="button" class="linkbtn" data-act="backlogin">Not you? Go back</button>' : ''}
    <p class="note">Forgot your PIN? Ask an admin to reset it.</p>
  </form></div>`;
}

async function doLogin() {
  const err = document.getElementById('l_err');
  const tag = (document.getElementById('l_tag')?.value ?? S.loginTag).trim();
  const pin = document.getElementById('l_pin').value.trim();
  const pin2 = document.getElementById('l_pin2')?.value.trim();
  err.textContent = '';
  try {
    if (S.loginStep !== 'login') {
      if (!/^\d{4}$/.test(pin)) throw new Error('PIN must be 4 digits.');
      if (pin !== pin2) throw new Error('The two PINs don\'t match.');
    }
    let r;
    if (S.loginStep === 'setup') r = await rpc('setup_owner', { p_tag: tag, p_pin: pin });
    else if (S.loginStep === 'set_pin') r = await rpc('set_pin', { p_tag: S.loginTag, p_pin: pin });
    else {
      if (!tag) throw new Error('Enter your gamertag.');
      r = await rpc('login', { p_tag: tag, p_pin: pin });
      if (r.status === 'setup' || r.status === 'set_pin') { S.loginStep = r.status; S.loginTag = r.gamertag || tag; render(); document.getElementById('l_pin')?.focus(); return; }
      if (!/^\d{4}$/.test(pin)) throw new Error('Enter your 4-digit PIN.');
    }
    S.me = { tag: r.gamertag, pin, role: r.role };
    save();
    await load(true);
    S.loginStep = 'login';
    readHash(); render();
    toast('Welcome, ' + r.gamertag);
  } catch (e) { err.textContent = e.message; }
}

// ---------- render ----------
function render() {
  if (!S.me) { $app.innerHTML = loginView(); return; }
  if (!S.data) { $app.innerHTML = '<div class="boot">Loading…</div>'; return; }
  const v = { home: homeView, players: playersView, player: playerView, admin: adminView }[S.view] || homeView;
  $app.innerHTML = header() + v() + (S.view === 'admin' ? '' : '<footer>Custom Games Tracker · Private stats for invited players only</footer>');
  const wsel = document.getElementById('b_weapon');
  if (wsel) wsel.addEventListener('change', () => { const w = S.data.weapons.find(x => x.id === num(wsel.value)); document.querySelector('#b_preview .or').textContent = w?.payout ?? 0; });
  if (S.view === 'admin' && S.atab === 'obs' && window.CGT_CAPTURE) window.CGT_CAPTURE.after();
}

// ---------- events ----------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act, v = el.dataset.v || '';
  const [v1, v2] = v.split(':');
  switch (a) {
    case 'logout': logout(); break;
    case 'backlogin': S.loginStep = 'login'; render(); break;
    case 'tab': go('home/' + v); break;
    case 'atab': go('admin/' + v); break;
    case 'lb': S.lb = v; render(); break;
    case 'mon': { let { y, m } = S.cal; m += num(v); if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } S.cal = { y, m, sel: S.cal.sel }; render(); break; }
    case 'pickday': S.cal.sel = v; render(); break;
    case 'avail': await act('toggle_availability', { p_day: v }); break;
    case 'cancelb': if (confirm('Take this bounty down?')) await act('cancel_bounty', { p_bounty: num(v) }, 'Bounty taken down'); break;
    case 'buy': { const it = S.data.items.find(i => i.id === num(v)); if (it && confirm(`Buy ${it.name} for ${it.price} Dog Tags?`)) await act('buy_item', { p_item: it.id }, `Bought ${it.name}. An admin will sort it out.`); break; }
    case 'team': S.draft[v1] = v2; render(); break;
    case 'exittest': {
      if (!confirm('Exit test mode? Everything from this test session is wiped and a real match night starts now. Icons the site learned are kept.')) break;
      try { await rpc('admin_end_night', { ...auth(), p_night: num(v) }); } catch (e) { toast(e.message, true); break; }
      await act('admin_start_night', { p_test: false, p_date: S.data.today }, 'Test mode is off. A real match night has started.');
      break;
    }
    case 'discard': if (confirm('Discard this match? Its results and Dog Tags are wiped.')) await act('admin_discard_match', { p_match: num(v) }, 'Match discarded'); break;
    case 'endnight': {
      const n = S.admin.nights.find(x => x.id === num(v));
      const msg = n?.test ? 'End the test session? Everything from it is deleted.' : `End tonight? Everyone who played gets +${num(S.admin.settings.show_tags)} Dog Tags for showing up.`;
      if (confirm(msg)) { await act('admin_end_night', { p_night: num(v) }, r => r.test_cleared ? 'Test session wiped' : `Night ended. Paid show-up Dog Tags to ${r.paid} players.`); S.admin = (await rpc('admin_state', auth())); render(); }
      break;
    }
    case 'claim': {
      const k = num(document.getElementById('k_' + v)?.value);
      if (!k) { toast('Pick who landed it.', true); break; }
      const b = S.data.bounties.find(x => x.id === num(v));
      if (confirm(`Pay ${b.payout} Dog Tags to ${name(k)} for the bounty on ${name(b.target)}?`)) await act('admin_claim_bounty', { p_bounty: num(v), p_killer: k }, 'Bounty paid out');
      break;
    }
    case 'addweapon': await act('admin_save_weapon', { p: { name: 'New weapon', category: 'equipment', payout: 15 } }, 'Added. Rename it and set the payout.'); break;
    case 'saveweapon': await act('admin_save_weapon', { p: { id: num(v), name: document.getElementById('w_n_' + v).value, category: document.getElementById('w_c_' + v).value, payout: num(document.getElementById('w_p_' + v).value) } }, 'Saved'); break;
    case 'delweapon': if (confirm('Remove this weapon from the bounty list?')) await act('admin_save_weapon', { p: { id: num(v), delete: true } }, 'Removed'); break;
    case 'pins': S.showPins = !S.showPins; render(); break;
    case 'rename': { const p = P(num(v)); const t = prompt('New gamertag for ' + p.gamertag, p.gamertag); if (t && t.trim()) await act('admin_save_player', { p: { id: num(v), gamertag: t.trim() } }, 'Renamed'); break; }
    case 'resetpin': if (confirm(`Reset ${name(num(v))}'s PIN? They'll make a new one next time they log in.`)) await act('admin_save_player', { p: { id: num(v), reset_pin: true } }, 'PIN reset'); break;
    case 'unlock': await act('admin_save_player', { p: { id: num(v), unlock: true } }, 'Unlocked'); break;
    case 'role': await act('admin_save_player', { p: { id: num(v1), role: v2 } }, v2 === 'admin' ? 'Now a co-admin' : 'Admin removed'); break;
    case 'removep': if (confirm(`Remove ${name(num(v))} from the roster? Their history stays, and you can restore them.`)) await act('admin_save_player', { p: { id: num(v), active: false } }, 'Removed'); break;
    case 'restorep': await act('admin_save_player', { p: { id: num(v), active: true } }, 'Restored'); break;
    case 'purch': await act('admin_set_purchase', { p_purchase: num(v1), p_status: v2 }, v2 === 'done' ? 'Marked done' : 'Refunded'); break;
    case 'additem': await act('admin_save_item', { p: { name: 'New item', description: '', price: 10 } }, 'Added. Fill in the details.'); break;
    case 'saveitem': await act('admin_save_item', { p: { id: num(v), name: document.getElementById('i_n_' + v).value, description: document.getElementById('i_d_' + v).value, price: num(document.getElementById('i_p_' + v).value), limit_text: document.getElementById('i_l_' + v).value } }, 'Saved'); break;
    case 'delitem': if (confirm('Remove this item from the shop?')) await act('admin_save_item', { p: { id: num(v), delete: true } }, 'Removed'); break;
    case 'reset': if (prompt('This wipes the whole season. Type RESET to confirm.') === 'RESET') await act('admin_reset_season', {}, 'Season reset'); break;
  }
});

document.addEventListener('submit', async e => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  const g = id => document.getElementById(id)?.value ?? '';
  switch (f.dataset.form) {
    case 'login': await doLogin(); break;
    case 'bounty': {
      if (!g('b_target')) { toast('Pick who the bounty is on.', true); break; }
      await act('post_bounty', { p_target: num(g('b_target')), p_weapon: num(g('b_weapon')) }, 'Bounty posted');
      break;
    }
    case 'startnight': await act('admin_start_night', { p_test: document.getElementById('n_test').checked, p_date: g('n_date') || null }, 'Night started'); break;
    case 'match': {
      const open = S.admin.nights.find(n => n.status === 'open');
      const A = [], B = [];
      for (const [id, t] of Object.entries(S.draft)) { if (t === 'A') A.push(num(id)); if (t === 'B') B.push(num(id)); }
      if (!g('m_win')) { toast('Pick the winner.', true); break; }
      const r = await act('admin_add_match', { p_night: open.id, p_mode: g('m_mode'), p_map: g('m_map'), p_a: A, p_b: B, p_winner: g('m_win') }, r => `Match ${r.num} saved`);
      break;
    }
    case 'addplayer': if (g('ap_tag').trim()) await act('admin_save_player', { p: { gamertag: g('ap_tag').trim() } }, r => r.reactivated ? 'Player restored' : 'Player added'); break;
    case 'adjust': {
      const n = num(g('aj_n'));
      if (!n) { toast('Enter an amount.', true); break; }
      await act('admin_adjust_tags', { p_player: num(g('aj_p')), p_amount: n, p_reason: g('aj_r') }, 'Dog Tags updated');
      break;
    }
    case 'settings': await act('admin_save_settings', { p: { win_tags: num(g('s_win')), show_tags: num(g('s_show')), start_tags: num(g('s_start')), poster_can_claim: document.getElementById('s_pcc').checked, about: g('s_about') } }, 'Settings saved'); break;
  }
});

document.addEventListener('visibilitychange', async () => { if (document.visibilityState === 'visible' && S.me && !S.busy) { try { await load(); render(); } catch (e) {} } });

window.CGT = { S, rpc, auth, esc, name, toast, load, render, num, act, P };

// ---------- start ----------
(async () => {
  readHash();
  if (!S.me) { render(); return; }
  try { await load(true); } catch (e) { toast(e.message, true); }
  render();
})();
}
