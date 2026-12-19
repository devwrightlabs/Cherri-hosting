(function () {
  var PRODUCTS = [
    { id: 'pour', name: 'Clay pour-over', price: 4.2, blurb: 'Hand-thrown dripper for a slow morning cup.', tone: '#d9a066' },
    { id: 'tote', name: 'Harbor tote', price: 3.1, blurb: 'Washed linen bag with an interior pocket.', tone: '#7d9a78' },
    { id: 'lamp', name: 'Brass desk lamp', price: 8.5, blurb: 'Warm task light with a weighted base.', tone: '#c4a35a' },
    { id: 'notes', name: 'Tide notebook', price: 1.8, blurb: 'A5 dotted pages, sewn binding, 96 sheets.', tone: '#6f8ea3' }
  ];

  var cart = {};

  function money(n) {
    return n.toFixed(2) + ' π';
  }

  function cartItems() {
    return PRODUCTS.filter(function (p) { return cart[p.id]; }).map(function (p) {
      return { product: p, qty: cart[p.id] };
    });
  }

  function cartCount() {
    return cartItems().reduce(function (sum, item) { return sum + item.qty; }, 0);
  }

  function cartTotal() {
    return cartItems().reduce(function (sum, item) { return sum + item.qty * item.product.price; }, 0);
  }

  function renderGrid() {
    var grid = document.getElementById('productGrid');
    grid.innerHTML = PRODUCTS.map(function (p) {
      return (
        '<article class="card">' +
          '<div class="swatch" style="background:' + p.tone + '"></div>' +
          '<div class="card-body">' +
            '<h3>' + p.name + '</h3>' +
            '<div class="price">' + money(p.price) + '</div>' +
            '<p>' + p.blurb + '</p>' +
            '<button class="btn" type="button" data-add="' + p.id + '">Add to cart</button>' +
          '</div>' +
        '</article>'
      );
    }).join('');
  }

  function renderCart() {
    var items = cartItems();
    document.getElementById('cartCount').textContent = String(cartCount());
    document.getElementById('checkoutTotal').textContent = money(cartTotal());
    var empty = items.length === 0;
    document.getElementById('payHint').textContent = empty
      ? 'Add an item to start checkout.'
      : 'Confirm the total, then pay in Pi Browser.';
    document.getElementById('payBtn').disabled = empty;

    var listHtml = empty
      ? '<li>Cart is empty.</li>'
      : items.map(function (item) {
          return '<li><span>' + item.product.name + ' × ' + item.qty + '</span><span>' + money(item.qty * item.product.price) + '</span></li>';
        }).join('');
    document.getElementById('cartList').innerHTML = listHtml;
    document.getElementById('checkoutList').innerHTML = listHtml;
  }

  function add(id) {
    cart[id] = (cart[id] || 0) + 1;
    renderCart();
  }

  document.getElementById('productGrid').addEventListener('click', function (event) {
    var id = event.target && event.target.getAttribute('data-add');
    if (id) add(id);
  });

  var drawer = document.getElementById('cartDrawer');
  document.getElementById('cartToggle').addEventListener('click', function () {
    drawer.hidden = !drawer.hidden;
    document.getElementById('cartToggle').setAttribute('aria-expanded', String(!drawer.hidden));
  });
  document.getElementById('cartClose').addEventListener('click', function () {
    drawer.hidden = true;
  });
  document.getElementById('cartCheckout').addEventListener('click', function () {
    drawer.hidden = true;
  });
  document.getElementById('payBtn').addEventListener('click', function () {
    document.getElementById('payHint').textContent =
      'Open this site in Pi Browser and connect the Pi Payments SDK to charge ' + money(cartTotal()) + '.';
  });

  renderGrid();
  renderCart();
})();
