// Minimal DOM/Canvas mock so the real game modules (which touch window/document/
// canvas) can be booted and driven inside Node's test runner — no browser needed.

function makeCtx() {
  const grad = () => ({ addColorStop() {} });
  const target = {
    canvas: { width: 1280, height: 720 },
    createLinearGradient: grad,
    createRadialGradient: grad,
    measureText: () => ({ width: 10 }),
  };
  return new Proxy(target, {
    get(t, p) { return p in t ? t[p] : () => {}; },
    set(t, p, v) { t[p] = v; return true; },
  });
}

function makeEl(id) {
  return {
    id, _l: {}, children: [], style: {}, dataset: {},
    value: "", disabled: false, tagName: "DIV",
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, f) { f ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); },
    },
    _text: "", get textContent() { return this._text; }, set textContent(v) { this._text = v; },
    _html: "", get innerHTML() { return this._html; }, set innerHTML(v) { this._html = v; if (v === "") this.children = []; },
    blur() {}, focus() {},
    addEventListener(type, fn) { (this._l[type] ||= []).push(fn); },
    appendChild(c) { this.children.push(c); return c; },
    querySelector() { return makeEl("q"); },
    getContext() { return makeCtx(); },
    width: 1280, height: 720,
    dispatch(type, ev = {}) {
      ev.stopPropagation ||= () => {}; ev.preventDefault ||= () => {};
      (this._l[type] || []).forEach((fn) => fn(ev));
    },
  };
}

export function setupDom() {
  let now = 1000;
  const registry = {};
  const el = (id) => {
    if (!registry[id]) {
      registry[id] = makeEl(id);
      if (id === "inventory") registry[id].classList.add("hidden"); // mirror HTML
    }
    return registry[id];
  };

  const winListeners = {};
  global.window = {
    innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
  };
  global.devicePixelRatio = 1;
  global.addEventListener = global.window.addEventListener;
  global.performance = { now: () => now };
  const _ls = new Map();
  global.localStorage = {
    getItem: (k) => (_ls.has(k) ? _ls.get(k) : null),
    setItem: (k, v) => _ls.set(k, String(v)),
    removeItem: (k) => _ls.delete(k),
  };
  // no network in tests: login falls back to the offline path (game still starts)
  global.fetch = () => Promise.reject(new Error("offline-test"));

  const rafQ = [];
  global.requestAnimationFrame = (cb) => { rafQ.push(cb); return rafQ.length; };
  global.document = {
    getElementById: el,
    createElement: () => makeEl("dyn"),
    addEventListener() {},
    body: makeEl("body"),
  };

  const dispatchWin = (type, ev = {}) => {
    ev.stopPropagation ||= () => {}; ev.preventDefault ||= () => {};
    (winListeners[type] || []).forEach((fn) => fn(ev));
  };
  const flush = (frames) => {
    for (let f = 0; f < frames; f++) {
      const q = rafQ.splice(0, rafQ.length);
      now += 16;
      for (const cb of q) cb(now);
    }
  };

  return { el, dispatchWin, flush };
}
