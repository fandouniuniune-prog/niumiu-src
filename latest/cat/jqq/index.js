// 牛牛源┃剧圈圈（www.jqqzx.one）— T3 爬虫源版（DsPlayer / TVBox 通用 js 方言）
// 由《剧圈圈.py》（TVBox/hipy 爬虫，929 行）逐段改写成宿主 req() 方言，协议完全一致：
//   列表走 /vodshow/id/{tid}/... 的 module-poster-item 卡片
//   详情走 /vod/{id}.html，选集在 module-play-list 块
//   搜索走 /index.php/ajax/suggest?mid=1（JSON）
//   播放：/play/{a}-{b}-{c}.html 取 player_aaaa.url -> POST /jx/api.php -> sign 解密 -> 真实 m3u8
// 运行时依赖（宿主提供）：req(url, {headers, timeout, method, data}) -> {content:string}
// 不依赖 Buffer / Node 模块；base64 纯 JS 实现，md5('test') 以常量内联，可在 QuickJS 里跑

const BASE = 'https://www.jqqzx.one';
const REFERER = BASE + '/';
const UA = 'Mozilla/5.0 (Linux; Android 12; M2007J22C) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const TIMEOUT = 10000;
const LIST_PAGE_SIZE = 40;
const HOME_PAGE_SIZE = 24;

const HEADERS = {
  'User-Agent': UA,
  Referer: REFERER,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

const CLASSES = [
  { type_id: 'dianying', type_name: '电影' },
  { type_id: 'juji', type_name: '剧集' },
  { type_id: 'dongman', type_name: '动漫' },
  { type_id: 'zongyi', type_name: '综艺' },
  { type_id: 'duanju', type_name: '短剧' },
];

const YEARS_FULL = ['2026', '2025', '2024', '2023', '2022', '2021', '2020', '2019', '2018', '2017', '2016', '2015', '2014', '2013', '2012', '2011', '2010'];

function vals(arr) {
  const out = [{ n: '全部', v: '' }];
  for (let i = 0; i < arr.length; i++) out.push({ n: arr[i], v: arr[i] });
  return out;
}

const FILTERS = {
  dianying: [
    { key: 'class', name: '类型', value: vals(['动作片', '喜剧片', '爱情片', '科幻片', '恐怖片', '剧情片', '战争片', '动画片']) },
    { key: 'area', name: '地区', value: vals(['大陆', '香港', '台湾', '美国', '韩国', '日本', '泰国', '英国', '法国', '德国', '意大利', '西班牙', '印度', '加拿大', '其他']) },
    { key: 'year', name: '年份', value: vals(YEARS_FULL) },
  ],
  juji: [
    { key: 'class', name: '类型', value: vals(['国产剧', '港台剧', '日韩剧', '欧美剧', '泰国剧']) },
    { key: 'area', name: '地区', value: vals(['大陆', '香港', '台湾', '韩国', '日本', '美国', '泰国', '英国', '其他']) },
    { key: 'year', name: '年份', value: vals(YEARS_FULL.slice(0, 10)) },
  ],
  dongman: [
    { key: 'area', name: '地区', value: vals(['大陆', '日本', '韩国', '美国', '其他']) },
    { key: 'year', name: '年份', value: vals(YEARS_FULL.slice(0, 7)) },
  ],
  zongyi: [
    { key: 'area', name: '地区', value: vals(['大陆', '香港', '台湾', '韩国', '日本', '美国', '其他']) },
    { key: 'lang', name: '语言', value: vals(['国语', '粤语', '英语', '韩语', '日语', '其他']) },
    { key: 'year', name: '年份', value: vals(YEARS_FULL.slice(0, 7)) },
  ],
  duanju: [{ key: 'class', name: '剧情', value: vals([]) }],
};

// ---------- base64（纯 JS，含 UTF-8） ----------
const B64S = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const d = str.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        const cp = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        i++;
        continue;
      }
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return out;
}

function bytesUtf8(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x80) out += String.fromCharCode(b);
    else if (b < 0xe0) out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[++i] & 0x3f));
    else if (b < 0xf0) {
      const b1 = bytes[++i], b2 = bytes[++i];
      out += String.fromCharCode(((b & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else {
      const b1 = bytes[++i], b2 = bytes[++i], b3 = bytes[++i];
      const cp = ((b & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      const v = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    }
  }
  return out;
}

function b64ToBytes(s) {
  const t = String(s || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const bytes = [];
  for (let i = 0; i < t.length; i += 4) {
    const c0 = B64S.indexOf(t[i]);
    const c1 = B64S.indexOf(t[i + 1]);
    const c2 = t[i + 2] === '=' ? -1 : B64S.indexOf(t[i + 2]);
    const c3 = t[i + 3] === '=' ? -1 : B64S.indexOf(t[i + 3]);
    if (c0 < 0 || c1 < 0) continue;
    const n = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    bytes.push((n >> 16) & 0xff);
    if (c2 >= 0) bytes.push((n >> 8) & 0xff);
    if (c3 >= 0) bytes.push(n & 0xff);
  }
  return bytes;
}

function b64dec(s) {
  return bytesUtf8(b64ToBytes(s));
}

// ---------- 播放地址解密（复刻站点 /jx/player.php 的 customStrDecode + sign） ----------
// md5('test') 是固定密钥，直接内联，省掉在 QJS 里手写 md5
const XOR_KEY = '098f6bcd4621d373cade4e832627b4f6';

function customStrDecode(s) {
  const raw = b64ToBytes(s);
  if (!raw.length) return '';
  let txt = '';
  for (let i = 0; i < raw.length; i++) txt += String.fromCharCode(raw[i] ^ XOR_KEY.charCodeAt(i % 32));
  return b64dec(txt);
}

function deString(a, b, c) {
  const out = [];
  for (let i = 0; i < c.length; i++) {
    const ch = c.charAt(i);
    const isAlpha = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
    if (isAlpha && b.indexOf(ch) >= 0) {
      const idx = a.indexOf(ch);
      out.push(idx >= 0 && idx < b.length ? b[idx] : ch);
    } else out.push(ch);
  }
  return out.join('');
}

function signDecrypt(s) {
  try {
    const m = customStrDecode(s);
    if (!m) return '';
    const parts = m.split('/');
    if (parts.length < 3) return '';
    const a = JSON.parse(b64dec(parts[1]));
    const b = JSON.parse(b64dec(parts[0]));
    const c = b64dec(parts.slice(2).join('/'));
    if (!a || !b || !c) return '';
    return deString(a, b, c);
  } catch (e) {
    console.log('剧圈圈 sign 解密异常：' + (e && e.message ? e.message : e));
    return '';
  }
}

// ---------- 工具 ----------
function stripTags(txt) {
  return String(txt || '').replace(/<[^>]+>/g, ' ');
}

function clean(txt) {
  return stripTags(txt).replace(/\s+/g, ' ').trim();
}

function unesc(txt) {
  let s = String(txt || '');
  s = s.replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); });
  s = s.replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCharCode(parseInt(h, 16)); });
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
}

// 海报兜底：站点图床 pic.feifeixiang.com 在部分网络（运营商/路由器 DNS）被污染到不可达 IP，
// 手机侧直连超时；统一改走 weserv 图片代理（实测手机可达，顺带压到 240x320），已是代理链则原样返回。
const IMG_PROXY = 'https://images.weserv.nl/?url=';
function imgSrc(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (s.indexOf('images.weserv.nl') >= 0) return s;
  if (!/^https?:\/\//i.test(s)) return s;
  return IMG_PROXY + encodeURIComponent(s) + '&w=240&h=320&fit=cover&output=jpg';
}

function absUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (s.indexOf('//') === 0) return 'https:' + s;
  if (s.indexOf('http') === 0) return s;
  if (s.charAt(0) === '/') return BASE + s;
  return BASE + '/' + s;
}

function pageOf(v) {
  const n = parseInt(v, 10);
  return n > 0 ? n : 1;
}

function pick(obj, keys) {
  if (!obj) return '';
  for (let i = 0; i < keys.length; i++) {
    const v = obj[keys[i]];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

// ---------- 网络 ----------
async function httpGet(url, timeout) {
  try {
    const r = await req(url, { headers: HEADERS, timeout: timeout || TIMEOUT });
    const c = r && r.content !== undefined ? r.content : r;
    return typeof c === 'string' ? c : String(c || '');
  } catch (e) {
    console.log('剧圈圈 GET 失败：' + url + ' (' + (e && e.message ? e.message : e) + ')');
    return '';
  }
}

// 不同宿主对 POST 请求体的字段名不一致（data / body / 对象），三种写法都试，回包是 JSON 就认
async function httpPostForm(url, field, value, timeout) {
  const headers = {
    'User-Agent': UA,
    Referer: REFERER,
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'X-Requested-With': 'XMLHttpRequest',
  };
  const body = field + '=' + encodeURIComponent(value);
  const objBody = {};
  objBody[field] = value;
  const variants = [
    { method: 'POST', headers: headers, data: body },
    { method: 'POST', headers: headers, body: body },
    { method: 'POST', headers: headers, data: objBody },
  ];
  for (let i = 0; i < variants.length; i++) {
    const opt = variants[i];
    opt.timeout = timeout || TIMEOUT;
    let txt = '';
    try {
      const r = await req(url, opt);
      const c = r && r.content !== undefined ? r.content : r;
      txt = typeof c === 'string' ? c : String(c || '');
    } catch (e) {
      console.log('剧圈圈 POST 失败(' + i + ')：' + (e && e.message ? e.message : e));
      continue;
    }
    if (txt && txt.indexOf('"code"') >= 0) return txt;
  }
  return '';
}

// ---------- 列表解析 ----------
function parseVodList(html) {
  const items = [];
  const seen = {};

  function add(vid, name, pic, remark) {
    const id = String(vid || '').trim();
    if (!id || seen[id]) return;
    seen[id] = 1;
    items.push({
      vod_id: id,
      vod_name: clean(unesc(name)),
      vod_pic: imgSrc(absUrl(unesc(pic))),
      vod_remarks: clean(unesc(remark)),
    });
  }

  let re = /<a[^>]+href="\/vod\/(\d+)\.html"[^>]*title="([^"]*)"[^>]*class="[^"]*module-poster-item[^"]*"[^>]*>[\s\S]*?<div[^>]*class="[^"]*module-item-note[^"]*"[^>]*>([^<]+)<\/div>[\s\S]*?data-original="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) add(m[1], m[2], m[4], m[3]);

  re = /<a[^>]+href="\/vod\/(\d+)\.html"[^>]*title="([^"]*)"[^>]*class="[^"]*module-poster-item[^"]*"[^>]*>[\s\S]*?data-original="([^"]+)"/g;
  while ((m = re.exec(html)) !== null) {
    const near = html.slice(re.lastIndex, re.lastIndex + 300);
    const nm = near.match(/<div[^>]*class="[^"]*module-item-note[^"]*"[^>]*>([^<]+)<\/div>/);
    add(m[1], m[2], m[3], nm ? nm[1] : '');
  }

  if (!items.length) {
    re = /<a[^>]+href="\/vod\/(\d+)\.html"[^>]*title="([^"]*)"[^>]*class="[^"]*module-poster-item[^"]*"/g;
    while ((m = re.exec(html)) !== null) add(m[1], m[2], '', '');
  }
  return items;
}

function pageCount(html, cur) {
  let mx = cur;
  let m;
  const re1 = /\/vodshow\/id\/[^/]+\/page\/(\d+)\.html/g;
  while ((m = re1.exec(html)) !== null) { const n = parseInt(m[1], 10); if (n > mx) mx = n; }
  const re2 = /page\/(\d+)\.html/g;
  while ((m = re2.exec(html)) !== null) { const n = parseInt(m[1], 10); if (n > mx) mx = n; }
  const tail = html.match(/class="[^"]*page[^"]*"[^>]*>[\s\S]*?(\d+)<\/a>\s*<span[^>]*>尾页/);
  if (tail) { const n = parseInt(tail[1], 10); if (n > mx) mx = n; }
  return mx;
}

// ---------- 选集 ----------
function collectPlaylist(html) {
  const from = [];
  const urls = [];
  const blocks = [];
  const reBlock = /<div[^>]*class="[^"]*module-play-list[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g;
  let bm;
  while ((bm = reBlock.exec(html)) !== null) blocks.push(bm[1]);
  if (!blocks.length) return { from: from, urls: urls };

  for (let bi = 0; bi < blocks.length; bi++) {
    const eps = [];
    const seenPath = {};
    const reEp = /<a[^>]+href="\/play\/(\d+-\d+-\d+)\.html"[^>]*>([\s\S]*?)<\/a>/g;
    let em;
    while ((em = reEp.exec(blocks[bi])) !== null) {
      const path = em[1];
      if (seenPath[path]) continue;
      seenPath[path] = 1;
      const name = clean(unesc(em[2])) || '正片';
      const nm = path.match(/-(\d+)\.html$/);
      eps.push({ nid: nm ? parseInt(nm[1], 10) : 0, name: name, path: path });
    }
    eps.sort(function (x, y) { return x.nid - y.nid; });
    if (eps.length) {
      const label = blocks.length > 1 ? ('线路' + (bi + 1)) : '播放';
      const list = [];
      for (let i = 0; i < eps.length; i++) list.push(eps[i].name + '$' + eps[i].path);
      from.push(label);
      urls.push(list.join('#'));
    }
  }
  return { from: from, urls: urls };
}

// ---------- player_aaaa ----------
function extractPlayer(html) {
  if (!html) return null;
  const idx = html.indexOf('player_aaaa');
  if (idx < 0) return null;
  const start = html.indexOf('{', idx);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < html.length; i++) {
    const ch = html.charAt(i);
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, i + 1)); } catch (e) { return null; }
      }
    }
  }
  return null;
}

// ---------- 路由 ----------
let siteExt = '';

async function init(cfg) {
  siteExt = (cfg && cfg.ext) || '';
}

async function home(filter) {
  return JSON.stringify({ class: CLASSES, filters: FILTERS });
}

async function homeVod() {
  const html = await httpGet(BASE + '/', 7000);
  const list = html ? parseVodList(html).slice(0, HOME_PAGE_SIZE) : [];
  return JSON.stringify({ list: list });
}

async function category(tid, pg, filter, extend) {
  const page = pageOf(pg);
  const type = String(tid || 'dianying').trim() || 'dianying';
  const cls = pick(extend, ['class', '类型', '剧情']);
  const area = pick(extend, ['area', '地区']);
  const year = pick(extend, ['year', '年份']);
  const lang = pick(extend, ['lang', '语言']);

  let url = BASE + '/vodshow/id/' + encodeURIComponent(type);
  if (cls) url += '/class/' + encodeURIComponent(cls);
  if (area) url += '/area/' + encodeURIComponent(area);
  if (year) url += '/year/' + encodeURIComponent(year);
  if (lang) url += '/lang/' + encodeURIComponent(lang);
  url += page > 1 ? ('/page/' + page + '.html') : '.html';

  const html = await httpGet(url, 8000);
  if (!html) return JSON.stringify({ page: page, pagecount: 1, limit: LIST_PAGE_SIZE, total: 0, list: [] });

  const list = parseVodList(html);
  const pc = list.length ? pageCount(html, page) : Math.max(1, page);
  return JSON.stringify({
    page: page,
    pagecount: pc,
    limit: list.length || LIST_PAGE_SIZE,
    total: pc * LIST_PAGE_SIZE,
    list: list,
  });
}

async function detail(id) {
  let ids = [];
  if (Array.isArray(id)) ids = id;
  else {
    const s = String(id || '').trim();
    if (!s) return JSON.stringify({ list: [] });
    if (s.charAt(0) === '[') {
      try { const arr = JSON.parse(s); ids = Array.isArray(arr) ? arr : [s]; } catch (e) { ids = [s]; }
    } else ids = s.split('#');
  }

  const out = [];
  for (let k = 0; k < ids.length; k++) {
    let vid = String(ids[k] || '').trim();
    if (!vid) continue;
    const dm = vid.match(/vod\/(\d+)\.html/);
    if (dm) vid = dm[1];
    vid = vid.replace(/^\/+/, '').replace(/\.html$/, '');

    const html = await httpGet(BASE + '/vod/' + vid + '.html', 9000);
    if (!html) continue;

    const vod = {
      vod_id: vid,
      vod_name: '',
      vod_pic: '',
      vod_year: '',
      vod_area: '',
      vod_lang: '',
      vod_remarks: '',
      vod_actor: '',
      vod_director: '',
      vod_class: '',
      vod_content: '',
      vod_play_from: '',
      vod_play_url: '',
    };

    let m = html.match(/<h1[^>]*>([^<]+)<\/h1>/);
    if (m) vod.vod_name = clean(unesc(m[1]));

    m = html.match(/<div[^>]*class="[^"]*module-item-pic[^"]*"[^>]*>[\s\S]*?<img[^>]+data-original="([^"]+)"/);
    if (!m) m = html.match(/<img[^>]+data-original="([^"]+)"[^>]*alt="[^"]*"[^>]*class="[^"]*pic[^"]*"/);
    if (m) {
      const pic = m[1];
      if (pic && pic.indexOf('load.gif') < 0 && pic.indexOf('loading.gif') < 0) vod.vod_pic = imgSrc(absUrl(unesc(pic).trim()));
    }

    const reInfo = /<div[^>]*class="[^"]*module-info-item[^"]*"[^>]*>[\s\S]*?<span[^>]*class="[^"]*module-info-item-title[^"]*"[^>]*>([^<]+)<\/span>[\s\S]*?<div[^>]*class="[^"]*module-info-item-content[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g;
    let im;
    while ((im = reInfo.exec(html)) !== null) {
      const label = clean(im[1]);
      const text = clean(im[2]);
      if (label.indexOf('主演') >= 0) vod.vod_actor = text;
      else if (label.indexOf('导演') >= 0) vod.vod_director = text;
      else if (label.indexOf('类型') >= 0) vod.vod_class = text;
      else if (label.indexOf('地区') >= 0) vod.vod_area = text;
      else if (label.indexOf('年份') >= 0) vod.vod_year = text;
      else if (label.indexOf('语言') >= 0) vod.vod_lang = text;
      else if (label.indexOf('更新') >= 0 || label.indexOf('状态') >= 0) vod.vod_remarks = text;
    }

    m = html.match(/<div[^>]*class="[^"]*module-info-introduction[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    if (m) vod.vod_content = clean(unesc(m[1])).slice(0, 500);

    const pl = collectPlaylist(html);
    if (pl.from.length) {
      vod.vod_play_from = pl.from.join('$$$');
      vod.vod_play_url = pl.urls.join('$$$');
    }
    out.push(vod);
  }
  return JSON.stringify({ list: out });
}

async function search(wd, quick, pg) {
  const page = pageOf(pg);
  const word = String(wd || '').trim();
  if (!word) return JSON.stringify({ page: page, pagecount: page, limit: 20, total: 0, list: [] });

  const url = BASE + '/index.php/ajax/suggest?mid=1&wd=' + encodeURIComponent(word) + '&page=' + page;
  const txt = await httpGet(url, 9000);
  if (!txt) return JSON.stringify({ page: page, pagecount: 1, limit: 20, total: 0, list: [] });

  let data = null;
  try { data = JSON.parse(txt); } catch (e) { data = null; }
  if (!data || data.code !== 1) return JSON.stringify({ page: page, pagecount: 1, limit: 20, total: 0, list: [] });

  const list = [];
  const raw = Array.isArray(data.list) ? data.list : [];
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i] || {};
    const vid = String(it.id === undefined ? '' : it.id).trim();
    if (!vid) continue;
    list.push({
      vod_id: vid,
      vod_name: clean(it.name),
      vod_pic: imgSrc(absUrl(it.pic)),
      vod_remarks: '',
    });
  }
  return JSON.stringify({
    page: page,
    pagecount: parseInt(data.pagecount, 10) || 1,
    limit: parseInt(data.limit, 10) || 20,
    total: parseInt(data.total, 10) || list.length,
    list: list,
  });
}

// /jx/api.php 同一 vid 会随机返回两种密文：urlmode=1 可本地解出 m3u8；urlmode=2 是另一套
// 密文（240 字节随机串，本地无解），只能换一次请求重新要；实测 urlmode=1 占多数，重试 8 次足够
const PLAY_TRY = 6;
const urlCache = {};
const URL_CACHE_MS = 10 * 60 * 1000;

async function play(flag, id, flags) {
  const raw = String(id || '').trim();
  if (!raw) throw new Error('剧圈圈播放参数为空');

  if (/\.(m3u8|mp4|flv|ts)(\?|#|$)/i.test(raw)) {
    return JSON.stringify({ parse: 0, url: raw, header: { 'User-Agent': UA, Referer: REFERER } });
  }

  let playUrl;
  if (raw.indexOf('http') === 0) playUrl = raw;
  else if (raw.indexOf('/play/') === 0) playUrl = BASE + raw;
  else if (raw.indexOf('/') === 0) playUrl = BASE + raw;
  else playUrl = BASE + '/play/' + raw.replace(/\.html$/, '') + '.html';

  const cached = urlCache[raw];
  if (cached && Date.now() - cached.at < URL_CACHE_MS) {
    return JSON.stringify({ parse: 0, url: cached.url, header: { 'User-Agent': UA, Referer: REFERER } });
  }

  const html = await httpGet(playUrl, 11000);
  const player = extractPlayer(html);

  if (player && player.url) {
    const enc0 = String(player.url);
    for (let attempt = 0; attempt < PLAY_TRY; attempt++) {
      const apiText = await httpPostForm(BASE + '/jx/api.php', 'vid', enc0, 11000);
      if (!apiText) continue;
      let data = null;
      try { data = JSON.parse(apiText); } catch (e) { data = null; }
      if (!data || data.code !== 200 || !data.data || !data.data.url) {
        if (data) console.log('剧圈圈 api.php code=' + data.code + ' 响应=' + apiText.slice(0, 120));
        continue;
      }
      const encUrl = String(data.data.url);
      // urlmode=2 解不出，直接换一次
      if (data.data.urlmode !== undefined && data.data.urlmode !== 1) continue;
      const real = signDecrypt(encUrl);
      if (real && real.indexOf('http') === 0) {
        urlCache[raw] = { at: Date.now(), url: real };
        return JSON.stringify({ parse: 0, url: real, header: { 'User-Agent': UA, Referer: REFERER } });
      }
    }
    console.log('剧圈圈 ' + PLAY_TRY + ' 次均未拿到可解密 url，降级嗅探：' + playUrl);
  }

  // 降级：交给客户端嗅探 play 页
  return JSON.stringify({ parse: 1, url: playUrl, header: { 'User-Agent': UA, Referer: REFERER } });
}

function __jsEvalReturn() {
  return {
    init: init,
    home: home,
    homeVod: homeVod,
    category: category,
    detail: detail,
    play: play,
    search: search,
  };
}

globalThis.__jsEvalReturn = __jsEvalReturn;
