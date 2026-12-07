// Token Launch Radar: the dashboard's whole behaviour. It reads window.RADAR (written by
// main.ts from the same board.json) and renders the board, the filters, the detail view and the
// live-token view. No fetch, no network: every figure on the page comes from that one dataset.

(function () {
  var D = window.RADAR;
  if (!D) return;

  /** Compact dollars: $2.75B, $512.7M, $45.2K. */
  function money(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n;
  }

  /** Full dollars with thousands separators. */
  function moneyFull(n) {
    return '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  /** A 7-day change as +12.5% / -4.0%, or a dash when the snapshot reports none. */
  function pct(n) {
    if (n === null || n === undefined) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }

  /** An age in days, or a dash when the snapshot reports no listing date. */
  function ageText(n) {
    if (n === null || n === undefined) return '—';
    return n + 'd';
  }

  /** One farm step's action, cost and time, split out of its stored string. */
  function splitStep(s) {
    var costAt = s.lastIndexOf(' Cost: ');
    var timeAt = s.lastIndexOf(' Time: ');
    if (costAt < 0 || timeAt < 0 || timeAt < costAt) return { text: s, cost: '', time: '' };
    return {
      text: s.slice(0, costAt),
      cost: s.slice(costAt + 7, timeAt).replace(/\.$/, ''),
      time: s.slice(timeAt + 7).replace(/\.$/, ''),
    };
  }

  var state = { q: '', category: '', chain: '', sort: 'rank', watchlist: false, view: 'board', detail: null };

  /** The board's rows after the current filters, in the current sort order. */
  function filteredRows() {
    var rows = D.rows.filter(function (r) {
      if (state.watchlist && !r.on_watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    if (state.sort === 'tvl') rows.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    else if (state.sort === 'growth') rows.sort(function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); });
    else if (state.sort === 'age') rows.sort(function (a, b) { return (b.age_days || 0) - (a.age_days || 0); });
    else rows.sort(function (a, b) { return a.rank - b.rank; });
    return rows;
  }

  var boardBody = document.getElementById('board-body');
  var rowCount = document.getElementById('row-count');

  /** Render the board table for the current filters. */
  function renderBoard() {
    var rows = filteredRows();
    var html = '';
    rows.forEach(function (r) {
      var cls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
      html += '<tr data-slug="' + r.slug + '"' + (state.detail === r.slug ? ' class="selected"' : '') + '>'
        + '<td class="rank">' + r.rank + '</td>'
        + '<td>' + escapeHtml(r.name)
        + (r.on_watchlist ? '<span class="badge watch">Watchlist</span>' : '<span class="badge early">Early</span>') + '</td>'
        + '<td>' + escapeHtml(r.category || '—') + '</td>'
        + '<td>' + escapeHtml(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>'
        + '<td class="num">' + money(r.tvl_usd) + '</td>'
        + '<td class="num ' + cls + '">' + pct(r.change_7d) + '</td>'
        + '<td class="num">' + ageText(r.age_days) + '</td>'
        + '<td class="num implied">' + money(r.implied_value_usd) + '</td>'
        + '</tr>';
    });
    boardBody.innerHTML = html;
    rowCount.textContent = rows.length + ' of ' + D.rows.length + ' ranked protocols shown';
  }

  /** Escape text for insertion into the page. */
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** Render the live-token table: market caps, never a model's value. */
  function renderLive() {
    var html = '';
    D.live.forEach(function (r) {
      var cls = r.change_7d === null ? '' : (r.change_7d >= 0 ? 'pos' : 'neg');
      html += '<tr>'
        + '<td>' + escapeHtml(r.name) + '</td>'
        + '<td>' + escapeHtml(r.category || '—') + '</td>'
        + '<td>' + escapeHtml(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>'
        + '<td class="num">' + money(r.tvl_usd) + '</td>'
        + '<td class="num">' + money(r.mcap_usd) + '</td>'
        + '<td class="num ' + cls + '">' + pct(r.change_7d) + '</td>'
        + '</tr>';
    });
    document.getElementById('live-body').innerHTML = html;
  }

  /** Render one protocol's detail view: figures, the model's breakdown, and its farm plan. */
  function renderDetail(slug) {
    var panel = document.getElementById('detail');
    var row = null;
    D.rows.forEach(function (r) { if (r.slug === slug) row = r; });
    if (!row) { panel.hidden = true; state.detail = null; return; }
    state.detail = slug;
    document.getElementById('d-name').textContent = '#' + row.rank + ' ' + row.name;
    document.getElementById('d-badges').textContent =
      (row.on_watchlist ? 'On the watchlist · ' : 'Early find · ')
      + (row.category || 'No category') + ' · ' + row.chains.join(', ');
    var tvlRank = 1;
    D.rows.forEach(function (r) { if (r.tvl_usd > row.tvl_usd) tvlRank++; });
    document.getElementById('d-why').textContent =
      'Ranked #' + row.rank + ' of ' + D.rows.length + ' by implied value, with the '
      + (tvlRank === 1 ? 'largest TVL' : '#' + tvlRank + ' TVL') + ' on the board. '
      + (row.age_days === null
        ? 'The snapshot reports no listing date for it, and it records no token.'
        : 'It has run ' + row.age_days + ' days with no token recorded, across '
          + row.chains.length + ' chain' + (row.chains.length === 1 ? '' : 's') + '.');
    var figs = [
      ['Implied value', moneyFull(row.implied_value_usd)],
      ['TVL', moneyFull(row.tvl_usd)],
      ['7-day change', pct(row.change_7d)],
      ['Age', row.age_days === null ? 'not reported' : row.age_days + ' days'],
      ['Listed', row.listed_at || 'not reported'],
      ['Token', 'records none'],
    ];
    document.getElementById('d-figures').innerHTML = figs.map(function (f) {
      return '<div class="figure"><b>' + escapeHtml(f[1]) + '</b><span>' + escapeHtml(f[0]) + '</span></div>';
    }).join('');
    var base = row.tvl_usd * row.category_multiple;
    var afterGrowth = base * row.growth_multiplier;
    var afterMaturity = afterGrowth * row.maturity_multiplier;
    var afterChain = afterMaturity * row.chain_multiplier;
    var modelRows = [
      ['TVL in the snapshot', moneyFull(row.tvl_usd)],
      ['× category multiple (' + row.category_multiple.toFixed(2) + ')', moneyFull(base)],
      ['× growth multiplier (' + row.growth_multiplier.toFixed(2) + ')', moneyFull(afterGrowth)],
      ['× maturity multiplier (' + row.maturity_multiplier.toFixed(2) + ')', moneyFull(afterMaturity)],
      ['× chain factor (' + row.chain_multiplier.toFixed(2) + ', ' + row.chains.length + ' chain' + (row.chains.length === 1 ? '' : 's') + ')', moneyFull(afterChain)],
      ['Implied value', moneyFull(row.implied_value_usd)],
    ];
    document.getElementById('d-model').querySelector('tbody').innerHTML = modelRows.map(function (m) {
      return '<tr><td>' + escapeHtml(m[0]) + '</td><td class="num">' + escapeHtml(m[1]) + '</td></tr>';
    }).join('');
    document.getElementById('d-steps').innerHTML = row.farm_steps.map(function (s) {
      var p = splitStep(s);
      return '<li>' + escapeHtml(p.text)
        + (p.cost || p.time ? '<br><span class="cost">Cost: ' + escapeHtml(p.cost) + ' · Time: ' + escapeHtml(p.time) + '</span>' : '')
        + '</li>';
    }).join('');
    panel.hidden = false;
  }

  /** Show the board tab or the live tab. */
  function setView(view) {
    state.view = view;
    document.getElementById('tab-board').classList.toggle('active', view === 'board');
    document.getElementById('tab-live').classList.toggle('active', view === 'live');
    document.getElementById('board-section').hidden = view !== 'board';
    document.getElementById('board-filters').hidden = view !== 'board';
    document.getElementById('live-section').hidden = view !== 'live';
    if (view === 'live') renderLive();
  }

  /** Fill the header stats, the category-multiples table and the footer from the dataset. */
  function renderMeta() {
    document.getElementById('head-stats').innerHTML =
      '<div class="stat"><b>' + D.rows.length + '</b><span>ranked</span></div>'
      + '<div class="stat"><b>' + D.watchlist_size + '</b><span>watchlist</span></div>'
      + '<div class="stat"><b>' + D.live_size + '</b><span>live tokens</span></div>'
      + '<div class="stat"><b>' + D.as_of + '</b><span>snapshot</span></div>';
    var rows = D.category_multiples.map(function (c) {
      return '<tr><td>' + escapeHtml(c.category || 'No category') + '</td><td class="num">' + c.multiple.toFixed(2) + '</td><td class="num">' + c.live_count + '</td></tr>';
    }).join('');
    rows += '<tr><td>Fallback (thin categories)</td><td class="num">' + D.global_multiple.toFixed(2) + '</td><td class="num">—</td></tr>';
    document.getElementById('cat-table').querySelector('tbody').innerHTML = rows;
    document.getElementById('foot-source').textContent =
      'Snapshot: ' + D.source + '. Model ' + D.model_version + '. Watchlist floor ' + moneyFull(D.floor_usd) + '.';
  }

  /** Fill the category and chain dropdowns from the ranked rows. */
  function renderFilters() {
    var cats = {}, chains = {};
    D.rows.forEach(function (r) {
      if (r.category) cats[r.category] = true;
      r.chains.forEach(function (c) { chains[c] = true; });
    });
    var catSel = document.getElementById('f-category');
    Object.keys(cats).sort().forEach(function (c) {
      var o = document.createElement('option'); o.value = c; o.textContent = c; catSel.appendChild(o);
    });
    var chainSel = document.getElementById('f-chain');
    Object.keys(chains).sort().forEach(function (c) {
      var o = document.createElement('option'); o.value = c; o.textContent = c; chainSel.appendChild(o);
    });
  }

  /** Read the view state out of the page's hash, for deep links and screenshots. */
  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    h.split('&').forEach(function (part) {
      var kv = part.split('=');
      if (kv.length !== 2) return;
      var k = kv[0], v = decodeURIComponent(kv[1]);
      if (k === 'detail') state.detail = v;
      else if (k === 'category') state.category = v;
      else if (k === 'chain') state.chain = v;
      else if (k === 'q') state.q = v;
      else if (k === 'view') state.view = v;
      else if (k === 'watchlist') state.watchlist = v === '1';
    });
  }

  /** Write the view state back into the hash without reloading the page. */
  function writeHash() {
    var parts = [];
    if (state.detail) parts.push('detail=' + encodeURIComponent(state.detail));
    if (state.category) parts.push('category=' + encodeURIComponent(state.category));
    if (state.chain) parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.view === 'live') parts.push('view=live');
    if (state.watchlist) parts.push('watchlist=1');
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : window.location.pathname);
  }

  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); writeHash(); });
  document.getElementById('f-category').addEventListener('change', function (e) { state.category = e.target.value; renderBoard(); writeHash(); });
  document.getElementById('f-chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); writeHash(); });
  document.getElementById('f-sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
  document.getElementById('f-watchlist').addEventListener('change', function (e) { state.watchlist = e.target.checked; renderBoard(); writeHash(); });
  document.getElementById('tab-board').addEventListener('click', function () { setView('board'); writeHash(); });
  document.getElementById('tab-live').addEventListener('click', function () { setView('live'); writeHash(); });
  document.getElementById('d-close').addEventListener('click', function () {
    state.detail = null;
    document.getElementById('detail').hidden = true;
    renderBoard();
    writeHash();
  });
  boardBody.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    renderDetail(tr.getAttribute('data-slug'));
    renderBoard();
    document.getElementById('detail').scrollIntoView({ behavior: 'auto', block: 'start' });
    writeHash();
  });

  renderMeta();
  renderFilters();
  readHash();
  document.getElementById('q').value = state.q;
  document.getElementById('f-category').value = state.category;
  document.getElementById('f-chain').value = state.chain;
  document.getElementById('f-watchlist').checked = state.watchlist;
  setView(state.view === 'live' ? 'live' : 'board');
  renderBoard();
  if (state.detail) {
    renderDetail(state.detail);
    renderBoard();
    document.getElementById('detail').scrollIntoView({ behavior: 'auto', block: 'start' });
  }
})();
