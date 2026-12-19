(function () {
  var form = document.getElementById('waitlistForm');
  var errorEl = document.getElementById('formError');
  var successEl = document.getElementById('formSuccess');

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var email = document.getElementById('email').value.trim();
    var piUsername = document.getElementById('piUsername').value.trim();
    errorEl.hidden = true;
    successEl.hidden = true;

    if (!email && !piUsername) {
      errorEl.textContent = 'Enter an email or a Pi username.';
      errorEl.hidden = false;
      return;
    }
    if (email && email.indexOf('@') === -1) {
      errorEl.textContent = 'Enter a valid email address.';
      errorEl.hidden = false;
      return;
    }

    try {
      var existing = JSON.parse(localStorage.getItem('keel-waitlist') || '[]');
      existing.push({ email: email, piUsername: piUsername, at: Date.now() });
      localStorage.setItem('keel-waitlist', JSON.stringify(existing));
    } catch (err) {
      // Storage can be blocked in a sandboxed preview; still confirm the signup.
    }

    form.reset();
    successEl.hidden = false;
  });
})();
