// Token Launch Radar — dashboard logic.
//
// One page, three views, all driven by the location hash and the data in
// window.RADAR_DATA (written by main.ts into ../data.js):
//
//   (no hash)            the full board, ranked by implied value
//   #category=<name>     the board filtered to one category
//   #detail=<slug>       one protocol: why-this-value breakdown + farm plan
//
// No network, no libraries: the page renders from the files beside it.

(function () {
  'use strict';

  var data = window.RADAR_DATA || { as_of: '', model: '', rows: [] };
  var rows = data.rows || [];
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });

  var boardView = document.getElementById('board-view');
  var detailView = document.getElementById('detail-view');
  var boardBody = document.getElementById('board-body');
  var detailBody = document.getElementById('detail-body');
  var filter = document.getElementById('category-filter');
  var rowCount = document.getElementById('row-count');
  var backLink = document.getElementById('back-link');

  document.getElementById('board-meta').textContent =
    rows.length + ' protocols · snapshot as of ' + data.as_of + ' · ranked by implied launch value';

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtUsd(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }

  function fmtFull(n) {
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function fmtChange(c) {
    if (c === null || c === undefined) return '—';
    var sign = c > 0 ? '+' : '';
    return sign + c.toFixed(1) + '%';
  }

  // --- category filter -----------------------------------------------------

  var categories = [];
  var seen = {};
  rows.forEach(function (r) {
    if (!seen[r.category]) { seen[r.category] = true; categories.push(r.category); }
  });
  categories.sort();

  var allOption = document.createElement('option');
  allOption.value = '';
  allOption.textContent = 'All categories';
  filter.appendChild(allOption);
  categories.forEach(function (c) {
    var opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    filter.appendChild(opt);
  });

  filter.addEventListener('change', function () {
    if (filter.value) {
      location.hash = '#category=' + encodeURIComponent(filter.value);
    } else {
      location.hash = '';
    }
  });

  // --- board view ----------------------------------------------------------

  function renderBoard(category) {
    detailView.hidden = true;
    boardView.hidden = false;
    filter.value = category || '';

    var shown = category
      ? rows.filter(function (r) { return r.category === category; })
      : rows;

    rowCount.textContent = category
      ? shown.length + ' of ' + rows.length + ' protocols in ' + category
      : rows.length + ' protocols';

    var html = '';
    shown.forEach(function (r) {
      html +=
        '<tr>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><a href="#detail=' + encodeURIComponent(r.slug) + '">' + esc(r.name) + '</a>' +
        (r.on_watchlist ? ' <span class="badge">watchlist</span>' : '') + '</td>' +
        '<td><a href="#category=' + encodeURIComponent(r.category) + '">' + esc(r.category) + '</a></td>' +
        '<td>' + esc(r.chain) + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtChange(r.change_7d) + '</td>' +
        '<td class="num strong">' + fmtUsd(r.implied_value_usd) + '</td>' +
        '</tr>';
    });
    boardBody.innerHTML = html;
    backLink.setAttribute('href', category ? '#category=' + encodeURIComponent(category) : '#');
  }

  // --- detail view ---------------------------------------------------------

  function breakdownRows(r) {
    // The "why this value" table: start at the TVL anchor, then apply each
    // multiplier in turn, showing the running product after every step.
    var steps = [
      ['TVL (the anchor: capital the protocol already holds)', null, r.tvl_usd],
      ['Category multiple — median market-cap/TVL of tokenised ' + r.category + ' peers', r.category_multiple, null],
      ['Growth factor — 7-day TVL momentum, half weight', r.growth_factor, null],
      ['Maturity factor — track record since DefiLlama began tracking it', r.maturity_factor, null],
      ['Chain factor — depth of the tokenised ecosystem on ' + r.chain, r.chain_factor, null],
    ];
    var running = r.tvl_usd;
    var html = '';
    steps.forEach(function (s, i) {
      if (i > 0) running = running * s[1];
      html +=
        '<tr>' +
        '<td>' + esc(s[0]) + '</td>' +
        '<td class="num">' + (s[1] === null ? '—' : '× ' + Number(s[1]).toFixed(4)) + '</td>' +
        '<td class="num">' + fmtFull(i === 0 ? s[2] : running) + '</td>' +
        '</tr>';
    });
    html +=
      '<tr class="total">' +
      '<td>Implied launch value (running product, rounded to whole dollars)</td>' +
      '<td class="num"></td>' +
      '<td class="num strong">' + fmtFull(r.implied_value_usd) + '</td>' +
      '</tr>';
    return html;
  }

  function renderDetail(slug) {
    var r = bySlug[slug];
    if (!r) { renderBoard(null); return; }
    boardView.hidden = true;
    detailView.hidden = false;

    var stepsHtml = '';
    r.farm_steps.forEach(function (s) { stepsHtml += '<li>' + esc(s) + '</li>'; });

    detailBody.innerHTML =
      '<h2>' + esc(r.name) + ' <span class="rank">#' + r.rank + ' of ' + rows.length + '</span></h2>' +
      '<p class="summary">' + esc(r.summary) + '</p>' +
      '<dl class="facts">' +
      '<div><dt>Category</dt><dd><a href="#category=' + encodeURIComponent(r.category) + '">' + esc(r.category) + '</a></dd></div>' +
      '<div><dt>Chain</dt><dd>' + esc(r.chains.join(', ')) + '</dd></div>' +
      '<div><dt>TVL</dt><dd>' + fmtFull(r.tvl_usd) + '</dd></div>' +
      '<div><dt>TVL change, 7d</dt><dd>' + fmtChange(r.change_7d) + '</dd></div>' +
      '<div><dt>Tracked since</dt><dd>' + esc(r.listed_at || 'unknown') + '</dd></div>' +
      '<div><dt>Implied value</dt><dd class="strong">' + fmtFull(r.implied_value_usd) + '</dd></div>' +
      '</dl>' +
      '<h3>Why this value</h3>' +
      '<table class="breakdown"><thead><tr><th>Step</th><th class="num">Factor</th><th class="num">Running value</th></tr></thead>' +
      '<tbody>' + breakdownRows(r) + '</tbody></table>' +
      '<h3>How to farm it</h3>' +
      '<ol class="farm">' + stepsHtml + '</ol>';
    window.scrollTo(0, 0);
  }

  // --- routing -------------------------------------------------------------

  function route() {
    var hash = location.hash || '';
    if (hash.indexOf('#detail=') === 0) {
      renderDetail(decodeURIComponent(hash.slice('#detail='.length)));
    } else if (hash.indexOf('#category=') === 0) {
      renderBoard(decodeURIComponent(hash.slice('#category='.length)));
    } else {
      renderBoard(null);
    }
  }

  window.addEventListener('hashchange', route);
  route();
})();
