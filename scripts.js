// ===== GLOBAL STATE =====
var page = 0;
var pageSize = 12;
var cart = [];
var wishlist = [];
var orders = [];
var currentCheckoutPay = 'momo';
var curCat = 'all';
var curSort = '';
var filtered = [];
var aiSearchActive = false;

// Product data loaded from products_data.js (789 real SIMBA products with actual images)
// The 'all' variable is populated by products_data.js before this script runs

// ===== FORMATTING & UTILITIES =====
function fmt(n) { return Math.round(n).toLocaleString() + ' RWF'; }
function fallbackImg() { return 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22200%22%3E%3Crect fill=%22%23fff7ed%22 width=%22200%22 height=%22200%22/%3E%3Ctext x=%2250%25%22 y=%2250%25%22 font-size=%2248%22 text-anchor=%22middle%22 dy=%22.3em%22%3E%F0%9F%9B%92%3C/text%3E%3C/svg%3E'; }

// ===== API & CONFIG =====
var groqEndpoint = 'https://api.groq.com/openai/v1/chat/completions';

function getGroqApiKey() {
  if (typeof window === 'undefined') return '';
  return window.GROQ_API_KEY || '';
}

// ===== AI SEARCH =====
function setAiSearchLoading(isLoading) {
  var btn = document.getElementById('aiSearchBtn');
  if (!btn) return;
  btn.disabled = isLoading;
  btn.style.opacity = isLoading ? '0.7' : '1';
}

function setAiResponse(message) {
  var el = document.getElementById('aiSearchResponse');
  if (el) el.textContent = message;
}

function resetAiSearchState() {
  aiSearchActive = false;
  setAiResponse(t('aiHelperText'));
}

function getCatalogContext() {
  return all.slice(0, 300).map(function(p) {
    return { id: p.id, name: p.name, category: p.category, price: Math.round(p.price), inStock: p.inStock, unit: p.unit };
  });
}

function localIntentSearch(query) {
  var q = query.toLowerCase();
  var tokens = q.split(/\s+/).filter(Boolean);
  var aliases = {
    breakfast: ['milk', 'bread', 'egg', 'tea', 'coffee', 'cereal'],
    fresh: ['fresh', 'produce', 'fruit', 'vegetable'],
    juice: ['juice', 'beverage', 'drink'],
    cleaning: ['soap', 'detergent', 'household']
  };
  var expanded = [...tokens];
  Object.keys(aliases).forEach(function(key) { if (q.includes(key)) expanded = expanded.concat(aliases[key]); });
  var scored = all.map(function(p) {
    var text = (p.name + ' ' + p.category).toLowerCase();
    var score = 0;
    expanded.forEach(function(tok) { if (text.includes(tok)) score += 1; });
    if (p.inStock) score += 0.25;
    return { product: p, score: score };
  }).filter(function(x) { return x.score > 0; }).sort(function(a, b) { return b.score - a.score; });
  return scored.slice(0, 24).map(function(x) { return x.product; });
}

function parseGroqJson(content) {
  try { return JSON.parse(content); } catch (_e) {}
  var match = content.match(/\{[\s\S]*\}/);
  if (match) {
    try { return JSON.parse(match[0]); } catch (_e2) {}
  }
  return null;
}

async function runConversationalSearch() {
  var input = document.getElementById('aiSearchInput');
  if (!input) return;
  var userPrompt = input.value.trim();
  if (!userPrompt) {
    showToast(t('aiEnterPrompt'));
    return;
  }
  setAiSearchLoading(true);
  setAiResponse(t('aiSearching'));
  var results = [];
  var reply = '';
  try {
    var key = getGroqApiKey();
    if (!key) {
      results = localIntentSearch(userPrompt);
      reply = t('aiFallbackPrefix') + ' ' + (results.length > 0 ? t('aiFoundFallback').replace('{count}', results.length) : t('noProductsFound'));
    } else {
      var body = {
        model: 'llama-3.3-70b-versatile',
        temperature: 0.2,
        messages: [
          { role: 'system', content: 'You are a supermarket product assistant. Return ONLY JSON: {"reply":"short natural sentence","matched_ids":[numbers]}.' },
          { role: 'user', content: 'User request: ' + userPrompt + '\nCatalog JSON: ' + JSON.stringify(getCatalogContext()) }
        ]
      };
      var res = await fetch(groqEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error('GROQ_HTTP_' + res.status);
      var data = await res.json();
      var content = (((data || {}).choices || [])[0] || {}).message ? (((data || {}).choices || [])[0] || {}).message.content : '';
      var parsed = parseGroqJson(content || '');
      var ids = ((parsed && parsed.matched_ids) || []).map(function(x) { return Number(x); });
      reply = (parsed && parsed.reply) ? parsed.reply : '';
      results = all.filter(function(p) { return ids.includes(Number(p.id)); });
      if (results.length === 0) results = localIntentSearch(userPrompt);
      if (!reply) reply = results.length > 0 ? t('aiFoundFallback').replace('{count}', results.length) : t('noProductsFound');
    }
    aiSearchActive = true;
    filtered = results;
    applySortToFiltered();
    page = 0;
    render();
    setAiResponse(reply);
  } catch (err) {
    console.error('AI search failed', err);
    var fallback = localIntentSearch(userPrompt);
    aiSearchActive = true;
    filtered = fallback;
    applySortToFiltered();
    page = 0;
    render();
    setAiResponse(t('aiErrorFallback'));
  } finally {
    setAiSearchLoading(false);
  }
}

function clearAiSearch() {
  var input = document.getElementById('aiSearchInput');
  if (input) input.value = '';
  resetAiSearchState();
  applyFilters();
}

// ===== FILTERING & SORTING =====
function applySortToFiltered() {
  if (curSort === 'price-asc') filtered.sort(function(a, b) { return a.price - b.price; });
  else if (curSort === 'price-desc') filtered.sort(function(a, b) { return b.price - a.price; });
  else if (curSort === 'name') filtered.sort(function(a, b) { return a.name.localeCompare(b.name); });
}

function applyFilters() {
  if (aiSearchActive) {
    return;
  }
  var q = document.getElementById('searchInput').value.toLowerCase().trim();
  var cs = document.getElementById('catFilterSel').value;
  filtered = all.filter(function(p) {
    var matchCat = (curCat === 'all' || p.category === curCat);
    var matchSel = (cs === '' || p.category === cs);
    var matchQ = (q === '' || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q));
    return matchCat && matchSel && matchQ;
  });
  applySortToFiltered();
  page = 0;
  render();
}

function render() {
  var g = document.getElementById('productsGrid');
  var show = filtered.slice(0, (page + 1) * pageSize);
  if (filtered.length === 0) {
    g.innerHTML = '<div class="cart-empty" style="grid-column:1/-1;"><i class="fas fa-search"></i><p>' + t('noProductsFound') + '</p></div>';
    document.getElementById('resCount').textContent = '0 ' + t('productsLabel');
    document.getElementById('loadMoreBtn').style.display = 'none';
    return;
  }
  g.innerHTML = show.map(function(p) {
    var inC = cart.find(function(c) { return c.id === p.id; });
    var qty = inC ? inC.qty : 0;
    var isW = wishlist.some(function(w) { return w.id === p.id; });
    return '<div class="product-card" id="card-' + p.id + '">'
      + (p.inStock ? '<span class="product-badge">' + t('inStock') + '</span>' : '<span class="product-badge" style="background:#b91c1c;">' + t('outOfStock') + '</span>')
      + '<button class="wish-btn ' + (isW ? 'active' : '') + '" onclick="toggleWishlist(' + p.id + ')" title="Toggle wishlist"><i class="' + (isW ? 'fas' : 'far') + ' fa-heart"></i></button>'
      + '<img class="product-img" src="' + p.image + '" alt="' + p.name + '" onerror="this.src=\'' + fallbackImg() + '\'"/>'
      + '<div class="product-body">'
      + '<div class="product-name">' + p.name + '</div>'
      + '<div class="product-unit">' + p.unit + '</div>'
      + '<div class="product-footer">'
      + '<div class="product-price">' + Math.round(p.price).toLocaleString() + ' <span>RWF</span></div>'
      + (qty === 0
        ? '<button class="add-btn" onclick="addToCart(' + p.id + ')"><i class="fas fa-plus"></i></button>'
        : '<div class="qty-ctrl show"><button class="qty-btn" onclick="changeQty(' + p.id + ',-1)">-</button><span class="qty-num">' + qty + '</span><button class="qty-btn" onclick="changeQty(' + p.id + ',1)">+</button></div>'
      )
      + '</div></div></div>';
  }).join('');
  document.getElementById('resCount').textContent = filtered.length + ' ' + t('productsLabel');
  var btn = document.getElementById('loadMoreBtn');
  btn.style.display = ((page + 1) * pageSize >= filtered.length) ? 'none' : 'inline-flex';
}

function loadMore() { page++; render(); }
function filterCat(cat, el) {
  resetAiSearchState();
  curCat = cat;
  document.querySelectorAll('.cat-pill').forEach(function(p) { p.classList.remove('active'); });
  el.classList.add('active');
  applyFilters();
}
function doSearch() { resetAiSearchState(); applyFilters(); }
function handleSearchKey(e) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  doSearch();
  var products = document.getElementById('products');
  if (products) {
    products.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
function doSort(v) {
  curSort = v;
  if (aiSearchActive) {
    applySortToFiltered();
    page = 0;
    render();
    return;
  }
  applyFilters();
}

// ===== CART MANAGEMENT =====
function addToCart(id) {
  var p = all.find(function(x) { return x.id === id; });
  if (!p) return;
  var ex = cart.find(function(c) { return c.id === id; });
  if (ex) ex.qty++;
  else cart.push({ id: p.id, name: p.name, price: p.price, image: p.image, unit: p.unit, qty: 1 });
  updateCart(); render(); showToast(p.name + ' ' + t('addedToCart'));
}

function changeQty(id, d) {
  var idx = cart.findIndex(function(c) { return c.id === id; });
  if (idx === -1) return;
  cart[idx].qty += d;
  if (cart[idx].qty <= 0) cart.splice(idx, 1);
  updateCart(); render();
}

function updateCart() {
  var total = cart.reduce(function(s, c) { return s + c.price * c.qty; }, 0);
  var count = cart.reduce(function(s, c) { return s + c.qty; }, 0);
  document.getElementById('cartBadge').textContent = count;
  document.getElementById('cartSubtotal').textContent = fmt(total);
  document.getElementById('cartTotal').textContent = fmt(total);
  document.getElementById('modalSubtotal').textContent = fmt(total);
  document.getElementById('modalTotal').textContent = fmt(total);
  var footer = document.getElementById('cartFooter');
  if (cart.length > 0) footer.style.display = 'block'; else footer.style.display = 'none';
  updateCartSummary(total, count);
  var ci = document.getElementById('cartItems');
  if (cart.length === 0) {
    ci.innerHTML = '<div class="cart-empty"><i class="fas fa-shopping-cart"></i><p>' + t('cartEmpty') + '</p><p style="font-size:13px;margin-top:8px;">' + t('addProducts') + '</p></div>';
    return;
  }
  ci.innerHTML = cart.map(function(c) {
    return '<div class="cart-item">'
      + '<img src="' + c.image + '" alt="' + c.name + '" onerror="this.src=\'' + fallbackImg() + '\'">'
      + '<div style="flex:1;">'
      + '<div class="cart-item-name">' + c.name + '</div>'
      + '<div class="cart-item-price">' + fmt(c.price) + ' ' + t('each') + '</div>'
      + '<div class="cart-item-ctrl">'
      + '<button class="qty-btn" onclick="changeQty(' + c.id + ',-1)">-</button>'
      + '<span class="qty-num">' + c.qty + '</span>'
      + '<button class="qty-btn" onclick="changeQty(' + c.id + ',1)">+</button>'
      + '<span style="font-size:12px;color:#6b7280;margin-left:6px;">= ' + fmt(c.price * c.qty) + '</span>'
      + '</div></div></div>';
  }).join('');
}

function updateCartSummary(total, count) {
  var totalValue = typeof total === 'number' ? total : cart.reduce(function(s, c) { return s + c.price * c.qty; }, 0);
  var countValue = typeof count === 'number' ? count : cart.reduce(function(s, c) { return s + c.qty; }, 0);
  var selectedBranch = document.getElementById('cartBranch').value || document.getElementById('mainBranch').value || 'Not selected';
  var names = cart.length
    ? cart.map(function(c) { return c.name + (c.qty > 1 ? ' x' + c.qty : ''); })
    : [];
  document.getElementById('summaryBranch').textContent = selectedBranch;
  document.getElementById('summaryProductCount').textContent = countValue;
  document.getElementById('summaryTotalAmount').textContent = fmt(totalValue);
  document.getElementById('summaryProductNames').innerHTML = names.length ? names.join('<br>') : 'None';
}

function toggleCart() {
  var s = document.getElementById('cartSidebar');
  var o = document.getElementById('cartOverlay');
  s.classList.toggle('open');
  o.classList.toggle('open');
}

// ===== WISHLIST MANAGEMENT =====
function loadWishlist() {
  try {
    var raw = localStorage.getItem(getScopedStorageKey('simba_wishlist'));
    if (!raw) {
      wishlist = [];
    } else {
      var parsed = JSON.parse(raw);
      wishlist = Array.isArray(parsed) ? parsed : [];
    }
  } catch (_err) {
    wishlist = [];
  }
  updateWishlistBadge();
}

function saveWishlist() {
  localStorage.setItem(getScopedStorageKey('simba_wishlist'), JSON.stringify(wishlist));
  updateWishlistBadge();
}

function updateWishlistBadge() {
  var el = document.getElementById('wishlistBadge');
  if (el) el.textContent = wishlist.length;
}

function toggleWishlist(id) {
  var p = all.find(function(x) { return x.id === id; });
  if (!p) return;
  var idx = wishlist.findIndex(function(w) { return w.id === id; });
  if (idx === -1) {
    wishlist.push({ id: p.id, name: p.name, price: p.price, image: p.image, unit: p.unit });
    showToast(p.name + ' added to wishlist!');
  } else {
    wishlist.splice(idx, 1);
    showToast(p.name + ' removed from wishlist!');
  }
  saveWishlist();
  render();
  var wishlistModal = document.getElementById('wishlistModal');
  if (wishlistModal && wishlistModal.classList.contains('open')) {
    renderWishlist();
  }
}

function renderWishlist() {
  var list = document.getElementById('wishlistList');
  if (!list) return;
  if (!wishlist.length) {
    list.innerHTML = '<div class="order-empty"><i class="fas fa-heart-broken" style="font-size:24px;color:var(--orange-light);"></i><p style="margin-top:8px;">No products in wishlist yet.</p></div>';
    return;
  }
  list.innerHTML = wishlist.map(function(item) {
    return '<div class="wishlist-item">'
      + '<img src="' + item.image + '" alt="' + item.name + '" onerror="this.src=\'' + fallbackImg() + '\'">'
      + '<div style="flex:1;">'
      + '<div class="cart-item-name">' + item.name + '</div>'
      + '<div class="cart-item-price">' + fmt(item.price) + '</div>'
      + '</div>'
      + '<button class="qty-btn" onclick="toggleWishlist(' + item.id + ')" title="Remove"><i class="fas fa-times"></i></button>'
      + '<button class="add-btn" onclick="addToCart(' + item.id + ')" title="Add to cart"><i class="fas fa-cart-plus"></i></button>'
      + '</div>';
  }).join('');
}

function openWishlistPanel() {
  renderWishlist();
  document.getElementById('wishlistModal').classList.add('open');
}

function closeWishlistPanel() {
  document.getElementById('wishlistModal').classList.remove('open');
}

// ===== ORDERS MANAGEMENT =====
function loadSavedOrders() {
  try {
    var raw = localStorage.getItem(getScopedStorageKey('simba_orders'));
    if (!raw) {
      orders = [];
      return;
    }
    var parsed = JSON.parse(raw);
    orders = Array.isArray(parsed) ? parsed : [];
  } catch (_err) {
    orders = [];
  }
}

function saveOrders() {
  localStorage.setItem(getScopedStorageKey('simba_orders'), JSON.stringify(orders));
}

function renderOrders() {
  var list = document.getElementById('ordersList');
  if (!list) return;
  if (!orders.length) {
    list.innerHTML = '<div class="order-empty"><i class="fas fa-box-open" style="font-size:24px;color:var(--orange-light);"></i><p style="margin-top:8px;">No orders yet.</p></div>';
    return;
  }
  list.innerHTML = orders.map(function(o) {
    var items = (o.items || []).map(function(i) { return '<li>' + i.name + ' x' + i.qty + '</li>'; }).join('');
    return '<div class="order-card">'
      + '<h4>' + o.id + '</h4>'
      + '<div class="order-meta"><strong>Branch:</strong> ' + o.branch + '<br><strong>Status:</strong> ' + o.status + '<br><strong>Total:</strong> ' + fmt(o.total) + '<br><strong>Date:</strong> ' + o.date + '</div>'
      + '<div class="order-items"><strong>Products:</strong><ul class="order-items-list">' + items + '</ul></div>'
      + '</div>';
  }).join('');
}

function openOrdersPanel() {
  loadSavedOrders();
  renderOrders();
  document.getElementById('ordersModal').classList.add('open');
}

function closeOrdersPanel() {
  document.getElementById('ordersModal').classList.remove('open');
}

// ===== ACCOUNT MANAGEMENT =====
function openAccountPanel() {
  updateAccountPanel();
  document.getElementById('accountModal').classList.add('open');
}

function closeAccountPanel() {
  document.getElementById('accountModal').classList.remove('open');
}

function goToSignInFromAccount() {
  closeAccountPanel();
  document.getElementById('signInModal').classList.add('open');
}

function updateAccountPanel() {
  var signedIn = !!currentUser;
  document.getElementById('accountSignedOut').style.display = signedIn ? 'none' : 'block';
  document.getElementById('accountSignedIn').style.display = signedIn ? 'block' : 'none';
  var accountBtn = document.getElementById('accountBtn');
  if (accountBtn) {
    accountBtn.title = signedIn ? ('Account: ' + (currentUser.name || 'User')) : 'Account';
  }
  if (!signedIn) {
    return;
  }
  document.getElementById('accountName').textContent = currentUser.name || 'Customer';
  document.getElementById('accountEmail').textContent = currentUser.email || 'Not provided';
  document.getElementById('accountPhone').textContent = currentUser.phone || 'Not provided';
}

// ===== AUTHENTICATION =====
var currentUser = null;
var authInstance = null;
var googleProvider = null;
var authInitialized = false;

var firebaseConfig = (typeof window !== 'undefined' && window.FIREBASE_CONFIG) ? window.FIREBASE_CONFIG : {
  apiKey: 'YOUR_FIREBASE_API_KEY',
  authDomain: 'YOUR_FIREBASE_AUTH_DOMAIN',
  projectId: 'YOUR_FIREBASE_PROJECT_ID',
  appId: 'YOUR_FIREBASE_APP_ID'
};

function isFirebaseConfigured() {
  return firebaseConfig.apiKey !== 'YOUR_FIREBASE_API_KEY'
    && firebaseConfig.authDomain !== 'YOUR_FIREBASE_AUTH_DOMAIN'
    && firebaseConfig.projectId !== 'YOUR_FIREBASE_PROJECT_ID'
    && firebaseConfig.appId !== 'YOUR_FIREBASE_APP_ID';
}

function getAuthErrorMessage(error) {
  var code = (error && error.code) ? error.code : '';
  var message = (error && error.message) ? String(error.message) : '';
  var errorMap = {
    'auth/invalid-email': 'authInvalidEmail',
    'auth/user-not-found': 'authUserNotFound',
    'auth/wrong-password': 'authWrongPassword',
    'auth/invalid-credential': 'authInvalidCredential',
    'auth/email-already-in-use': 'authEmailInUse',
    'auth/weak-password': 'authWeakPassword',
    'auth/operation-not-allowed': 'authOperationNotAllowed',
    'auth/invalid-api-key': 'authInvalidApiKey',
    'auth/app-not-authorized': 'authAppNotAuthorized',
    'auth/unauthorized-domain': 'authUnauthorizedDomain',
    'auth/popup-closed-by-user': 'authPopupClosed',
    'auth/popup-blocked': 'authPopupBlocked',
    'auth/network-request-failed': 'authNetworkError',
    'auth/too-many-requests': 'authTooManyRequests'
  };
  var mapped = errorMap[code];
  if (mapped) {
    return t(mapped);
  }
  if (message.indexOf('CONFIGURATION_NOT_FOUND') !== -1) {
    return t('authConfigurationNotFound');
  }
  if (code) {
    return t('authGenericError') + ' (' + code + ')';
  }
  return t('authGenericError');
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function getScopedStorageKey(baseKey) {
  if (currentUser && currentUser.email) {
    return baseKey + '_' + String(currentUser.email).toLowerCase();
  }
  return baseKey + '_guest';
}

function proceedToCheckoutAfterAuth() {
  closeSignIn();
  closeSignUp();
  document.getElementById('checkoutModal').classList.add('open');
  document.getElementById('advancePaymentScreen').style.display = 'block';
  document.getElementById('checkoutForm').style.display = 'none';
  document.getElementById('successScr').classList.remove('show');
  showAdvancePaymentDetails();
}

function ensureAuthReady() {
  if (typeof firebase === 'undefined') {
    showToast(t('authSdkMissing'));
    return false;
  }
  if (!isFirebaseConfigured()) {
    showToast(t('authNotConfigured'));
    return false;
  }
  if (!authInitialized || !authInstance) {
    showToast(t('authGenericError'));
    return false;
  }
  return true;
}

function ensureUserSignedIn() {
  if (currentUser) {
    return true;
  }
  document.getElementById('checkoutModal').classList.remove('open');
  document.getElementById('signInModal').classList.add('open');
  showToast(t('continueCheckout'));
  return false;
}

function initAuth() {
  if (typeof firebase === 'undefined') {
    console.error('Firebase SDK missing: unable to initialize auth.');
    return;
  }
  if (!isFirebaseConfigured()) {
    console.error('Firebase config missing. Set window.FIREBASE_CONFIG or edit firebaseConfig placeholders.');
    return;
  }
  if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
  }
  authInstance = firebase.auth();
  googleProvider = new firebase.auth.GoogleAuthProvider();
  authInstance.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(function(err) {
    console.error('Failed to set auth persistence:', err);
    showToast(getAuthErrorMessage(err));
  });
  authInstance.onAuthStateChanged(function(user) {
    if (user) {
      currentUser = {
        uid: user.uid || '',
        name: user.displayName || ((user.email || '').split('@')[0] || 'Customer'),
        email: user.email || '',
        phone: user.phoneNumber || ''
      };
      user.getIdToken().then(function(token) {
        localStorage.setItem('authToken', token);
      }).catch(function() {});
    } else {
      currentUser = null;
      localStorage.removeItem('authToken');
    }
    loadWishlist();
    loadSavedOrders();
    render();
    updateAccountPanel();
  });
  authInitialized = true;
}

function openCheckout() {
  if (!ensureUserSignedIn()) {
    return;
  }
  document.getElementById('checkoutModal').classList.add('open');
  var selectedBranch = document.getElementById('cartBranch').value || document.getElementById('mainBranch').value || '';
  if (selectedBranch) {
    document.getElementById('checkoutBranchSelect').value = selectedBranch;
  }
  document.getElementById('advancePaymentScreen').style.display = 'block';
  document.getElementById('checkoutForm').style.display = 'none';
  document.getElementById('successScr').classList.remove('show');
  syncPickupTimeLabel();
  showAdvancePaymentDetails();
}

function closeCheckout() { document.getElementById('checkoutModal').classList.remove('open'); }

function syncPickupTimeLabel() {
  var pickupEl = document.getElementById('checkoutPickupTime');
  var labelEl = document.getElementById('cartPickupTime');
  if (!pickupEl || !labelEl) return;
  labelEl.textContent = pickupEl.value || 'Choose at checkout';
}

function toggleToSignUp() {
  document.getElementById('signInModal').classList.remove('open');
  document.getElementById('signUpModal').classList.add('open');
}

function toggleToSignIn() {
  document.getElementById('signUpModal').classList.remove('open');
  document.getElementById('signInModal').classList.add('open');
}

function closeSignIn() { document.getElementById('signInModal').classList.remove('open'); }
function closeSignUp() { document.getElementById('signUpModal').classList.remove('open'); }

async function signIn() {
  if (!ensureAuthReady()) {
    return;
  }
  var email = document.getElementById('signInEmail').value.trim();
  var password = document.getElementById('signInPassword').value;
  if (!email || !password) {
    showToast(t('enterEmailPassword'));
    return;
  }
  if (!isValidEmail(email)) {
    showToast(t('authInvalidEmail'));
    return;
  }
  try {
    var result = await authInstance.signInWithEmailAndPassword(email, password);
    var user = result.user;
    currentUser = { uid: user.uid || '', email: user.email || email, name: user.displayName || email.split('@')[0], phone: user.phoneNumber || '' };
    document.getElementById('signInEmail').value = '';
    document.getElementById('signInPassword').value = '';
    proceedToCheckoutAfterAuth();
    updateAccountPanel();
    showToast(t('welcomeBack') + ' ' + currentUser.name + '!');
  } catch (err) {
    showToast(getAuthErrorMessage(err));
  }
}

async function signUp() {
  if (!ensureAuthReady()) {
    return;
  }
  var name = document.getElementById('signUpName').value.trim();
  var email = document.getElementById('signUpEmail').value.trim();
  var phone = document.getElementById('signUpPhone').value.trim();
  var password = document.getElementById('signUpPassword').value;
  if (!name || !email || !phone || !password) {
    showToast(t('filledAllFields'));
    return;
  }
  if (!isValidEmail(email)) {
    showToast(t('authInvalidEmail'));
    return;
  }
  try {
    var result = await authInstance.createUserWithEmailAndPassword(email, password);
    if (result.user && name) {
      await result.user.updateProfile({ displayName: name });
    }
    currentUser = { uid: (result.user && result.user.uid) || '', name: name, email: email, phone: phone };
    document.getElementById('signUpName').value = '';
    document.getElementById('signUpEmail').value = '';
    document.getElementById('signUpPhone').value = '';
    document.getElementById('signUpPassword').value = '';
    proceedToCheckoutAfterAuth();
    updateAccountPanel();
    showToast(t('accountCreated') + ' ' + currentUser.name + '!');
  } catch (err) {
    showToast(getAuthErrorMessage(err));
  }
}

async function signInWithGoogle() {
  if (!ensureAuthReady()) {
    return;
  }
  try {
    var result = await authInstance.signInWithPopup(googleProvider);
    var user = result.user || {};
    currentUser = {
      uid: user.uid || '',
      name: user.displayName || ((user.email || '').split('@')[0] || 'Customer'),
      email: user.email || '',
      phone: user.phoneNumber || ''
    };
    proceedToCheckoutAfterAuth();
    updateAccountPanel();
    showToast(t('googleSignInSuccess'));
  } catch (err) {
    showToast(getAuthErrorMessage(err));
  }
}

async function forgotPassword() {
  if (!ensureAuthReady()) {
    return;
  }
  var email = document.getElementById('signInEmail').value.trim();
  if (!email) {
    var entered = window.prompt('Enter your account email to reset password:', '');
    email = (entered || '').trim();
    if (email) {
      document.getElementById('signInEmail').value = email;
    }
  }
  if (!email) {
    showToast(t('enterEmailForReset'));
    return;
  }
  if (!isValidEmail(email)) {
    showToast(t('authInvalidEmail'));
    return;
  }
  try {
    await authInstance.sendPasswordResetEmail(email);
    showToast(t('passwordResetSent'));
  } catch (err) {
    showToast(getAuthErrorMessage(err));
  }
}

async function logoutUser() {
  if (!authInstance) {
    currentUser = null;
    localStorage.removeItem('authToken');
    loadWishlist();
    loadSavedOrders();
    render();
    updateAccountPanel();
    closeAccountPanel();
    showToast('Logged out.');
    return;
  }
  try {
    await authInstance.signOut();
    currentUser = null;
    localStorage.removeItem('authToken');
    updateAccountPanel();
    closeAccountPanel();
    showToast('Logged out successfully.');
  } catch (err) {
    showToast(getAuthErrorMessage(err));
  }
}

// ===== PAYMENT & CHECKOUT =====
function selPay(el, type) {
  document.querySelectorAll('.pay-opt').forEach(function(p) { p.classList.remove('sel'); });
  el.classList.add('sel');
  currentCheckoutPay = type;
  document.getElementById('momoFields').style.display = type === 'momo' ? 'block' : 'none';
  document.getElementById('airtelFields').style.display = type === 'airtel' ? 'block' : 'none';
  document.getElementById('cardFields').style.display = (type === 'visa') ? 'block' : 'none';
}

function selAdvancePay(el, type) {
  document.querySelectorAll('#advancePaymentScreen .pay-opt').forEach(function(p) { p.classList.remove('sel'); });
  el.classList.add('sel');
  document.getElementById('advanceMomoFields').style.display = type === 'momo' ? 'block' : 'none';
  document.getElementById('advanceAirtelFields').style.display = type === 'airtel' ? 'block' : 'none';
  document.getElementById('advanceCardFields').style.display = (type === 'visa') ? 'block' : 'none';
}

function showAdvancePaymentDetails() {
  var total = cart.reduce(function(s, c) { return s + c.price * c.qty; }, 0);
  var advance = total * 0.1;
  var remaining = total - advance;
  document.getElementById('advanceTotalAmount').textContent = fmt(total);
  document.getElementById('advancePaymentAmount').textContent = fmt(advance);
  document.getElementById('remainingBalanceAmount').textContent = fmt(remaining);
}

function confirmAdvancePayment() {
  if (!ensureUserSignedIn()) {
    return;
  }
  var selectedMethod = document.querySelector('#advancePaymentScreen .pay-opt.sel');
  if (!selectedMethod) {
    showToast(t('selectPaymentMethodError'));
    return;
  }
  showToast(t('advancePaymentReceived'));
  setTimeout(function() {
    document.getElementById('advancePaymentScreen').style.display = 'none';
    document.getElementById('checkoutForm').style.display = 'block';
  }, 1500);
}

function cancelAdvancePayment() {
  document.getElementById('checkoutModal').classList.remove('open');
  document.getElementById('advancePaymentScreen').style.display = 'block';
  document.getElementById('checkoutForm').style.display = 'none';
  showToast(t('orderCancelled'));
}

function placeOrder() {
  if (!ensureUserSignedIn()) {
    return;
  }
  if (cart.length === 0) { showToast(t('cartEmptyError')); return; }
  if (!validateCheckoutForm()) {
    return;
  }
  var id = '#SIM-' + Math.floor(100000 + Math.random() * 900000);
  var selectedBranch = document.getElementById('checkoutBranchSelect').value.trim() || document.getElementById('cartBranch').value || document.getElementById('mainBranch').value || 'Not selected';
  var pickupTime = document.getElementById('checkoutPickupTime').value.trim();
  var orderTotal = cart.reduce(function(s, c) { return s + c.price * c.qty; }, 0);
  var orderItems = cart.map(function(c) {
    return { id: c.id, name: c.name, qty: c.qty, price: c.price };
  });
  orders.unshift({
    id: id,
    branch: selectedBranch,
    total: orderTotal,
    status: 'Preparing for pickup',
    date: new Date().toLocaleString(),
    pickupTime: pickupTime,
    items: orderItems
  });
  if (orders.length > 30) {
    orders = orders.slice(0, 30);
  }
  saveOrders();
  document.getElementById('orderId').textContent = id;
  document.getElementById('checkoutForm').style.display = 'none';
  document.getElementById('successScr').classList.add('show');
  document.getElementById('checkoutPickupTime').value = '';
  syncPickupTimeLabel();
  cart = []; updateCart();
}

function validateCheckoutForm() {
  var name = document.getElementById('checkoutName').value.trim();
  var phone = document.getElementById('checkoutPhone').value.trim();
  var email = document.getElementById('checkoutEmail').value.trim();
  var branch = document.getElementById('checkoutBranchSelect').value.trim();
  var pickupTime = document.getElementById('checkoutPickupTime').value.trim();
  if (name.length < 2) {
    showToast('Please enter your full name.');
    return false;
  }
  if (!/^[+\d][\d\s-]{7,}$/.test(phone)) {
    showToast('Please enter a valid phone number.');
    return false;
  }
  if (!isValidEmail(email)) {
    showToast(t('authInvalidEmail'));
    return false;
  }
  if (!branch) {
    showToast('Please select branch/pickup location.');
    return false;
  }
  if (!pickupTime) {
    showToast('Please select a pickup time.');
    return false;
  }
  if (currentCheckoutPay === 'momo') {
    var momo = document.getElementById('checkoutMomo').value.trim();
    if (!/^[+\d][\d\s-]{7,}$/.test(momo)) {
      showToast('Please enter a valid MTN MoMo number.');
      return false;
    }
  } else if (currentCheckoutPay === 'airtel') {
    var airtel = document.getElementById('checkoutAirtel').value.trim();
    if (!/^[+\d][\d\s-]{7,}$/.test(airtel)) {
      showToast('Please enter a valid Airtel Money number.');
      return false;
    }
  } else if (currentCheckoutPay === 'visa') {
    var cardNumber = document.getElementById('checkoutCardNumber').value.replace(/\s+/g, '');
    var expiry = document.getElementById('checkoutCardExpiry').value.trim();
    var cvv = document.getElementById('checkoutCardCvv').value.trim();
    if (!/^\d{12,19}$/.test(cardNumber)) {
      showToast('Please enter a valid card number.');
      return false;
    }
    if (!/^(0[1-9]|1[0-2])\/[0-9]{2}$/.test(expiry)) {
      showToast('Please enter card expiry as MM/YY.');
      return false;
    }
    if (!/^\d{3,4}$/.test(cvv)) {
      showToast('Please enter a valid CVV.');
      return false;
    }
  }
  return true;
}

function selectBranch(b) {
  document.getElementById('mainBranch').value = b;
  document.getElementById('cartBranch').value = b;
  updateCartSummary();
  showToast(t('branchSet') + ' ' + b + '!');
}
function changeBranch(b) {
  if (b) {
    document.getElementById('cartBranch').value = b;
    showToast(t('branchSet') + ' ' + b + '!');
  }
  updateCartSummary();
}

function showToast(msg) {
  var toast = document.getElementById('toast');
  document.getElementById('toastMsg').textContent = msg;
  toast.classList.add('show');
  setTimeout(function() { toast.classList.remove('show'); }, 2800);
}

// ===== MULTI-LANGUAGE SUPPORT =====
var currentLanguage = 'en';
var translations = {
  en: {
    home: 'Home', shop: 'Shop', selectBranch: 'Select Branch', allCategories: 'All Categories', search: 'Search for products...', browseAll: 'Browse All', categories: 'Categories', branches: 'Branches', about: 'About', nowOnline: 'Rwanda\'s #1 Online Supermarket', freshest: 'Fast Delivery', onlineSupermarket: 'Fresh Products & Easy Checkout', shopNow: 'Start Shopping', findBranch: 'Find Branch', phone: 'Phone Number', placeOrder: 'Place Order', continueShop: 'Continue Shopping', orderSuccess: 'Order Placed Successfully!', thanks: 'Thank you for shopping at Simba Supermarket!', orderConfirm: 'We\'ll send a confirmation to your phone shortly.', signIn: 'Sign In', signInReq: 'Sign In Required', continueCheckout: 'Please sign in or create an account to continue with checkout.', password: 'Password', createAccount: 'Create Account', newAccount: 'Create a new account to start shopping!', signUp: 'Create Account', advancePayment: 'Advance Payment (10%)', paymentSummary: 'Payment Summary', totalOrder: 'Total Order Value', advance: '💳 Advance Payment (10%)', remainingBalance: 'Remaining Balance (After Delivery)', payNow: 'Pay 10% now to confirm your order', payLater: 'Pay remaining balance on delivery or pickup', selectPaymentMethod: 'Select Payment Method', payAdvance: 'Pay Advance (10%)', cancel: 'Cancel', name: 'Full Name', email: 'Email Address', branch: 'Branch / Pickup Location', address: 'Delivery Address (if home delivery)', subtotal: 'Subtotal', total: 'Total', delivery: 'Delivery', deliveryDetails: 'Delivery Details', selectPayment: 'Payment Method', myCart: 'My Cart', selectBranchPickup: '📍 Select Branch for Pickup / Delivery', cartEmpty: 'Your cart is empty', addProducts: 'Add some products to get started!', noProductsFound: 'No products found', outOfStock: 'Out of stock', each: 'each', mtnMomo: 'MTN MoMo', airtelMoney: 'Airtel Money', visaMc: 'Visa / MC', bankTransfer: 'Bank Transfer', cashOnDelivery: 'Cash on Delivery', paypal: 'PayPal', momoNumber: 'MTN MoMo Number', airtelNumber: 'Airtel Money Number', cardNumber: 'Card Number', expiry: 'Expiry', cvv: 'CVV', dontHaveAccount: 'Don\'t have an account?', createOne: 'Create one', alreadyHaveAccount: 'Already have an account?', company: 'Company', aboutUs: 'About Us', blog: 'Blog', contactUs: 'Contact Us', careers: 'Careers', customer: 'Customer', myAccount: 'My Account', trackOrder: 'Track Order', returns: 'Returns', faq: 'FAQ', privacyPolicy: 'Privacy Policy', footer_branches: 'Branches', copyrightNotice: '© 2025 Simba Supermarket Rwanda. All Rights Reserved.', weAccept: 'We accept:', openNow: 'Open Now', stayInLoop: 'Stay in the Loop!', exclusiveDeals: 'Exclusive deals, new arrivals, and special offers from all Simba branches.', enterEmail: 'Enter your email address...', subscribe: 'Subscribe', sort: 'Sort: Default', priceLowToHigh: 'Price: Low to High', priceHighToLow: 'Price: High to Low', nameAz: 'Name: A–Z', loadMore: 'Load More', shopByCategory: 'Shop by Category', ourProducts: 'Our Products', ourBranches: 'Our Branches', findUsAcross: 'Find us across Kigali', roaromeDeals: '🦁 Roar-some Deals Every Day!', subscribeExclusive: 'Subscribe to our newsletter and get exclusive offers from all Simba branches', getDeals: 'Get Deals', chooseYourBranch: 'Choose Your Branch', selectNearest: 'Select the nearest Simba location', cat_all: 'All Products', cat_groceries: '🍱 Groceries', cat_beverages: '🍷 Beverages', cat_personalcare: '💄 Personal Care', cat_babycare: '👶 Baby Care', cat_household: '🧹 Household', cat_kitchen: '🍳 Kitchen & Appliances', cat_fresh: '🥕 Fresh Produce', cat_general: '🛒 General', feat_delivery: '45-Minute Delivery', feat_delivery_desc: 'Or pick up at nearest branch', feat_fresh: 'Fresh & Quality', feat_fresh_desc: 'Direct from our trusted suppliers', feat_payment: 'Easy Payment', feat_payment_desc: 'MoMo, Airtel Money, Card & Cash', feat_support: '24/7 Support', feat_support_desc: 'We\'re always here to help', proceedCheckout: 'Proceed to Checkout', secureCheckout: 'Secure Checkout', calculatedAtCheckout: 'Calculated at checkout', addedToCart: 'added to cart!', branchSet: 'Branch set to', filledAllFields: 'Please fill in all fields', selectPaymentMethod: 'Please select a payment method', advancePaymentReceived: 'Advance payment received! Proceeding to order details...', orderCancelled: 'Order cancelled', cartEmptyError: 'Your cart is empty!', welcomeBack: 'Welcome back,', accountCreated: 'Account created! Welcome', enterEmailPassword: 'Please enter email and password', pageTitle: 'Simba Supermarket - Rwanda\'s Online Supermarket', themeToggleTitle: 'Toggle dark/light mode', wishlist: 'Wishlist', account: 'Account', brandTagline: 'Rwanda\'s Supermarket', heroDesc: 'Get groceries, household essentials, and fresh produce from any Simba branch - delivered to your door in Kigali or pick up in minutes.', heroBulletDelivery: '45-min Delivery', heroBulletFresh: 'Fresh Products', heroBulletMomo: 'MoMo Payment', productsLabelTitle: 'Products', statFast: 'Fast', supportLabel: 'Support', cash: 'Cash', cart: 'Cart', topPromo: '🦁 Rwanda\'s #1 Supermarket — <strong>Get 25% OFF your first order!</strong> <a href="#" onclick="event.preventDefault();openCheckout()" style="font-weight:bold;">Order Now →</a>', inStock: 'In Stock', free: 'Free', productsLabel: 'products', selectPaymentMethodError: 'Please select a payment method', forgotPassword: 'Forgot password?', orContinueWith: 'Or continue with', continueGoogle: 'Continue with Google', enterEmailForReset: 'Enter your email first to reset password', passwordResetSent: 'Password reset email sent. Check your inbox.', googleSignInSuccess: 'Signed in with Google successfully', authNotConfigured: 'Auth is not configured yet. Add your Firebase credentials.', authSdkMissing: 'Authentication SDK failed to load. Check your internet connection.', authInvalidEmail: 'Please enter a valid email address.', authUserNotFound: 'No account found with this email.', authWrongPassword: 'Incorrect password. Try again.', authInvalidCredential: 'Invalid email or password.', authEmailInUse: 'An account with this email already exists.', authWeakPassword: 'Password is too weak. Use at least 6 characters.', authOperationNotAllowed: 'Email/password sign-in is disabled in Firebase. Enable it in Authentication > Sign-in method.', authInvalidApiKey: 'Invalid Firebase API key. Check your firebase-config.js values.', authAppNotAuthorized: 'This app is not authorized in Firebase for this project.', authUnauthorizedDomain: 'This domain is not authorized. Add it in Firebase Authentication > Settings > Authorized domains.', authConfigurationNotFound: 'Firebase Auth is not initialized for this project. In Firebase Console, open Authentication and click Get started.', authPopupClosed: 'Google sign-in was closed before completion.', authPopupBlocked: 'Popup blocked. Allow popups and try again.', authNetworkError: 'Network error. Please check your internet connection.', authTooManyRequests: 'Too many attempts. Please wait and try again.', authGenericError: 'Authentication failed. Please try again.', aiSearchPlaceholder: 'Ask AI: Do you have fresh milk?', askAi: 'Ask AI', clearAiSearch: 'Clear AI Search', aiHelperText: 'Try: "I need something for breakfast" or "Show affordable fresh juice".', aiEnterPrompt: 'Please enter a message for AI search.', aiSearching: 'AI is finding the best products for you...', aiFoundFallback: 'I found {count} matching products.', aiFallbackPrefix: 'Smart local search mode:', aiErrorFallback: 'AI was temporarily unavailable, showing closest matches from your catalog.'
  },
  fr: {
    home: 'Accueil', shop: 'Boutique', selectBranch: 'Sélectionner une succursale', allCategories: 'Toutes les catégories', search: 'Rechercher des produits...', browseAll: 'Parcourir tout', categories: 'Catégories', branches: 'Succursales', about: 'À propos', nowOnline: '#1 Supermarché en ligne du Rwanda', freshest: 'Livraison rapide', onlineSupermarket: 'Produits frais & Paiement facile', shopNow: 'Commencer à acheter', findBranch: 'Trouver une succursale', phone: 'Numéro de téléphone', placeOrder: 'Passer la commande', continueShop: 'Continuer vos achats', orderSuccess: 'Commande placée avec succès!', thanks: 'Merci de faire vos achats chez Simba Supermarket!', orderConfirm: 'Nous vous enverrons une confirmation par téléphone sous peu.', signIn: 'Se connecter', signInReq: 'Connexion requise', continueCheckout: 'Veuillez vous connecter ou créer un compte pour continuer avec le paiement.', password: 'Mot de passe', createAccount: 'Créer un compte', newAccount: 'Créez un nouveau compte pour commencer vos achats!', signUp: 'Créer un compte', advancePayment: 'Paiement anticipé (10%)', paymentSummary: 'Résumé des paiements', totalOrder: 'Valeur totale de la commande', advance: '💳 Paiement anticipé (10%)', remainingBalance: 'Solde restant (après livraison)', payNow: 'Payez 10% maintenant pour confirmer votre commande', payLater: 'Payez le solde à la livraison ou au retrait', selectPaymentMethod: 'Sélectionner le mode de paiement', payAdvance: 'Payer l\'acompte (10%)', cancel: 'Annuler', name: 'Nom complet', email: 'Adresse e-mail', branch: 'Succursale / Lieu de retrait', address: 'Adresse de livraison (si livraison à domicile)', subtotal: 'Sous-total', total: 'Total', delivery: 'Livraison', deliveryDetails: 'Détails de livraison', selectPayment: 'Mode de paiement', myCart: 'Mon panier', selectBranchPickup: '📍 Sélectionner une succursale pour le retrait / la livraison', cartEmpty: 'Votre panier est vide', addProducts: 'Ajoutez des produits pour commencer!', noProductsFound: 'Aucun produit trouvé', outOfStock: 'Rupture de stock', each: 'chacun', mtnMomo: 'MTN MoMo', airtelMoney: 'Airtel Money', visaMc: 'Visa / MC', bankTransfer: 'Virement bancaire', cashOnDelivery: 'Paiement à la livraison', paypal: 'PayPal', momoNumber: 'Numéro MTN MoMo', airtelNumber: 'Numéro Airtel Money', cardNumber: 'Numéro de carte', expiry: 'Date d\'expiration', cvv: 'CVV', dontHaveAccount: 'Vous n\'avez pas de compte?', createOne: 'Créer un', alreadyHaveAccount: 'Vous avez déjà un compte?', company: 'Entreprise', aboutUs: 'À propos de nous', blog: 'Blog', contactUs: 'Nous contacter', careers: 'Carrières', customer: 'Client', myAccount: 'Mon compte', trackOrder: 'Suivre la commande', returns: 'Retours', faq: 'FAQ', privacyPolicy: 'Politique de confidentialité', footer_branches: 'Succursales', copyrightNotice: '© 2025 Simba Supermarket Rwanda. Tous droits réservés.', weAccept: 'Nous acceptons :', openNow: 'Ouvert maintenant', stayInLoop: 'Restez informé!', exclusiveDeals: 'Offres exclusives, nouveautés et promotions spéciales de toutes les succursales Simba.', enterEmail: 'Entrez votre adresse e-mail...', subscribe: 'S\'abonner', sort: 'Trier : Par défaut', priceLowToHigh: 'Prix : croissant', priceHighToLow: 'Prix : décroissant', nameAz: 'Nom : A–Z', loadMore: 'Charger plus', shopByCategory: 'Acheter par catégorie', ourProducts: 'Nos produits', ourBranches: 'Nos succursales', findUsAcross: 'Trouvez-nous à Kigali', roaromeDeals: '🦁 Offres exceptionnelles chaque jour!', subscribeExclusive: 'Abonnez-vous à notre newsletter et obtenez des offres exclusives de toutes les succursales Simba', getDeals: 'Obtenir les offres', chooseYourBranch: 'Choisissez votre succursale', selectNearest: 'Sélectionnez la succursale Simba la plus proche', cat_all: 'Tous les produits', cat_groceries: '🍱 Épicerie', cat_beverages: '🍷 Boissons', cat_personalcare: '💄 Soins personnels', cat_babycare: '👶 Soins bébé', cat_household: '🧹 Articles ménagers', cat_kitchen: '🍳 Cuisine & Appareils', cat_fresh: '🥕 Produits frais', cat_general: '🛒 Général', feat_delivery: 'Livraison en 45 minutes', feat_delivery_desc: 'Ou retrait à la succursale la plus proche', feat_fresh: 'Frais & Qualité', feat_fresh_desc: 'Directement de nos fournisseurs de confiance', feat_payment: 'Paiement facile', feat_payment_desc: 'MoMo, Airtel Money, Carte & Espèces', feat_support: 'Support 24/7', feat_support_desc: 'Nous sommes toujours là pour vous aider', proceedCheckout: 'Procéder au paiement', secureCheckout: 'Paiement sécurisé', calculatedAtCheckout: 'Calculé au paiement', addedToCart: 'ajouté au panier!', branchSet: 'Succursale définie à', filledAllFields: 'Veuillez remplir tous les champs', selectPaymentMethod: 'Veuillez sélectionner un mode de paiement', advancePaymentReceived: 'Paiement anticipé reçu ! Passage aux détails de la commande...', orderCancelled: 'Commande annulée', cartEmptyError: 'Votre panier est vide!', welcomeBack: 'Bienvenue,', accountCreated: 'Compte créé ! Bienvenue', enterEmailPassword: 'Veuillez entrer le e-mail et le mot de passe', pageTitle: 'Simba Supermarket - Supermarche en ligne du Rwanda', themeToggleTitle: 'Basculer mode sombre/clair', wishlist: 'Liste de souhaits', account: 'Compte', brandTagline: 'Le supermarche du Rwanda', heroDesc: 'Achetez epicerie, articles menagers et produits frais depuis n\'importe quelle succursale Simba, avec livraison a Kigali ou retrait rapide.', heroBulletDelivery: 'Livraison en 45 min', heroBulletFresh: 'Produits frais', heroBulletMomo: 'Paiement MoMo', productsLabelTitle: 'Produits', statFast: 'Rapide', supportLabel: 'Support', cash: 'Especes', cart: 'Panier', topPromo: '🦁 Supermarché n°1 du Rwanda — <strong>Profitez de 25% de réduction sur votre première commande !</strong> <a href="#" onclick="event.preventDefault();openCheckout()" style="font-weight:bold;">Commander maintenant →</a>', inStock: 'En stock', free: 'Gratuit', productsLabel: 'produits', selectPaymentMethodError: 'Veuillez sélectionner un mode de paiement', forgotPassword: 'Mot de passe oublie ?', orContinueWith: 'Ou continuer avec', continueGoogle: 'Continuer avec Google', enterEmailForReset: 'Entrez d\'abord votre e-mail pour reinitialiser le mot de passe', passwordResetSent: 'E-mail de reinitialisation envoye. Verifiez votre boite de reception.', googleSignInSuccess: 'Connexion Google reussie', authNotConfigured: 'L\'authentification n\'est pas configuree. Ajoutez vos identifiants Firebase.', authSdkMissing: 'Le module d\'authentification ne se charge pas. Verifiez votre connexion internet.', authInvalidEmail: 'Veuillez saisir une adresse e-mail valide.', authUserNotFound: 'Aucun compte trouve avec cet e-mail.', authWrongPassword: 'Mot de passe incorrect. Reessayez.', authInvalidCredential: 'E-mail ou mot de passe invalide.', authEmailInUse: 'Un compte avec cet e-mail existe deja.', authWeakPassword: 'Le mot de passe est trop faible. Utilisez au moins 6 caracteres.', authOperationNotAllowed: 'La connexion e-mail/mot de passe est desactivee dans Firebase. Activez-la dans Authentication > Sign-in method.', authInvalidApiKey: 'Cle API Firebase invalide. Verifiez les valeurs dans firebase-config.js.', authAppNotAuthorized: 'Cette application n\'est pas autorisee dans Firebase pour ce projet.', authUnauthorizedDomain: 'Ce domaine n\'est pas autorise. Ajoutez-le dans Firebase Authentication > Settings > Authorized domains.', authConfigurationNotFound: 'Firebase Auth n\'est pas initialise pour ce projet. Dans Firebase Console, ouvrez Authentication puis cliquez sur Get started.', authPopupClosed: 'La connexion Google a ete fermee avant la fin.', authPopupBlocked: 'Popup bloquee. Autorisez les popups puis reessayez.', authNetworkError: 'Erreur reseau. Verifiez votre connexion internet.', authTooManyRequests: 'Trop de tentatives. Veuillez patienter puis reessayer.', authGenericError: 'Echec de l\'authentification. Veuillez reessayer.', aiSearchPlaceholder: 'Demandez a l\'IA: Avez-vous du lait frais ?', askAi: 'Demander a l\'IA', clearAiSearch: 'Effacer la recherche IA', aiHelperText: 'Essayez: "J\'ai besoin de produits pour le petit-dejeuner" ou "Montre-moi des jus frais abordables".', aiEnterPrompt: 'Veuillez saisir un message pour la recherche IA.', aiSearching: 'L\'IA cherche les meilleurs produits pour vous...', aiFoundFallback: 'J\'ai trouve {count} produits correspondants.', aiFallbackPrefix: 'Mode de recherche locale intelligente :', aiErrorFallback: 'L\'IA est temporairement indisponible, voici les correspondances les plus proches de votre catalogue.'
  },
  rw: {
    home: 'Ahabanza', shop: 'Gura', selectBranch: 'Hitamo Hamwe', allCategories: 'Ibigo Byose', search: 'Shakisha Ibikinini...', browseAll: 'Reba Byose', categories: 'Ibigo', branches: 'Hamwe', about: 'Kubitegekeza', nowOnline: 'Simba #1 ya u-Rwanda Nkomoko', freshest: 'Ugutangira vuba', onlineSupermarket: 'Ibikinini Impambvu & Ibarufu Yoroshye', shopNow: 'Tangira Kugura', findBranch: 'Shakisha Hamwe', phone: 'Nimero y\'Imarimba', placeOrder: 'Ahora Ibikapu', continueShop: 'Komeza Kugura', orderSuccess: 'Ibikapu Byahitanywe!', thanks: 'Murakoze Kugura Kuri Simba Supermarket!', orderConfirm: 'Tuzakuganira Inyamvugo Ku Marimba.', signIn: 'Injira', signInReq: 'Injira Bikenewe', continueCheckout: 'Injira cyangwa Uzure Konti.', password: 'Ijambo Ry\'Ibinga', createAccount: 'Uzura Konti', newAccount: 'Uzura Konti Nzira Gushika!', signUp: 'Uzura Konti', advancePayment: 'Ibarufu Ryambere (10%)', paymentSummary: 'Icyiciro cy\'Ibarufu', totalOrder: 'Icyiciro Cyose', advance: '💳 Ibarufu Ryambere (10%)', remainingBalance: 'Icyiciro Kirekire (Nyuma y\'Ugutangira)', payNow: 'Raba 10% Ubu Kugira ngo Mukumire Ibikapu', payLater: 'Raba Icyiciro Kirekire ku Gushakira cyangwa ku Muhanda', selectPaymentMethod: 'Hitamo Inzira y\'Ibarufu', payAdvance: 'Raba Ibarufu Ryambere (10%)', cancel: 'Hunga', name: 'Izina Ryishatu', email: 'Imeli', branch: 'Hamwe / Ahantu', address: 'Aderesi y\'Ugutangira (niba ugutangira i Rugo)', subtotal: 'Icyiciro Cyigice', total: 'Icyiciro Cyose', delivery: 'Ugutangira', deliveryDetails: 'Ibisobanuro by\'Ugutangira', selectPayment: 'Inzira y\'Ibarufu', myCart: 'Ibikapu byanjye', selectBranchPickup: '📍 Hitamo Hamwe Kugira Gushakira / Ugutangira', cartEmpty: 'Ibikapu byanjye nta bikini bihari', addProducts: 'Ongerageza Ibikinini Kugira ngo Tangira!', noProductsFound: 'Nta bikinini Byayeyo', outOfStock: 'Ntibigamije', each: 'Ubwiyunge', mtnMomo: 'MTN MoMo', airtelMoney: 'Airtel Money', visaMc: 'Visa / MC', bankTransfer: 'Uko Banki', cashOnDelivery: 'Ibarufu ku Gushakira', paypal: 'PayPal', momoNumber: 'Nimero MTN MoMo', airtelNumber: 'Nimero Airtel Money', cardNumber: 'Nimero y\'Ikarutu', expiry: 'Agapfo', cvv: 'CVV', dontHaveAccount: 'Ntamakonte?', createOne: 'Uzura', alreadyHaveAccount: 'Urafite Akonte?', company: 'Isosiyete', aboutUs: 'Kubitegekeza', blog: 'Blog', contactUs: 'Kubihuza', careers: 'Akazi', customer: 'Umushitsi', myAccount: 'Akonte Yanjye', trackOrder: 'Suva Ibikapu', returns: 'Igarukezo', faq: 'Ibibazo Bijyanye', privacyPolicy: 'Politiki y\'Ubwiyunge', footer_branches: 'Hamwe', copyrightNotice: '© 2025 Simba Supermarket Rwanda. Imikorere Yose Iheze.', weAccept: 'Twikiriza:', openNow: 'Nkuko Shyira', stayInLoop: 'Manageneza mu Mahoro!', exclusiveDeals: 'Ibikinini Ryambere, Ibyo Bishya, n\'Ingiro Zeruwe z\'Ibigo Byose bya Simba.', enterEmail: 'Injiza Imeli Yawe...', subscribe: 'Andika', sort: 'Gatura: Ibikoreshwa', priceLowToHigh: 'Idipugi: Hepfo ubwiyunge', priceHighToLow: 'Idipugi: Hepfo kuri Hejuru', nameAz: 'Izina: A–Z', loadMore: 'Kuyota Ubwiyunge', shopByCategory: 'Gura ku Ibigo', ourProducts: 'Ibikinini Byatuje', ourBranches: 'Hamwe Zituje', findUsAcross: 'Dushaka mu Kigali', roaromeDeals: '🦁 Ingiro Zeruwe Ubwumvikire!', subscribeExclusive: 'Andika ku Nyigira Zituje no Urubura Ingiro Ryambere z\'Ibigo Byose bya Simba', getDeals: 'Urubura Ingiro', chooseYourBranch: 'Hitamo Hamwe Yawe', selectNearest: 'Hitamo Hamwe y\'Esimba y\'Ubwiyunge', cat_all: 'Ibikinini Byose', cat_groceries: '🍱 Ibikenewe', cat_beverages: '🍷 Inzira', cat_personalcare: '💄 Ubwiyunge bw\'Ubwiyunge', cat_babycare: '👶 Ubwiyunge bw\'Umwana', cat_household: '🧹 Ibikenewe by\'Urugo', cat_kitchen: '🍳 Kubyumva & Ibikoresho', cat_fresh: '🥕 Ibikinini Impambvu', cat_general: '🛒 Bya Rusange', feat_delivery: 'Ugutangira mu Minuta 45', feat_delivery_desc: 'Cyangwa Gushakira ku Hamwe y\'Ubwiyunge', feat_fresh: 'Impambvu & Ubwiyunge', feat_fresh_desc: 'Neza Kuva ku Bazashingize Batuje', feat_payment: 'Ibarufu Yoroshye', feat_payment_desc: 'MoMo, Airtel Money, Ikarutu & Amafaranga', feat_support: 'Inzira 24/7', feat_support_desc: 'Turi Hano Kugira Gutekereza', proceedCheckout: 'Komeza Kuri Ibarufu', secureCheckout: 'Ibarufu Iyigitira', calculatedAtCheckout: 'Ibirimo ku Ibarufu', addedToCart: 'byongeywe mu Bikapu!', branchSet: 'Hamwe Yashyiriwe kuri', filledAllFields: 'Tuzuza Indi Yanditso', selectPaymentMethod: 'Tukamahitamo Inzira y\'Ibarufu', advancePaymentReceived: 'Ibarufu Ryambere Ryakiriwe! Kuja ku Bisobanuro by\'Ibikapu...', orderCancelled: 'Ibikapu Byavuzwe', cartEmptyError: 'Ibikapu byanjye nta bikini bihari!', welcomeBack: 'Murakaza Neza,', accountCreated: 'Akonte Yasozwe! Murakaza Neza', enterEmailPassword: 'Tuzuza Imeli n\'Ijambo Ry\'Ibinga', pageTitle: 'Simba Supermarket - Isoko ryo kuri interineti mu Rwanda', themeToggleTitle: 'Hindura hagati y\'umucyo n\'umwijima', wishlist: 'Ibyifuzo', account: 'Konti', brandTagline: 'Supermarket y\'u Rwanda', heroDesc: 'Gura ibiribwa, ibikenerwa mu rugo n\'imboga n\'imbuto bishya ku mashami ya Simba, bitangwe i Kigali cyangwa ubifate byihuse.', heroBulletDelivery: 'Gutanga mu minota 45', heroBulletFresh: 'Ibicuruzwa bishya', heroBulletMomo: 'Kwishyura na MoMo', productsLabelTitle: 'Ibicuruzwa', statFast: 'Byihuse', supportLabel: 'Ubufasha', cash: 'Amafaranga', cart: 'Ikarita', topPromo: '🦁 Supermarket ya mbere mu Rwanda — <strong>Bona kugabanyirizwa 25% ku itegeko rya mbere!</strong> <a href="#" onclick="event.preventDefault();openCheckout()" style="font-weight:bold;">Tegeka nonaha →</a>', inStock: 'Birahari', free: 'Ubuntu', productsLabel: 'ibicuruzwa', selectPaymentMethodError: 'Nyamuneka hitamo uburyo bwo kwishyura', forgotPassword: 'Wibagiwe ijambo ry\'ibinga?', orContinueWith: 'Cyangwa komeza ukoresheje', continueGoogle: 'Komeza ukoresheje Google', enterEmailForReset: 'Banza wandike imeyili kugira ngo usubize ijambo ry\'ibinga', passwordResetSent: 'Ubutumwa bwo gusubiza ijambo ry\'ibinga bwoherejwe. Reba imeyili yawe.', googleSignInSuccess: 'Winjiye ukoresheje Google neza', authNotConfigured: 'Uburyo bwo kwinjira ntiburashyirwaho. Ongeramo amakuru ya Firebase.', authSdkMissing: 'Serivisi yo kwinjira yanze gufunguka. Reba internet yawe.', authInvalidEmail: 'Andika imeyili iboneye.', authUserNotFound: 'Nta konti ibonetse kuri iyi meyili.', authWrongPassword: 'Ijambo ry\'ibinga si ryo. Ongera ugerageze.', authInvalidCredential: 'Imeyili cyangwa ijambo ry\'ibinga si byo.', authEmailInUse: 'Iyi meyili isanzwe ifite konti.', authWeakPassword: 'Ijambo ry\'ibinga riroroshye cyane. Koresha nibura inyuguti 6.', authOperationNotAllowed: 'Kwinjira ukoresheje imeyili n\'ijambo ry\'ibinga byahagaritswe muri Firebase. Bifungure muri Authentication > Sign-in method.', authInvalidApiKey: 'Firebase API key si yo. Reba ibiri muri firebase-config.js.', authAppNotAuthorized: 'Iyi app ntiyemerewe muri Firebase kuri uyu mushinga.', authUnauthorizedDomain: 'Iyi domain ntiyemerewe. Yongeremo muri Firebase Authentication > Settings > Authorized domains.', authConfigurationNotFound: 'Firebase Auth ntiratangizwa kuri uyu mushinga. Fungura Authentication muri Firebase Console hanyuma ukande Get started.', authPopupClosed: 'Google sign-in yafunzwe itararangira.', authPopupBlocked: 'Popup yabujijwe. Emerera popups wongere ugerageze.', authNetworkError: 'Habaye ikibazo cya internet. Ongera ugenzure umurongo wawe.', authTooManyRequests: 'Wagerageje inshuro nyinshi. Tegereza gato wongere.', authGenericError: 'Kwinjira byanze. Ongera ugerageze.', aiSearchPlaceholder: 'Baza AI: Hari amata mashya mufite?', askAi: 'Baza AI', clearAiSearch: 'Hanagura AI Search', aiHelperText: 'Gerageza: "Nkeneye ibya breakfast" cyangwa "Nyereka umutobe mushya uhendutse".', aiEnterPrompt: 'Nyamuneka andika ubutumwa bwo gushakisha na AI.', aiSearching: 'AI iri kugushakira ibicuruzwa byiza...', aiFoundFallback: 'Nabonye ibicuruzwa {count} bihuye n\'ibyo wasabye.', aiFallbackPrefix: 'Uburyo bwo gushakisha bw\'imbere mu bubiko:', aiErrorFallback: 'AI ntiri kuboneka ubu, erekana ibicuruzwa bihuye cyane muri catalog yawe.'
  }
};

function changeLanguage(lang) {
  currentLanguage = lang;
  localStorage.setItem('selectedLanguage', lang);
  translatePage();
  render();
  updateCart();
}

function t(key) {
  return (translations[currentLanguage] && translations[currentLanguage][key]) ? translations[currentLanguage][key] : key;
}

function translatePage() {
  document.querySelectorAll('[data-i18n]').forEach(function(el) {
    var key = el.getAttribute('data-i18n');
    if (translations[currentLanguage][key]) {
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
        el.placeholder = translations[currentLanguage][key];
      } else {
        el.textContent = translations[currentLanguage][key];
      }
    }
  });
  document.querySelectorAll('[data-i18n-html]').forEach(function(el) {
    var key = el.getAttribute('data-i18n-html');
    if (translations[currentLanguage][key]) {
      el.innerHTML = translations[currentLanguage][key];
    }
  });
  document.querySelectorAll('[data-i18n-attr]').forEach(function(el) {
    var rule = el.getAttribute('data-i18n-attr');
    var parts = rule.split(':');
    var attr = (parts.length > 1) ? parts[0] : 'placeholder';
    var key = (parts.length > 1) ? parts.slice(1).join(':') : rule;
    if (translations[currentLanguage][key]) {
      el.setAttribute(attr, translations[currentLanguage][key]);
    }
  });
  if (translations[currentLanguage].pageTitle) {
    document.title = translations[currentLanguage].pageTitle;
  }
  var html = document.documentElement;
  html.setAttribute('lang', currentLanguage === 'rw' ? 'rw' : currentLanguage);
}

function toggleTheme() {
  var html = document.documentElement;
  var body = document.body;
  var isDark = html.getAttribute('data-theme') === 'dark';
  var nextTheme = isDark ? 'light' : 'dark';
  html.setAttribute('data-theme', nextTheme);
  body.setAttribute('data-theme', nextTheme);
  var toggle = document.getElementById('themeToggle');
  var icon = toggle.querySelector('i');
  icon.className = isDark ? 'fas fa-moon' : 'fas fa-sun';
  localStorage.setItem('theme', nextTheme);
}

function initLanguageAndTheme() {
  var savedLang = localStorage.getItem('selectedLanguage') || 'en';
  var savedTheme = localStorage.getItem('theme') || 'light';
  currentLanguage = savedLang;
  document.getElementById('langSelector').value = savedLang;
  document.documentElement.setAttribute('data-theme', savedTheme);
  document.body.setAttribute('data-theme', savedTheme);
  var toggle = document.getElementById('themeToggle');
  var icon = toggle.querySelector('i');
  icon.className = savedTheme === 'dark' ? 'fas fa-sun' : 'fas fa-moon';
  updateAccountPanel();
  initAuth();
  loadSavedOrders();
  loadWishlist();
  var signInEmailEl = document.getElementById('signInEmail');
  var signInPasswordEl = document.getElementById('signInPassword');
  if (signInEmailEl) {
    signInEmailEl.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        signIn();
      }
    });
  }
  if (signInPasswordEl) {
    signInPasswordEl.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        signIn();
      }
    });
  }
  var aiInput = document.getElementById('aiSearchInput');
  if (aiInput) {
    aiInput.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        runConversationalSearch();
      }
    });
  }
  translatePage();
}

// ===== INITIALIZATION =====
applyFilters();
initLanguageAndTheme();
