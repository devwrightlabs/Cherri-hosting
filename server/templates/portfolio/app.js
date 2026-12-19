(function () {
  var PROJECTS = [
    { year: '2026', title: 'North Pier booking', blurb: 'A ferry timetable and ticket hold flow that stays readable on a 375px screen.' },
    { year: '2025', title: 'Pi pantry list', blurb: 'Shared grocery board for a co-op, with offline edits that sync when the phone reconnects.' },
    { year: '2025', title: 'Studio invoice desk', blurb: 'A one-page invoice writer with print styles and a paid/unpaid filter.' },
    { year: '2024', title: 'Field notes archive', blurb: 'Searchable photo journal for a geology survey, built as static pages.' }
  ];

  document.getElementById('projectList').innerHTML = PROJECTS.map(function (p) {
    return (
      '<article class="project">' +
        '<div class="meta">' + p.year + '</div>' +
        '<h3>' + p.title + '</h3>' +
        '<p>' + p.blurb + '</p>' +
      '</article>'
    );
  }).join('');
})();
