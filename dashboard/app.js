// Token Launch Radar dashboard. Reads window.RADAR (data.js, written by main.ts from the sealed
// snapshot) and renders: the calibrated model and its audit table, the ranked pre-token board with
// search/filter/sort, a per-protocol detail drawer (factor breakdown, scenario band, farm plan),
// and the live-token set the multiples were calibrated from. No network, no framework.
//
// State lives in the URL hash (q, cat, chain, tier, tab, sort, detail) so a view is shareable and
// the three screenshots are exactly the board, one detail drawer and one filtered board.
(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('app');

  var state = { q: '', cat: 'all', chain: 'all', tier: 'all', tab: 'pre', sort: 'rank', dir: 1, detail: null, showAll: false };
  (function readHash() {
    var h = new URLSearchParams(location.hash.replace(/^#/, ''));
    ['q', 'cat', 'chain', 'tier', 'tab', 'sort', 'detail'].forEach(function (k) {
      if (h.get(k)) state[k] = h.get(k);
    });
    if (h.get('dir')) state.dir = Number(h.get('dir')) || 1;
  })();
  function writeHash() {
    var h = new URLSearchParams();
    ['q', 'cat', 'chain', 'tier', 'tab', 'sort', 'detail'].forEach(function (k) {
      var dflt = k === 'tab' ? 'pre' : k === 'sort' ? 'rank' : k === 'detail' || k === 'q' ? '' : 'all';
      if (state[k] && state[k] !== dflt) h.set(k, state[k]);
    });
    if (state.dir !== 1) h.set('dir', String(state.dir));
    history.replaceState(null, '', '#' + h.toString());
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else if (k === 'class') node.className = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }
  function usd(n) {
    if (n === null || n === undefined) return '—';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) { return n === null || n === undefined ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function age(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + ' yrs';
    if (days >= 60) return Math.round(days / 30) + ' mo';
    return days + ' d';
  }
  function chip(text) {
    var cls = 'chip' + (text === 'watchlist' ? ' watch' : text === 'TVL falling' ? ' warn' : '');
    return el('span', { class: cls, text: text });
  }

  // ---------- header ----------
  function header() {
    var kpis = [
      [String(DATA.board_size), 'protocols ranked', DATA.watchlist_size + ' watchlist + ' + DATA.early_size + ' early'],
      [DATA.watchlist_size + ' / ' + DATA.watchlist_size, 'watchlist covered', 'every slug, no exceptions'],
      [usd(DATA.board_tvl_usd), 'board TVL', 'pre-token capital tracked'],
      [usd(DATA.board_implied_usd), 'total implied value', 'if every token launched today'],
      [DATA.global_multiple.toFixed(3) + '×', 'global live multiple', 'median mcap/TVL, ' + DATA.live_total + ' live tokens'],
      [DATA.as_of, 'snapshot date', 'sealed DefiLlama fetch'],
    ];
    return el('header', null, [
      el('div', { class: 'eyebrow', text: 'Token Launch Radar · calibrated model ' + DATA.model_version }),
      el('h1', null, ['Which protocols launch next, ', el('span', { class: 'thin', text: 'and what would the token be worth?' })]),
      el('p', { class: 'lede' }, [
        'Every protocol in the sealed snapshot that records ', el('strong', { text: 'no token' }),
        ' — the full watchlist above the ' + usd(DATA.floor_usd) + ' floor, plus the strongest early protocols below it — ',
        'ranked by an implied launch value ', el('strong', { text: 'calibrated from tokens that already trade' }),
        ', each with a concrete farm plan. Wrapped, staked and bridged products of live tokens are excluded: their token already exists.',
      ]),
      el('div', { class: 'kpis' }, kpis.map(function (k) {
        return el('div', { class: 'kpi' }, [
          el('div', { class: 'v num', text: k[0] }),
          el('div', { class: 'k', text: k[1] }),
          el('div', { class: 's', text: k[2] }),
        ]);
      })),
    ]);
  }

  // ---------- calibration panel ----------
  function calibrationPanel() {
    var rows = DATA.calibration.filter(function (c) { return c.live_count >= 2; }).slice(0, 12);
    return el('section', { class: 'panel' }, [
      el('h2', { text: 'The value model, calibrated — not guessed' }),
      el('p', null, [
        'A flat multiple values a lending protocol like a DEX. Instead, each category\'s multiple is the ',
        el('strong', { text: 'median market-cap/TVL of its live tokens' }),
        ' in this same snapshot (only tokens with $25M+ TVL calibrate, ratios winsorized, small samples shrunk toward the global median of ',
        el('strong', { text: DATA.global_multiple.toFixed(3) + '×' }),
        '). Growth saturates (tanh), maturity rewards protocols that have run tokenless for years, breadth rewards multi-chain TVL, and very large TVL is discounted as parked capital.',
      ]),
      el('div', { class: 'formula', text: 'implied = TVL × category multiple × (1 + 0.30·tanh(Δ7d/30)) × maturity(age) × breadth(chains) × scale(TVL)' }),
      el('div', { class: 'cal' }, rows.map(function (c) {
        return el('div', { class: 'row' }, [
          el('span', null, [c.category + ' ', el('span', { class: 'n', text: 'n=' + c.live_count })]),
          el('b', { text: c.used_multiple.toFixed(3) + '×' }),
        ]);
      })),
      el('p', { class: 'faint', style: 'margin-top:12px' }, [
        'Categories with fewer than two calibrating live tokens use the global multiple. The Live token tab shows the calibration set itself, so every multiple on the board can be audited against the market\'s own numbers.',
      ]),
    ]);
  }

  // ---------- controls ----------
  function controls() {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.flatMap(function (r) { return r.chains; }))).sort();
    function select(value, options, onchange, label) {
      var s = el('select', { 'aria-label': label, onchange: function (e) { onchange(e.target.value); } },
        options.map(function (o) {
          return el('option', { value: o[0], text: o[1], selected: o[0] === value ? 'selected' : null });
        }));
      s.value = value;
      return s;
    }
    var search = el('input', {
      type: 'search', placeholder: 'Search protocol, category, chain…', value: state.q, 'aria-label': 'Search',
      oninput: function (e) { state.q = e.target.value; state.showAll = false; writeHash(); renderBody(); },
    });
    return el('div', { class: 'controls' }, [
      search,
      select(state.cat, [['all', 'All categories']].concat(cats.map(function (c) { return [c, c]; })),
        function (v) { state.cat = v; state.showAll = false; writeHash(); renderBody(); }, 'Category'),
      select(state.chain, [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })),
        function (v) { state.chain = v; state.showAll = false; writeHash(); renderBody(); }, 'Chain'),
      select(state.tier, [['all', 'Watchlist + early'], ['watchlist', 'Watchlist only'], ['early', 'Early only']],
        function (v) { state.tier = v; state.showAll = false; writeHash(); renderBody(); }, 'Tier'),
      el('div', { class: 'tabs' }, [
        el('button', { type: 'button', 'aria-pressed': String(state.tab === 'pre'), text: 'Pre-token',
          onclick: function () { state.tab = 'pre'; writeHash(); renderBody(); } }),
        el('button', { type: 'button', 'aria-pressed': String(state.tab === 'live'), text: 'Live tokens',
          onclick: function () { state.tab = 'live'; writeHash(); renderBody(); } }),
      ]),
    ]);
  }

  // ---------- board ----------
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var list = DATA.rows.filter(function (r) {
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (state.cat !== 'all' && (r.category || 'Other') !== state.cat) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ') + ' ' + r.slug).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = state.sort;
    list.sort(function (a, b) {
      var x = a[key], y = b[key];
      if (x === null || x === undefined) x = -Infinity;
      if (y === null || y === undefined) y = -Infinity;
      if (typeof x === 'string') return state.dir * x.localeCompare(y);
      return state.dir * (x - y) || a.rank - b.rank;
    });
    return list;
  }

  function sortTh(key, label) {
    var arrow = state.sort === key ? (state.dir === 1 ? ' ↑' : ' ↓') : '';
    return el('th', null, [el('button', {
      type: 'button', text: label + arrow,
      onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
        writeHash(); renderBody();
      },
    })]);
  }

  function boardTable() {
    var list = filtered();
    var shown = state.showAll ? list : list.slice(0, 50);
    var maxImplied = Math.max.apply(null, DATA.rows.map(function (r) { return r.implied_value_usd; }));
    var wrap = el('div', null, [
      el('p', { class: 'count', text: 'Showing ' + shown.length + ' of ' + list.length + ' protocols · click a row for the factor breakdown and farm plan' }),
    ]);
    if (list.length === 0) {
      wrap.appendChild(el('div', { class: 'panel empty' }, [
        'No protocol matches those filters. ',
        el('button', { type: 'button', class: 'more', style: 'display:inline-block;margin:0 0 0 8px', text: 'Clear filters',
          onclick: function () { state.q = ''; state.cat = state.chain = state.tier = 'all'; writeHash(); render(); } }),
      ]));
      return wrap;
    }
    var table = el('table', null, [
      el('thead', null, [el('tr', null, [
        sortTh('rank', '#'), sortTh('name', 'Protocol'), sortTh('tvl_usd', 'TVL'),
        sortTh('change_7d', '7d'), sortTh('age_days', 'Age'), sortTh('category_multiple', 'Multiple'),
        sortTh('implied_value_usd', 'Implied value'), sortTh('confidence', 'Confidence'),
      ])]),
      el('tbody', null, shown.map(function (r) {
        return el('tr', {
          class: r.rank <= 3 ? 'top3' : '', tabindex: '0',
          onclick: function () { openDetail(r.slug); },
          onkeydown: function (e) { if (e.key === 'Enter') openDetail(r.slug); },
        }, [
          el('td', { class: 'rank', text: String(r.rank) }),
          el('td', null, [
            el('div', { class: 'name', text: r.name }),
            el('div', { class: 'sub' }, [
              (r.category || 'Other') + ' · ' + (r.chains.slice(0, 3).join(', ') || '—') +
              (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '  ',
            ].concat(r.signals.slice(0, 3).map(chip))),
          ]),
          el('td', { class: 'num', text: usd(r.tvl_usd) }),
          el('td', { class: 'num ' + (r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : ''), text: pct(r.change_7d) }),
          el('td', { class: 'num muted', text: age(r.age_days) }),
          el('td', { class: 'num', title: r.category_live_count ? 'from ' + r.category_live_count + ' live tokens' : 'global multiple (no calibrators)',
            text: r.category_multiple.toFixed(3) + '×' }),
          el('td', null, [
            el('span', { class: 'num', style: 'font-weight:700', text: usd(r.implied_value_usd) }),
            el('div', { class: 'bar' }, [el('i', { style: 'width:' + Math.max(2, Math.round(100 * Math.log10(r.implied_value_usd) / Math.log10(maxImplied))) + '%' })]),
          ]),
          el('td', null, [el('span', { class: 'conf' }, [
            el('span', { class: 'meter' }, [el('i', { style: 'width:' + r.confidence + '%' })]),
            el('span', { class: 'num muted', text: String(r.confidence) }),
          ])]),
        ]);
      })),
    ]);
    wrap.appendChild(table);
    if (!state.showAll && list.length > shown.length) {
      wrap.appendChild(el('button', { type: 'button', class: 'more', text: 'Show all ' + list.length + ' protocols',
        onclick: function () { state.showAll = true; renderBody(); } }));
    }
    return wrap;
  }

  function liveTable() {
    var wrap = el('div', null, [
      el('p', { class: 'count', text: 'The calibration set: protocols whose token already trades, shown at the market\'s own value — never ranked against the pre-token board. Their market-cap/TVL multiples set the category figures above.' }),
    ]);
    wrap.appendChild(el('table', null, [
      el('thead', null, [el('tr', null, ['#', 'Protocol', 'TVL', 'Market cap', 'Multiple', '7d'].map(function (h) { return el('th', { text: h }); }))]),
      el('tbody', null, DATA.live.map(function (r, i) {
        return el('tr', null, [
          el('td', { class: 'rank', text: String(i + 1) }),
          el('td', null, [el('div', { class: 'name', text: r.name }),
            el('div', { class: 'sub', text: (r.category || 'Other') + ' · ' + r.chains.slice(0, 3).join(', ') })]),
          el('td', { class: 'num', text: usd(r.tvl_usd) }),
          el('td', { class: 'num', style: 'font-weight:700', text: usd(r.mcap_usd) }),
          el('td', { class: 'num', text: r.multiple === null ? '—' : r.multiple.toFixed(3) + '×' }),
          el('td', { class: 'num ' + (r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : ''), text: pct(r.change_7d) }),
        ]);
      })),
    ]));
    return wrap;
  }

  // ---------- detail drawer ----------
  function openDetail(slug) { state.detail = slug; writeHash(); renderDrawer(); }
  function closeDetail() { state.detail = null; writeHash(); renderDrawer(); }

  function renderDrawer() {
    var old = document.getElementById('drawer-wrap');
    if (old) old.remove();
    if (!state.detail) return;
    var r = DATA.rows.find(function (x) { return x.slug === state.detail; });
    if (!r) return;
    function factor(label, value, note) {
      return el('tr', null, [
        el('td', { text: label }),
        el('td', { class: 'num', style: 'font-weight:650', text: value }),
        el('td', { class: 'faint', style: 'text-align:left;font-size:12.5px', text: note }),
      ]);
    }
    var drawer = el('aside', { class: 'drawer', role: 'dialog', 'aria-label': r.name }, [
      el('button', { type: 'button', class: 'close', text: '✕', 'aria-label': 'Close', onclick: closeDetail }),
      el('div', { class: 'eyebrow', text: 'Rank #' + r.rank + ' · ' + r.tier }),
      el('h2', { text: r.name }),
      el('p', { class: 'muted', style: 'margin:0' }, [
        (r.category || 'Other') + ' · ' + r.chains.join(', ') + ' · records no token in the ' + DATA.as_of + ' snapshot',
      ]),
      el('div', { style: 'margin-top:10px' }, r.signals.map(chip)),
      el('h3', { text: 'Implied launch value' }),
      el('div', { class: 'big num', text: usd(r.implied_value_usd) }),
      el('div', { class: 'scenario' }, [
        el('div', null, [el('div', { class: 'k', text: 'Low scenario' }), el('div', { class: 'v', text: usd(r.implied_low_usd) })]),
        el('div', null, [el('div', { class: 'k', text: 'Base case' }), el('div', { class: 'v', text: usd(r.implied_value_usd) })]),
        el('div', null, [el('div', { class: 'k', text: 'High scenario' }), el('div', { class: 'v', text: usd(r.implied_high_usd) })]),
      ]),
      el('p', { class: 'faint', style: 'font-size:12.5px;line-height:1.5' }, [
        'Scenario width follows the confidence score (' + r.confidence + '/100): observed category data, age, stable growth and chain breadth raise it; assumptions widen the band.',
      ]),
      el('h3', { text: 'How the number is built' }),
      el('table', { class: 'factors' }, [el('tbody', null, [
        factor('TVL', usd(r.tvl_usd), 'snapshot figure, ' + DATA.as_of),
        factor('Category multiple', r.category_multiple.toFixed(3) + '×',
          r.category_live_count ? 'median of ' + r.category_live_count + ' live ' + (r.category || '') + ' tokens, shrunk to global' : 'global median — no live calibrator in this category'),
        factor('Growth (7d ' + pct(r.change_7d) + ')', r.growth_multiplier.toFixed(3) + '×', 'saturating tanh curve'),
        factor('Maturity (age ' + age(r.age_days) + ')', r.maturity_multiplier.toFixed(3) + '×', 'tokenless track record'),
        factor('Chain breadth (' + r.chains.length + ')', r.breadth_multiplier.toFixed(3) + '×', '+2% per extra chain, capped'),
        factor('Scale', r.scale_multiplier.toFixed(3) + '×', 'discount on very large parked TVL'),
      ])]),
      el('h3', { text: 'Farm plan — concrete steps, costs, time' }),
      el('ol', { class: 'steps' }, r.farm_steps.map(function (s) { return el('li', { text: s }); })),
      el('p', { class: 'faint', style: 'font-size:12.5px;line-height:1.55' }, [
        'Farming is speculative: a protocol that records no token may never issue one, and points programs change their rules. Never farm with money you cannot afford to lose, and never pay to claim.',
      ]),
    ]);
    var wrap = el('div', { id: 'drawer-wrap' }, [
      el('div', { class: 'scrim', onclick: closeDetail }), drawer,
    ]);
    document.body.appendChild(wrap);
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDetail(); });

  // ---------- methodology ----------
  function methodology() {
    return el('footer', { class: 'method' }, [
      el('h2', { text: 'Method, coverage and honest limits' }),
      el('p', null, [
        'Coverage: all ' + DATA.watchlist_size + ' watchlist protocols (TVL ≥ ' + usd(DATA.floor_usd) +
        ', no token recorded, not a wrapped/staked/bridged product) plus the ' + DATA.early_size +
        ' strongest early pre-token protocols below the floor, chosen by implied value. ' + DATA.pretoken_total +
        ' rankable pre-token protocols exist in the snapshot; the board carries the top ' + DATA.board_size + ' by value. ' +
        'Live-token protocols (' + DATA.live_total + ' with a market cap) are never ranked here — they calibrate the model and sit in their own tab.',
      ]),
      el('p', null, [
        'Limits: "records no token" is DefiLlama\'s record, not proof — a listed protocol may have a token its record misses. ' +
        'TVL is not revenue: a curator moving billions for others is not worth what a DEX earning fees on the same TVL is, and the category multiple only partly captures that. ' +
        'Seven-day growth is noisy, which is why it saturates instead of scaling linearly. The implied value answers "what if it launched at today\'s figures", never "will it launch".',
      ]),
      el('p', { class: 'faint', text: 'Source: ' + DATA.source + ' · Model ' + DATA.model_version + ' · Renders offline; every figure on this page is computed by main.ts from the sealed snapshot.' }),
    ]);
  }

  // ---------- render ----------
  var bodySlot = null;
  function renderBody() {
    if (!bodySlot) return;
    bodySlot.replaceChildren(state.tab === 'live' ? liveTable() : boardTable());
    // keep tab buttons in sync without rebuilding the search box (focus!)
    document.querySelectorAll('.tabs button').forEach(function (b, i) {
      b.setAttribute('aria-pressed', String((i === 0) === (state.tab === 'pre')));
    });
  }
  function render() {
    bodySlot = el('div');
    app.replaceChildren(header(), calibrationPanel(), controls(), bodySlot, methodology());
    app.setAttribute('aria-busy', 'false');
    renderBody();
    renderDrawer();
  }
  render();
})();
