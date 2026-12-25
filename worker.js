// MarketStation news page: a Cloudflare Worker that serves the page (/) and the JSON it reads (/api/news, /api/cal).
// Free plan is enough. Optional: set an environment variable KEY to require ?k=KEY on the api calls.

const FEEDS = [
  ["CNBC", "https://www.cnbc.com/id/100003114/device/rss/rss.html"],
  ["CNBC", "https://www.cnbc.com/id/10000664/device/rss/rss.html"],
  ["MarketWatch", "https://feeds.content.dowjones.io/public/rss/mw_topstories"],
  ["Yahoo", "https://finance.yahoo.com/news/rssindex"],
  ["Investing", "https://www.investing.com/rss/news.rss"],
  ["FXStreet", "https://www.fxstreet.com/rss/news"],
  ["Fed", "https://www.federalreserve.gov/feeds/press_all.xml"],
  ["BBC", "https://feeds.bbci.co.uk/news/world/rss.xml"],
  ["AlJazeera", "https://www.aljazeera.com/xml/rss/all.xml"],
  ["Google", "https://news.google.com/rss/search?q=Fed+OR+Trump+OR+tariff+OR+Treasury+OR+Congress+OR+shutdown+when:1d&hl=en-US&gl=US&ceid=US:en"],
  ["Google", "https://news.google.com/rss/search?q=gold+OR+oil+OR+Iran+OR+Israel+OR+Ukraine+OR+China+when:1d&hl=en-US&gl=US&ceid=US:en"],
  ["Google", "https://news.google.com/rss/search?q=site:reuters.com+(markets+OR+economy+OR+Fed)+when:1d&hl=en-US&gl=US&ceid=US:en"],
  ["Thai", "https://news.google.com/rss/search?q=%E0%B8%95%E0%B8%A5%E0%B8%B2%E0%B8%94%E0%B8%AB%E0%B8%B8%E0%B9%89%E0%B8%99+OR+%E0%B8%97%E0%B8%AD%E0%B8%87%E0%B8%84%E0%B8%B3+OR+%E0%B9%80%E0%B8%9F%E0%B8%94+OR+%E0%B8%94%E0%B8%AD%E0%B8%81%E0%B9%80%E0%B8%9A%E0%B8%B5%E0%B9%89%E0%B8%A2+OR+%E0%B8%AA%E0%B8%87%E0%B8%84%E0%B8%A3%E0%B8%B2%E0%B8%A1+when:1d&hl=th&gl=TH&ceid=TH:th"],
];
const PER_FEED = 10, MAX_ITEMS = 80, CACHE_SECONDS = 60;
const HOT = "fed,fomc,powell,tariff,trump,cpi,ppi,pce,nfp,payroll,rate cut,rate hike,shutdown,sanction,war,iran,israel,ukraine,russia,opec,treasury,recession,inflation,เฟด,ภาษี,สงคราม,ดอกเบี้ย,เงินเฟ้อ,ทรัมป์".split(",");

const WORDS = {
  3: ["war", "iran", "israel", "gaza", "ukraine", "russia", "missile", "attack", "strike", "troops", "military", "hamas", "hezbollah", "taiwan", "nato", "ceasefire", "houthi", "drone", "invasion"],
  1: ["trump", "biden", "congress", "senate", "democrat", "republican", "white house", "election", "shutdown", "tariff", "sanction", "supreme court", "bessent", "vance", "lawmaker", "government", "president", "vote"],
  2: ["fed", "fomc", "powell", "cpi", "ppi", "pce", "nfp", "payroll", "jobs", "unemployment", "inflation", "gdp", "rate cut", "rate hike", "interest rate", "economy", "economic", "recession", "yield", "treasury", "retail sales", "ecb", "boj", "central bank"],
  4: ["gold", "oil", "crude", "stocks", "stock", "wall street", "dow", "nasdaq", "s&p", "bitcoin", "crypto", "dollar", "earnings", "shares", "opec", "nvidia", "market", "rally", "selloff"],
};
function hasWord(t, w) {
  let i = t.indexOf(w);
  while (i >= 0) {
    const before = i > 0 ? t[i - 1] : " ", after = t[i + w.length] || " ";
    if (!/[a-z0-9]/.test(before) && !(w.length <= 4 && /[a-z0-9]/.test(after))) return true;
    i = t.indexOf(w, i + 1);
  }
  return false;
}
// 1 politics, 2 economy, 3 war, 4 market, 5 Thai, 6 other
export function newsCat(title) {
  if (/[\u0E00-\u0E7F]/.test(title)) return 5;
  const t = title.toLowerCase();
  for (const c of [3, 1, 2, 4]) for (const w of WORDS[c]) if (hasWord(t, w)) return c;
  return 6;
}
const isHot = (title) => { const t = title.toLowerCase(); return HOT.some((k) => t.includes(k)); };

function decode(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}
function tag(item, name) {
  const m = item.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i"));
  return m ? m[1] : "";
}
export function parseRss(xml, label, per) {
  const out = [];
  const google = label === "Google" || label === "Thai";
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    if (out.length >= per) break;
    const it = m[0];
    let title = decode(tag(it, "title")), src = label;
    if (google) {
      const d = title.lastIndexOf(" - ");
      if (d > 12) { src = title.slice(d + 3); title = title.slice(0, d); }
    }
    if (title.length < 8) continue;
    let link = decode(tag(it, "link")).trim();
    if (!/^https?:\/\//.test(link)) link = "";
    let sum = google ? "" : decode(tag(it, "description"));
    if (sum.length > 420) sum = sum.slice(0, 420).replace(/\s\S*$/, "") + "...";
    if (sum && (sum === title || title.startsWith(sum.slice(0, 40)))) sum = "";
    const ts = Math.floor(Date.parse(decode(tag(it, "pubDate"))) / 1000) || 0;
    out.push({ t: title.slice(0, 220), s: src.slice(0, 24), l: link, d: sum, ts, c: newsCat(title), h: isHot(title) ? 1 : 0 });
  }
  return out;
}
const dupKey = (t) => t.toLowerCase().replace(/[^a-z0-9\u0E00-\u0E7F]/g, "").slice(0, 28);

async function getText(url, ctx) {
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (MarketStation news)", accept: "*/*" }, signal: AbortSignal.timeout(7000), cf: { cacheTtl: 45, cacheEverything: true } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.text();
}
export async function buildNews() {
  const res = await Promise.allSettled(FEEDS.map(([l, u]) => getText(u).then((x) => parseRss(x, l, PER_FEED))));
  let items = [], ok = 0;
  for (const r of res) if (r.status === "fulfilled") { ok++; items = items.concat(r.value); }
  items.sort((a, b) => b.ts - a.ts);
  const seen = new Set(), out = [];
  for (const it of items) {
    const k = dupKey(it.t);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
    if (out.length >= MAX_ITEMS) break;
  }
  return { now: Math.floor(Date.now() / 1000), ok, of: FEEDS.length, items: out };
}

// ---------- economic calendar ----------
export function calLabel(n0) {
  const n = n0.toLowerCase();
  const has = (x) => n.includes(x);
  if (has("non-farm") || has("nonfarm")) return "NFP จ้างงานนอกภาคเกษตร";
  if (has("unemployment rate")) return "อัตราว่างงานสหรัฐ";
  if (has("unemployment claims")) return "ผู้ขอสวัสดิการว่างงาน";
  if (has("federal funds rate") || has("fomc statement")) return "Fed ประกาศดอกเบี้ย";
  if (has("fomc press")) return "Powell แถลงหลัง FOMC";
  if (has("fomc meeting minutes") || has("fomc minutes")) return "รายงานประชุม FOMC";
  if (has("ism manufacturing")) return "ISM ภาคการผลิต";
  if (has("ism services")) return "ISM ภาคบริการ";
  if (has("jolts")) return "JOLTS ตำแหน่งงานว่าง";
  if (has("adp")) return "ADP จ้างงานเอกชน";
  if (has("sentiment")) return "ความเชื่อมั่นผู้บริโภค";
  if (has("crude oil")) return "สต็อกน้ำมันดิบ";
  if (has("powell")) return "Powell ปราศรัย";
  if (has("trump")) return "Trump ปราศรัย";
  let p = "";
  if (has("core cpi")) p = "Core CPI เงินเฟ้อ"; else if (has("cpi")) p = "CPI เงินเฟ้อผู้บริโภค";
  else if (has("core ppi")) p = "Core PPI"; else if (has("ppi")) p = "PPI เงินเฟ้อผู้ผลิต";
  else if (has("core pce")) p = "Core PCE"; else if (has("pce")) p = "PCE";
  else if (has("retail sales")) p = "ยอดค้าปลีก"; else if (has("gdp")) p = "GDP";
  if (p) return p + (has("y/y") ? " รายปี" : has("m/m") ? " รายเดือน" : "");
  return n0.slice(0, 40);
}
function usDst(y, m, d) { // m 1..12, whole-day precision
  if (m < 3 || m > 11) return false;
  if (m > 3 && m < 11) return true;
  const firstSun = 1 + ((7 - new Date(Date.UTC(y, m - 1, 1)).getUTCDay()) % 7);
  return m === 3 ? d >= firstSun + 7 : d < firstSun;
}
const etToSec = (y, m, d, hh, mm) => Date.UTC(y, m - 1, d, hh + (usDst(y, m, d) ? 4 : 5), mm) / 1000;
export function embeddedCal(now, have) {
  const out = [];
  const near = (pre, ts) => have.concat(out).some((e) => e.n.startsWith(pre) && Math.abs(e.ts - ts) < 3 * 86400);
  const FOMC = [[1, 27], [3, 17], [4, 28], [6, 16], [7, 28], [9, 22], [10, 27], [12, 8]];
  for (const [m, d] of FOMC) {
    const ts = etToSec(2027, m, d, 14, 0);
    if (ts + 7200 > now && !near("Fed ประกาศ", ts)) out.push({ ts, n: "Fed ประกาศดอกเบี้ย", imp: 2, fc: "", pv: "", est: 1 });
  }
  const nd = new Date(now * 1000);
  for (let k = -1; k <= 5; k++) {
    const dt = new Date(Date.UTC(nd.getUTCFullYear(), nd.getUTCMonth() + k, 12));
    const wd = dt.getUTCDay();
    const rel = new Date(dt.getTime() + (6 - wd + 20) * 86400000);
    let y = rel.getUTCFullYear(), m = rel.getUTCMonth() + 1, d = rel.getUTCDate();
    if (m === 1 && d === 1) d = 8; // New Year's Day: slips a week
    const ts = etToSec(y, m, d, 8, 30);
    if (ts + 7200 > now && !near("NFP", ts)) out.push({ ts, n: "NFP จ้างงานนอกภาคเกษตร", imp: 2, fc: "", pv: "", est: 1 });
  }
  return out;
}
export async function buildCal() {
  let ev = [], ok = 0;
  for (const u of ["https://nfs.faireconomy.media/ff_calendar_thisweek.json", "https://nfs.faireconomy.media/ff_calendar_nextweek.json"]) {
    try {
      const j = JSON.parse(await getText(u));
      ok++;
      for (const e of j) {
        const imp = e.impact === "High" ? 2 : e.impact === "Medium" ? 1 : 0;
        const ts = Math.floor(Date.parse(e.date) / 1000);
        if (e.country === "USD" && imp && ts) ev.push({ ts, n: calLabel(String(e.title || "")), imp, fc: String(e.forecast || ""), pv: String(e.previous || ""), est: 0 });
      }
    } catch (_) {}
  }
  const now = Math.floor(Date.now() / 1000);
  ev = ev.concat(embeddedCal(now, ev)).filter((e) => e.ts + 7200 > now).sort((a, b) => a.ts - b.ts);
  return { now, ok, items: ev };
}

// ---------- routing ----------
const json = (o, extra = {}) => new Response(JSON.stringify(o), { headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=0, s-maxage=" + CACHE_SECONDS, ...extra } });
async function cached(req, ctx, make) {
  const c = typeof caches !== "undefined" ? caches.default : null;
  if (c) { const hit = await c.match(req); if (hit) return hit; }
  const res = json(await make());
  if (c) ctx.waitUntil(c.put(req, res.clone()));
  return res;
}
export default {
  async fetch(req, env, ctx) {
    const u = new URL(req.url);
    if (u.pathname === "/manifest.json") return new Response(JSON.stringify({ name: "ข่าวตลาด", short_name: "ข่าวตลาด", start_url: "/", display: "standalone", background_color: "#0b0f14", theme_color: "#0b0f14", icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }] }), { headers: { "content-type": "application/manifest+json" } });
    if (u.pathname === "/icon.svg") return new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0b0f14"/><path d="M10 44l12-14 10 8 14-18 8 6" fill="none" stroke="#ffb300" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="52" cy="26" r="4" fill="#ffb300"/></svg>', { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
    if (u.pathname === "/sw.js") return new Response("self.addEventListener('install',e=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',()=>{});", { headers: { "content-type": "application/javascript" } });
    if (u.pathname.startsWith("/api/")) {
      if (env && env.KEY && u.searchParams.get("k") !== env.KEY) return new Response("forbidden", { status: 403 });
      if (u.pathname === "/api/news") return cached(req, ctx, buildNews);
      if (u.pathname === "/api/cal") return cached(req, ctx, buildCal);
      return new Response("not found", { status: 404 });
    }
    return new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
  },
};

const HTML = "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\">\n<meta name=\"theme-color\" content=\"#0b0f14\"><link rel=\"manifest\" href=\"/manifest.json\"><link rel=\"icon\" href=\"/icon.svg\">\n<title>ข่าวตลาด</title>\n<style>\n*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}\nbody{margin:0;background:#0b0f14;color:#e8edf2;font:17px/1.5 system-ui,\"Noto Sans Thai\",sans-serif;padding-bottom:70px}\nheader{position:sticky;top:0;z-index:5;background:#0b0f14ee;backdrop-filter:blur(8px);border-bottom:1px solid #1d2733;padding:max(8px,env(safe-area-inset-top)) 12px 6px}\n.top{display:flex;align-items:center;gap:8px}.top h1{font-size:19px;margin:0;flex:1}\n.ib{background:#18212c;border:0;color:#e8edf2;border-radius:10px;padding:7px 11px;font-size:16px}\n.st{font-size:12px;color:#7d8a99}\n.chips{display:flex;gap:6px;overflow-x:auto;padding:8px 0 2px;scrollbar-width:none}.chips::-webkit-scrollbar{display:none}\n.chip{flex:none;border:1px solid #2a3644;background:#121a23;color:#c5cfda;border-radius:18px;padding:5px 13px;font-size:15px}\n.chip.on{background:var(--c,#2f7df6);border-color:var(--c,#2f7df6);color:#fff}\n.card{margin:10px 10px;background:#121a23;border-radius:14px;border-left:5px solid var(--c);padding:11px 13px}\n.card h2{font-size:18px;line-height:1.4;margin:0 0 5px;font-weight:700}\n.card.hot h2{color:#ff8a80}\n.meta{font-size:13px;color:#8b98a8;display:flex;gap:7px;flex-wrap:wrap;align-items:center}\n.pill{font-size:11px;font-weight:700;border-radius:8px;padding:1px 7px;color:#fff}\n.new{background:#e53935}.cat{background:var(--c)}\n.body{display:none;margin-top:9px}.card.open .body{display:block}\n.sum{color:#cfd8e2;font-size:16.5px}.tt{font-size:17px;font-weight:700;color:#8ff0b8;margin:0 0 5px}.tr{margin-top:8px;padding:9px 11px;background:#0d2a1f;border-radius:10px;font-size:18px;font-weight:600;color:#c8f7dc;white-space:pre-wrap}\n.err{color:#ff8a80;font-size:14px;margin-top:6px}\n.btns{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}.btns a,.btns button{flex:1 1 40%;text-align:center;text-decoration:none;border:0;border-radius:10px;padding:10px;font-size:16px;font-weight:600;background:#2f7df6;color:#fff}.btns button{background:#1e8e5a}\n.ev{margin:8px 10px;background:#121a23;border-radius:12px;padding:10px 13px;border-left:5px solid var(--c)}\n.ev b{font-size:17px}.ev .d{font-size:14px;color:#9fb0c3}.ev .fc{font-size:15px;font-weight:700;color:#ffd54f}\n.empty{text-align:center;color:#7d8a99;padding:40px 20px}\n.bar{display:flex;align-items:center;gap:8px;padding:8px 12px 0}.bar .st{flex:1}.bar .ib{background:#1e8e5a;font-weight:600;font-size:15px}\nnav{position:fixed;bottom:0;left:0;right:0;display:flex;background:#0f161e;border-top:1px solid #1d2733;padding-bottom:env(safe-area-inset-bottom)}\nnav button{flex:1;background:0;border:0;color:#8b98a8;padding:13px;font-size:16px}nav button.on{color:#ffb300;font-weight:700}\ndialog{background:#121a23;color:#e8edf2;border:1px solid #2a3644;border-radius:14px;width:min(92vw,420px)}\ndialog input{width:100%;padding:10px;border-radius:8px;border:1px solid #2a3644;background:#0b0f14;color:#e8edf2;font-size:16px;margin:4px 0 10px}\ndialog label{font-size:14px;color:#9fb0c3}dialog small{color:#7d8a99;display:block;margin-bottom:8px}\n</style></head><body>\n<header><div class=\"top\"><h1>📈 ข่าวตลาด</h1><button class=\"ib\" id=\"rf\">⟳</button><button class=\"ib\" id=\"gs\">⚙</button></div>\n<div class=\"st\" id=\"st\">กำลังโหลด…</div><div class=\"chips\" id=\"chips\"></div></header>\n<div class=\"bar\"><span id=\"bs\" class=\"st\"></span><button class=\"ib\" id=\"ta\">แปลทุกข่าวด้วย AI</button></div>\n<main id=\"list\"></main>\n<nav><button id=\"n1\" class=\"on\">ข่าว</button><button id=\"n2\">ปฏิทินเศรษฐกิจ</button></nav>\n<dialog id=\"dlg\"><form method=\"dialog\">\n<label>Gemini API key (สำหรับปุ่มแปล)</label><input id=\"gk\" type=\"password\" autocomplete=\"off\" placeholder=\"วางคีย์ที่นี่\">\n<small>เก็บไว้ในเครื่องมือถือนี้เท่านั้น (localStorage) ไม่ถูกส่งไปที่เซิร์ฟเวอร์ของเรา ส่งตรงถึง Google ตอนกดแปลเท่านั้น</small>\n<label>โมเดล Gemini</label><input id=\"gm\" autocomplete=\"off\">\n<label>รหัส k (ถ้าตั้งไว้ใน Worker)</label><input id=\"kk\" type=\"password\" autocomplete=\"off\">\n<label>รีเฟรชอัตโนมัติ (วินาที)</label><input id=\"ar\" type=\"number\" min=\"30\" value=\"60\">\n<button class=\"ib\" value=\"ok\">บันทึก</button></form></dialog>\n<script>\nvar CATS=[[0,'ทั้งหมด','#2f7df6'],[9,'🔥 สำคัญ','#e53935'],[1,'การเมือง','#8e6cf0'],[2,'เศรษฐกิจ','#00acc1'],[3,'สงคราม','#e53935'],[4,'ตลาด','#43a047'],[5,'ไทย','#fb8c00'],[6,'อื่นๆ','#78909c']];\nvar colOf={};CATS.forEach(function(c){colOf[c[0]]=c[2]});\nvar $=function(i){return document.getElementById(i)};\nvar S={tab:'news',cat:0,news:[],cal:[],open:-1,seen:null,first:false,timer:null};\nfunction ls(k,v){try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch(e){return null}}\nfunction cfgGet(){return{gm:ls('gm')||'gemini-3.8-flash',gk:ls('gk')||'',kk:ls('kk')||'',ar:+(ls('ar')||60)}}\nfunction loadSeen(){try{S.seen=JSON.parse(ls('seen')||'null')}catch(e){S.seen=null}if(!S.seen){S.seen={};S.first=true}}\nfunction saveSeen(){var k=Object.keys(S.seen);if(k.length>600){k.slice(0,k.length-500).forEach(function(x){delete S.seen[x]})}ls('seen',JSON.stringify(S.seen))}\nfunction key(t){return t.toLowerCase().replace(/[^a-z0-9\\u0E00-\\u0E7F]/g,'').slice(0,28)}\nfunction ago(ts){if(!ts)return'';var d=Math.max(0,Date.now()/1000-ts);if(d<90)return'เมื่อกี้';if(d<3600)return Math.round(d/60)+' นาทีก่อน';if(d<86400)return Math.floor(d/3600)+' ชม.ก่อน';return Math.floor(d/86400)+' วันก่อน'}\nfunction el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=x;return e}\nfunction api(p){var k=cfgGet().kk;return fetch('/api/'+p+(k?'?k='+encodeURIComponent(k):''),{cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json()})}\nvar TRC=null;function trCache(){if(!TRC){try{TRC=JSON.parse(ls('trc')||'{}')}catch(e){TRC={}}}return TRC}\nfunction trSave(k,v){var c=trCache();delete c[k];c[k]=v;var ks=Object.keys(c);while(ks.length>400){delete c[ks.shift()]}ls('trc',JSON.stringify(c))}\nfunction translate(it,done){\n  var g=cfgGet().gk;if(!g){done(null,'ใส่ Gemini key ที่ปุ่ม ⚙ ก่อน');return}\n  var txt=it.t+(it.d?'\\n\\n'+it.d:'');\n  var body={contents:[{parts:[{text:'แปลข่าวการเงินต่อไปนี้เป็นภาษาไทยที่อ่านง่าย กระชับ คงชื่อเฉพาะและตัวเลขไว้ ตอบเฉพาะคำแปล บรรทัดแรกคือหัวข้อ เว้นบรรทัด แล้วตามด้วยสรุป (ถ้ามี):\\n\\n'+txt}]}],generationConfig:{temperature:0.2}};\n  fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(cfgGet().gm)+':generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':g},body:JSON.stringify(body)})\n  .then(function(r){return r.json().then(function(j){return[r.ok,j]})})\n  .then(function(a){if(!a[0])throw new Error((a[1].error&&a[1].error.message)||'error');var p=a[1].candidates&&a[1].candidates[0]&&a[1].candidates[0].content&&a[1].candidates[0].content.parts;var t=p&&p.map(function(x){return x.text||''}).join('').trim();if(!t)throw new Error('ไม่มีผลลัพธ์');done(t)})\n  .catch(function(e){done(null,'แปลไม่สำเร็จ: '+e.message)});\n}\nfunction render(){\n  var L=$('list');L.textContent='';\n  document.querySelectorAll('nav button').forEach(function(b){b.classList.toggle('on',b.id==(S.tab=='news'?'n1':'n2'))});\n  $('chips').style.display=S.tab=='news'?'flex':'none';document.querySelector('.bar').style.display=S.tab=='news'?'flex':'none';\n  if(S.tab=='cal'){\n    if(!S.cal.length){L.appendChild(el('div','empty','ไม่มีเหตุการณ์ใหญ่ที่จะมาถึง'));return}\n    var now=Date.now()/1000;\n    S.cal.forEach(function(e){\n      var c=e.imp==2?'#e53935':'#fb8c00',d=new Date(e.ts*1000),h=(e.ts-now)/3600;\n      var b=el('div','ev');b.style.setProperty('--c',c);\n      var n=el('b',null,e.n+(e.est?' (โดยประมาณ)':''));b.appendChild(n);\n      var cd=h<0?'กำลังประกาศ/เพิ่งประกาศ':h<1?'อีก '+Math.round(h*60)+' นาที':h<48?'อีก '+Math.round(h)+' ชม.':'อีก '+Math.round(h/24)+' วัน';\n      b.appendChild(el('div','d',d.toLocaleString('th-TH',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' · '+cd));\n      if(e.fc||e.pv)b.appendChild(el('div','fc','คาด '+(e.fc||'-')+'  ก่อน '+(e.pv||'-')));\n      L.appendChild(b)});\n    return}\n  var items=S.news.filter(function(i){return S.cat==0||(S.cat==9?i.h:i.c==S.cat)});\n  if(!items.length){L.appendChild(el('div','empty','ไม่มีข่าวในหมวดนี้'));return}\n  items.forEach(function(it){\n    var k=key(it.t),isNew=!S.first&&!S.seen[k]&&it.ts>Date.now()/1000-86400;\n    var c=el('div','card'+(it.h?' hot':'')+(S.open===k?' open':''));c.style.setProperty('--c',colOf[it.c]||'#78909c');\n    var tc=trCache()[k];\n    c.appendChild(el('h2',null,it.t));\n    if(tc){var ct=el('div','tt',tc.split('\\n')[0]);c.appendChild(ct)}\n    var m=el('div','meta');\n    if(isNew)m.appendChild(el('span','pill new','NEW!'));\n    var cn=(CATS.filter(function(x){return x[0]==it.c})[0]||[0,''])[1];\n    var p=el('span','pill cat',cn);p.style.setProperty('--c',colOf[it.c]||'#78909c');m.appendChild(p);\n    m.appendChild(el('span',null,it.s+' · '+ago(it.ts)));c.appendChild(m);\n    var b=el('div','body');\n    if(it.d)b.appendChild(el('div','sum',it.d));\n    var tr=el('div','tr',tc||'');if(!tc)tr.style.display='none';b.appendChild(tr);\n    var er=el('div','err');b.appendChild(er);\n    var bt=el('div','btns');\n    if(/^https?:\\/\\//.test(it.l)){var a=el('a',null,'อ่านต่อ ↗');a.href=it.l;a.target='_blank';a.rel='noopener noreferrer';bt.appendChild(a);}\n    var tb=el('button',null,tc?'แปลใหม่':'แปล AI');\n    tb.onclick=function(ev){ev.stopPropagation();tb.disabled=true;tb.textContent='กำลังแปล…';er.textContent='';\n      translate(it,function(t,e){tb.disabled=false;tb.textContent='แปลใหม่';if(t){trSave(k,t);tr.textContent=t;tr.style.display='block'}else er.textContent=e})};\n    bt.appendChild(tb);b.appendChild(bt);c.appendChild(b);\n    c.onclick=function(ev){if(ev.target.closest('a,button'))return;\n      if(S.open===k){S.open=-1;c.classList.remove('open')}else{S.open=k;S.seen[k]=1;saveSeen();document.querySelectorAll('.card.open').forEach(function(x){x.classList.remove('open')});c.classList.add('open')}};\n    L.appendChild(c)});\n}\nfunction chips(){var h=$('chips');h.textContent='';CATS.forEach(function(c){var b=el('button','chip'+(S.cat===c[0]?' on':''),c[1]);b.style.setProperty('--c',c[2]);b.onclick=function(){S.cat=c[0];chips();render()};h.appendChild(b)})}\nfunction load(){\n  $('st').textContent='กำลังโหลด…';\n  Promise.all([api('news').then(function(j){S.news=j.items||[];S.ok=j.ok+'/'+j.of}),api('cal').then(function(j){S.cal=j.items||[]}).catch(function(){})])\n  .then(function(){\n    render();$('st').textContent='อัปเดต '+new Date().toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit'})+' · แหล่งข่าว '+S.ok+' · '+S.news.length+' ข่าว';\n    if(S.first){S.news.forEach(function(i){S.seen[key(i.t)]=1});saveSeen();S.first=false;render()}\n  }).catch(function(e){$('st').textContent='โหลดไม่ได้: '+e.message})}\nfunction sched(){clearInterval(S.timer);S.timer=setInterval(function(){if(!document.hidden)load()},Math.max(30,cfgGet().ar)*1000)}\n\nvar bulkOn=false;\nfunction jpost(prompt,cb){var c=cfgGet();if(!c.gk){cb(null,'ใส่ Gemini key ที่ปุ่ม ⚙ ก่อน');return}\n  var body={contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:0.2,responseMimeType:'application/json'}};\n  var tries=0;(function go(){fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(c.gm)+':generateContent',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':c.gk},body:JSON.stringify(body)})\n  .then(function(r){return r.json().then(function(j){return[r.ok,j]})})\n  .then(function(a){if(!a[0])throw new Error((a[1].error&&a[1].error.message)||'error');var p=a[1].candidates&&a[1].candidates[0]&&a[1].candidates[0].content&&a[1].candidates[0].content.parts;var t=p&&p.map(function(x){return x.text||''}).join('');var j=JSON.parse(t);if(!Array.isArray(j))throw new Error('รูปแบบผิด');cb(j)})\n  .catch(function(e){if(++tries<3){setTimeout(go,2500*tries)}else cb(null,e.message)})})()}\nfunction bulkTranslate(){\n  if(bulkOn)return;\n  var items=S.news.filter(function(i){return(S.cat==0||(S.cat==9?i.h:i.c==S.cat))&&!trCache()[key(i.t)]});\n  if(!items.length){$('bs').textContent='ทุกข่าวในหมวดนี้แปลแล้ว';return}\n  bulkOn=true;$('ta').disabled=true;var total=items.length,done=0,i=0;\n  (function next(){\n    if(i>=items.length){bulkOn=false;$('ta').disabled=false;$('bs').textContent='แปลครบแล้ว '+done+'/'+total;render();return}\n    var chunk=items.slice(i,i+12);i+=12;\n    $('bs').textContent='กำลังแปล '+done+'/'+total+'…';\n    var src=chunk.map(function(x){return{t:x.t,d:(x.d||'').slice(0,300)}});\n    jpost('แปลข่าวการเงินต่อไปนี้เป็นภาษาไทยที่อ่านง่าย กระชับ คงชื่อเฉพาะและตัวเลขไว้ ตอบเป็น JSON array ความยาวเท่ากับอินพุต ลำดับเดิม แต่ละตัวเป็นออบเจ็กต์ {\"t\":\"หัวข้อไทย\",\"d\":\"สรุปไทย (ว่างถ้าไม่มี)\"}\\n\\n'+JSON.stringify(src),function(j,e){\n      if(!j){bulkOn=false;$('ta').disabled=false;$('bs').textContent='แปลไม่สำเร็จ: '+e+' (แปลได้ '+done+'/'+total+' กดอีกครั้งเพื่อทำต่อ)';render();return}\n      chunk.forEach(function(x,n){var r=j[n];if(r&&r.t){trSave(key(x.t),String(r.t)+(r.d?'\\n\\n'+r.d:''));done++}});\n      render();next()})})();\n}\n$('ta').onclick=bulkTranslate;\n$('rf').onclick=load;$('n1').onclick=function(){S.tab='news';render()};$('n2').onclick=function(){S.tab='cal';render()};\n$('gs').onclick=function(){var c=cfgGet();$('gk').value=c.gk;$('gm').value=c.gm;$('kk').value=c.kk;$('ar').value=c.ar;$('dlg').showModal()};\n$('dlg').addEventListener('close',function(){if($('dlg').returnValue!=='ok')return;ls('gk',$('gk').value.trim());ls('gm',$('gm').value.trim()||'gemini-3.8-flash');ls('kk',$('kk').value.trim());ls('ar',String(Math.max(30,+$('ar').value||60)));sched();load()});\ndocument.addEventListener('visibilitychange',function(){if(!document.hidden)load()});\nif('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(function(){});\nloadSeen();chips();sched();load();\n</script></body></html>\n";
