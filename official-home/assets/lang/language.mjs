export function publicShopPage() {
  return window.self === window.top && location.hostname === "archivepilates.imweb.me"
    && ["/", "/index", "/15", "/16", "/17", "/18", "/44", "/45", "/46", "/47", "/shop_view"]
      .includes(location.pathname.replace(/\/+$/, "") || "/")
    && !new URLSearchParams(location.search).has("mode");
}

// Built as a classic script: Imweb and the main site share a single, local dictionary.
export function installLanguages(copy, styles, isPublicShopPage) {
  const root = document.documentElement;
  const shop = location.hostname === "archivepilates.imweb.me";
  if (window.top !== window.self || root.hasAttribute("data-ap-language")) return;
  if (shop) {
    if (!isPublicShopPage()) return;
  } else if (location.hostname !== "archivepilates.com" && location.hostname !== "archive-pilates-home.web.app") return;

  const key = "ap.language.v1";
  const languages = ["ko", "ja", "en"];
  const browser = (navigator.languages?.[0] || navigator.language || "ko").split(/[-_]/)[0].toLowerCase();
  const automatic = languages.includes(browser) ? browser : "en";
  // Accept old links, but emit only valid IDs: Imweb treats menu hashes as CSS selectors.
  const languageFragment = /^#ap-lang[=-](ko|ja|en|auto)$/;
  const incoming = location.hash.match(languageFragment)?.[1];
  let preference = "auto";
  try {
    const saved = localStorage.getItem(key);
    if (languages.includes(saved)) preference = saved;
  } catch { /* Browsing without storage still works. */ }
  function remember(choice) {
    preference = choice;
    try { localStorage.setItem(key, choice); } catch { /* current page only */ }
  }
  if (incoming) {
    remember(incoming);
    try { history.replaceState(history.state, "", location.pathname + location.search); } catch { /* keep fragment */ }
  }

  const originals = new WeakMap();
  const excluded = [
    "script", "noscript", "style", "template", "textarea", "input", "iframe", "svg", "code",
    "[contenteditable]", "[translate=no]", ".notranslate", ".ap-language", ".nav-en", ".ap-nav-en",
    ".modal", "[role=dialog]", ".fr-box", ".fr-element", ".review_txt", ".review_content",
    ".shop_view_review", ".shop_view_qna", ".ap-video-sales__quote", "blockquote",
    "#shop_cart", ".order_wrap", ".shop_payment", ".shop-option", ".goods_select",
    ".option_section", ".option_wrap", ".member_profile", ".apc-account", ".profile-area",
    "form:not(.apvd-filters, .ap-knitido-filters)", "select:not(.apvd-field select, .ap-knitido-filters select)", "option:not([value])"
  ].join(",");
  const area = "#doz_header_wrap, #mobile_slide_menu_wrap, #archive-pilates-mobile-online-subnav, .section_wrap, main, footer, .apc-grid";
  const controls = [];
  let lang;
  let explicit = !!incoming || preference !== "auto";

  function translated(source, node) {
    if (lang === "ko") return source;
    const word = source.trim().replace(/\s+/g, " ");
    const index = lang === "ja" ? 0 : 1;
    const label = word === "강사레슨" && node.parentElement?.closest(".ap-shop-nav-link, .site-header .nav-links")
      ? "강사레슨 메뉴" : word;
    let replacement = Object.hasOwn(copy, label) && copy[label][index];
    if (!replacement && shop) {
      const count = word.match(/^(\d+)편\s*\/\s*(\d+)편$/);
      if (count) replacement = count[1] + " / " + count[2] + (lang === "ja" ? "本" : " videos");
      const total = word.match(/^(\d+)개 상품$/);
      if (total) replacement = total[1] + (lang === "ja" ? "点" : " items");
      const info = word.match(/^(배민진|정은영) · (체어|캐딜락|리포머|바렐) · (\d+)분(?: (\d+)초)?( · 40일 시청)?$/);
      if (info) {
        const [, name, equipment, minutes, seconds, access] = info;
        const time = lang === "ja" ? minutes + "分" + (seconds ? seconds + "秒" : "")
          : minutes + " min" + (seconds ? " " + seconds + " sec" : "");
        replacement = [copy[name][index], copy[equipment][index], time].join(" · ")
          + (access ? (lang === "ja" ? " · 40日間視聴可能" : " · 40 days of access") : "");
      }
      const price = word.match(/^(A[A-Z0-9-]+) · (20,000원)$/);
      if (price) replacement = price[1] + " · " + copy[price[2]][index];
    }
    return replacement ? source.replace(source.trim(), () => replacement) : source;
  }

  // Preserve node identity, input values and native handlers. Forget stale originals
  // when a widget changes a label or recycles a product card.
  function render(node, attr) {
    const current = attr ? node.getAttribute(attr) : node.data;
    if (!current) return;
    const saved = originals.get(node);
    const source = saved?.[attr]?.output === current ? saved[attr].source : current;
    if (!/[가-힣]/.test(source)) return;
    const output = translated(source, node);
    if (current === output) return;
    if (attr) node.setAttribute(attr, output);
    else node.data = output;
    const props = saved || {};
    props[attr] = { source, output };
    originals.set(node, props);
  }

  function localLink(anchor) {
    if (!explicit || !anchor.matches("a[href]") || anchor.hasAttribute("download")) return;
    let url;
    try { url = new URL(anchor.href); } catch { return; }
    if (url.protocol !== "https:" || (url.hash && !languageFragment.test(url.hash))) return;
    const external = shop
      ? url.origin === "https://archivepilates.com" && /^\/(?:teams(?:\/[a-z]+)?|instructor-lessons)?\/?$/.test(url.pathname)
      : (url.origin === "https://archivepilates.imweb.me" && /^\/(?:index|15|16|17|18|44|45|46|47|shop_view)?\/?$/.test(url.pathname))
        || (url.origin === location.origin && ["/offline", "/shop"].includes(url.pathname));
    if (!external || url.searchParams.has("mode")) return;
    const hash = "#ap-lang-" + preference;
    if (url.hash !== hash) anchor.hash = hash;
  }

  function paint(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || !el.isConnected || el.closest(excluded)) return;
    if (node.nodeType === 3) {
      if (!shop || el.closest(area)) render(node, "");
      return;
    }
    if (node.nodeType !== 1) return;
    if (!shop || el.closest(area)) {
      for (const attr of ["aria-label", "alt", "data-preview-title"]) render(el, attr);
      localLink(el);
    }
    for (const child of el.childNodes) paint(child);
  }

  const labels = { ko: ["언어 선택", "브라우저 설정"], ja: ["言語を選択", "ブラウザの設定"], en: ["Language", "Browser default"] };
  function switchLanguage() {
    lang = preference === "auto" ? automatic : preference;
    root.dataset.apLanguage = lang;
    root.lang = lang;
    for (const { select, code } of controls) {
      select.setAttribute("aria-label", labels[lang][0]);
      select.title = labels[lang][0];
      select.options[0].text = labels[lang][1];
      select.value = preference;
      code.textContent = lang.toUpperCase();
    }
    paint(document.body);
    const title = document.querySelector("title")?.firstChild;
    if (title?.nodeType === 3) render(title, "");
    if (!shop) {
      for (const meta of document.head.querySelectorAll('meta[name="description"],meta[name="keywords"]')) render(meta, "content");
    }
  }

  function mount(container, before = null) {
    if (!container) return;
    const label = document.createElement("label");
    label.className = "ap-language";
    label.translate = false;
    const code = document.createElement("span");
    code.setAttribute("aria-hidden", "true");
    const select = document.createElement("select");
    for (const [value, name] of [["auto", ""], ["ko", "한국어"], ["ja", "日本語"], ["en", "English"]]) {
      const option = new Option(name, value);
      if (value !== "auto") option.lang = value;
      select.add(option);
    }
    select.addEventListener("change", () => {
      explicit = true;
      remember(select.value);
      switchLanguage();
    });
    label.append(code, select);
    container.insertBefore(label, before);
    controls.push({ code, select });
  }

  function start() {
    if (root.hasAttribute("data-ap-language")) return;
    const css = document.createElement("style");
    css.textContent = styles;
    document.head.append(css);
    if (shop) {
      const desktop = document.querySelector("#inline_header_normal .inline-col-group-right");
      mount(desktop, desktop?.firstElementChild);
      mount(document.querySelector("#inline_header_mobile .inline-col-group-left"));
    } else {
      const nav = document.querySelector(".site-header .nav");
      mount(nav, nav?.querySelector(":scope > .ap12-menu"));
    }
    switchLanguage();
    if (!shop) return;
    // Newly inserted Imweb cards and counters arrive after the initial document.
    const observer = new MutationObserver(records => {
      if (lang === "ko" && !explicit) return;
      for (const record of records) {
        if (record.type === "characterData") {
          if (originals.get(record.target)?.[""]?.output !== record.target.data) paint(record.target);
        } else {
          for (const node of record.addedNodes) paint(node);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}
