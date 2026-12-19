(function () {
  var PAGES = [
    {
      id: 'start',
      title: 'Getting started',
      html:
        '<h1>Getting started</h1>' +
        '<p>Harbor Docs is a static documentation starter. Edit the pages in <code>app.js</code>, then deploy the folder.</p>' +
        '<pre><code>index.html\nstyles.css\napp.js</code></pre>'
    },
    {
      id: 'deploy',
      title: 'Deploy a site',
      html:
        '<h1>Deploy a site</h1>' +
        '<p>Upload this folder, preview it, then publish. Keep asset paths relative so the site still loads from a subdirectory.</p>' +
        '<pre><code>&lt;link rel="stylesheet" href="styles.css" /&gt;\n&lt;script src="app.js"&gt;&lt;/script&gt;</code></pre>'
    },
    {
      id: 'search',
      title: 'Search filter',
      html:
        '<h1>Search filter</h1>' +
        '<p>The sidebar search hides pages whose titles do not match. It runs entirely in the browser.</p>' +
        '<pre><code>nav button[hidden] { display: none; }</code></pre>'
    },
    {
      id: 'domains',
      title: 'Custom domains',
      html:
        '<h1>Custom domains</h1>' +
        '<p>Point a hostname at the published site after the first deploy. Keep a <code>verification.txt</code> file at the project root if your host asks for one.</p>'
    }
  ];

  var nav = document.getElementById('nav');
  var article = document.getElementById('article');
  var search = document.getElementById('search');
  var current = PAGES[0].id;

  function renderNav(filter) {
    var q = (filter || '').toLowerCase();
    nav.innerHTML = PAGES.map(function (page) {
      var hidden = q && page.title.toLowerCase().indexOf(q) === -1;
      return '<button type="button" data-id="' + page.id + '"' +
        (page.id === current ? ' aria-current="page"' : '') +
        (hidden ? ' hidden' : '') + '>' + page.title + '</button>';
    }).join('');
  }

  function renderPage(id) {
    var page = PAGES.filter(function (p) { return p.id === id; })[0] || PAGES[0];
    current = page.id;
    article.innerHTML = page.html;
    renderNav(search.value);
  }

  nav.addEventListener('click', function (event) {
    var id = event.target && event.target.getAttribute('data-id');
    if (id) renderPage(id);
  });
  search.addEventListener('input', function () {
    renderNav(search.value);
  });

  renderPage(current);
})();
