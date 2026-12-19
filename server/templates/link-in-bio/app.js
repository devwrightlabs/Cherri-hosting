(function () {
  var links = document.querySelectorAll('.links a, .featured-link');
  links.forEach(function (link) {
    link.addEventListener('click', function () {
      link.setAttribute('data-visited', 'true');
    });
  });
})();
