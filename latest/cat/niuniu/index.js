// 牛牛源┃独播影视（独播库 api.dbokutv.com）— T3 爬虫源版（DsPlayer / TVBox 通用 js 方言）
// 与 niuniu_duboku.js 同协议、同频道、同筛选槽位；区别仅在运行时：
//   catopen 版用 Node https + fastify 路由；本版用宿主全局 req()，导出 __jsEvalReturn()
// 运行时依赖（宿主提供）：req(url, {headers, timeout, method, data}) -> {content:string}
// 不依赖 Buffer / Node 模块，base64 与 BigInt 均用纯 JS 实现，可在 QuickJS 里跑

const BASE = 'https://api.dbokutv.com';
const REFERER = 'https://www.duboku.tv/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/118.0.0.0 Safari/537.36';
const PAGE_LIMIT = 48;
const TIMEOUT = 10000;

const CS_SIGN = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const CS_TOKEN = 'XYZ0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVW';

const CLASSES = [
  { type_id: '1', type_name: '电影' },
  { type_id: '2', type_name: '连续剧' },
  { type_id: '13', type_name: '陆剧' },
  { type_id: '20', type_name: '港剧' },
  { type_id: '15', type_name: '日韩剧' },
  { type_id: '14', type_name: '台泰剧' },
  { type_id: '21', type_name: '短剧' },
  { type_id: '3', type_name: '综艺' },
  { type_id: '4', type_name: '动漫' },
];

// 12 槽分类路径：type-area-sort-genre-lang-letter-?-?-page-?-?-year
const SLOT = { area: 1, sort: 2, genre: 3, lang: 4, letter: 5, page: 8, year: 11 };
const FILTER_CLASS = [
  { key: 'genre', name: '剧情' },
  { key: 'area', name: '地区' },
  { key: 'year', name: '年份' },
  { key: 'lang', name: '语言' },
  { key: 'letter', name: '字母' },
  { key: 'sort', name: '排序' },
];
const CN_OF_KEY = { genre: '剧情', area: '地区', year: '年份', lang: '语言', letter: '字母', sort: '排序' };
const KEY_OF_CN = { '剧情': 'genre', '地区': 'area', '年份': 'year', '语言': 'lang', '字母': 'letter', '排序': 'sort' };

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
    else if (b < 0xe0) {
      out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[++i] & 0x3f));
    } else if (b < 0xf0) {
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

function b64enc(str) {
  const bytes = utf8Bytes(String(str));
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
    const has1 = i + 1 < bytes.length, has2 = i + 2 < bytes.length;
    const n = (b0 << 16) | ((has1 ? b1 : 0) << 8) | (has2 ? b2 : 0);
    out += B64S[(n >> 18) & 63] + B64S[(n >> 12) & 63];
    out += has1 ? B64S[(n >> 6) & 63] : '=';
    out += has2 ? B64S[n & 63] : '=';
  }
  return out;
}

function b64dec(s) {
  let t = String(s || '').replace(/[^A-Za-z0-9+/=]/g, '');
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
  return bytesUtf8(bytes);
}

// ---------- Java Random（与站点客户端同源，ssid 可复算） ----------
// 纯 number 实现：48 位状态拆成 3 个 16 位字，避免 BigInt（部分宿主 JS 引擎不支持）
// 乘数 0x5DEECE66D 拆成 [高, 中, 低] = [0x0005, 0xDEEC, 0xE66D]（不能直接对 >32bit 的数做 >>）
const LCG_MUL_HI = 0x0005;
const LCG_MUL_MID = 0xdeec;
const LCG_MUL_LO = 0xe66d;
const LCG_ADD = 0xb;

function mulAddMod48(state, add) {
  // state 为 [hi, mid, lo]（各 16 位），返回 (state * 0x5DEECE66D + add) mod 2^48
  const limbs = [0, 0, 0, 0, 0, 0];
  const parts = [state[2], state[1], state[0]]; // lo, mid, hi
  const muls = [LCG_MUL_LO, LCG_MUL_MID, LCG_MUL_HI]; // lo, mid, hi
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      limbs[i + j] += parts[i] * muls[j];
    }
  }
  limbs[0] += add;
  for (let i = 0; i < limbs.length - 1; i++) {
    const carry = Math.floor(limbs[i] / 65536);
    limbs[i] -= carry * 65536;
    limbs[i + 1] += carry;
  }
  return [limbs[2], limbs[1], limbs[0]]; // 取低 3 个字 => mod 2^48
}

function javaRandom(seed) {
  const now = Number(seed);
  const lo0 = now % 65536;
  const mid0 = Math.floor(now / 65536) % 65536;
  const hi0 = Math.floor(now / 4294967296) % 65536;
  // seed ^ 0x5DEECE66D 后取 48 位
  let st = [
    hi0 ^ LCG_MUL_HI,
    mid0 ^ LCG_MUL_MID,
    lo0 ^ LCG_MUL_LO,
  ];
  return {
    next(bits) {
      st = mulAddMod48(st, LCG_ADD);
      const v = st[0] * 4294967296 + st[1] * 65536 + st[2]; // 0..2^48-1
      return Math.floor(v / Math.pow(2, 48 - bits));
    },
    nextInt(bound) {
      const n = Number(bound);
      while (true) {
        const bits = this.next(31);
        const val = bits % n;
        if (bits - val + (n - 1) >= 0) return val;
      }
    },
  };
}

function pick(len, charset, rand) {
  let out = '';
  for (let i = 0; i < len; i++) out += charset[rand.nextInt(charset.length)];
  return out;
}

function signQuery(nowMs) {
  const now = nowMs || Date.now();
  const sec = Math.floor(now / 1000);
  const n = javaRandom(sec).nextInt(800000000);
  const c = String(100000000 + n) + String(900000000 - n);
  const o = String(now);
  let merged = '';
  const common = Math.min(c.length, o.length);
  for (let i = 0; i < common; i++) merged += c[i] + o[i];
  if (c.length > common) merged += c.slice(common);
  const ssid = b64enc(merged).replace(/=/g, '.').replace(/\+/g, '-').replace(/\//g, '_');
  const sign = pick(60, CS_SIGN, javaRandom(sec + 60));
  const token = pick(38, CS_TOKEN, javaRandom(sec + 38));
  return 'sign=' + sign + '&ssid=' + ssid + '&token=' + token;
}

// ---------- id 载荷：每 10 字符倒序 + '.' 换 '=' ----------
function decodePayload(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  let flipped = '';
  for (let i = 0; i < s.length; i += 10) flipped += s.slice(i, i + 10).split('').reverse().join('');
  return b64dec(flipped.replace(/\./g, '=').replace(/-/g, '+').replace(/_/g, '/'));
}

function encodePayload(text) {
  const b64 = b64enc(String(text || '')).replace(/=/g, '.').replace(/\+/g, '-').replace(/\//g, '_');
  let flipped = '';
  for (let i = 0; i < b64.length; i += 10) flipped += b64.slice(i, i + 10).split('').reverse().join('');
  return flipped;
}

// ---------- HTTP ----------
async function apiGet(path) {
  const clean = String(path || '').charAt(0) === '/' ? String(path) : '/' + String(path);
  const url = BASE + clean + (clean.indexOf('?') >= 0 ? '&' : '?') + signQuery();
  const res = await req(url, {
    headers: { 'User-Agent': UA, Referer: REFERER, Accept: '*/*' },
    timeout: TIMEOUT,
  });
  const text = res && typeof res.content === 'string' ? res.content : String(res || '');
  if (!text) throw new Error('独播库空响应：' + clean);
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error('独播库返回非 JSON ' + clean + '：' + text.slice(0, 60));
  }
  if (data && data.Code && String(data.Code) !== '0' && String(data.Code) !== '200') {
    throw new Error('独播库 Code=' + data.Code + ' ' + clean);
  }
  return data;
}

// ---------- 映射 ----------
function toVodItem(raw) {
  if (!raw) return null;
  const name = String(raw.Name || '').trim();
  const detailPath = decodePayload(raw.DId || raw.DuId);
  if (!name || !detailPath) return null;
  return {
    vod_id: detailPath,
    vod_name: name,
    vod_pic: decodePayload(raw.TnId || raw.TuId) || '',
    vod_remarks: String(raw.Tag || (raw.Rating ? raw.Rating + '分' : '')).trim(),
  };
}

function flattenSections(sections) {
  const list = [];
  const arr = Array.isArray(sections) ? sections : [];
  for (let i = 0; i < arr.length; i++) {
    const items = Array.isArray(arr[i] && arr[i].VodList) ? arr[i].VodList : [];
    for (let j = 0; j < items.length; j++) {
      const vod = toVodItem(items[j]);
      if (vod) list.push(vod);
    }
  }
  return list;
}

function buildShowPath(opt) {
  const o = opt || {};
  const slots = new Array(12);
  for (let i = 0; i < 12; i++) slots[i] = '';
  slots[0] = String(o.type || '1');
  slots[SLOT.area] = o.area || '';
  slots[SLOT.sort] = o.sort || '';
  slots[SLOT.genre] = o.genre || '';
  slots[SLOT.lang] = o.lang || '';
  slots[SLOT.letter] = o.letter || '';
  slots[SLOT.page] = String(o.page || 1);
  slots[SLOT.year] = o.year || '';
  return '/vodshow/' + slots.map(function (s) { return encodeURIComponent(s); }).join('-');
}

// ---------- 筛选（首页取一次，20 分钟缓存） ----------
let filterCache = { at: 0, filters: null };
const FILTER_TTL = 20 * 60 * 1000;

async function loadFilters() {
  const now = Date.now();
  if (filterCache.filters && now - filterCache.at < FILTER_TTL) return filterCache.filters;
  const res = await apiGet(buildShowPath({ type: 1, page: 1 }));
  const groups = Array.isArray(res && res.FilterList) ? res.FilterList : [];
  const byClass = {};
  for (let i = 0; i < groups.length; i++) {
    const cls = String((groups[i] && groups[i].Class) || '').trim();
    if (!cls) continue;
    const optList = Array.isArray(groups[i].OptionList) ? groups[i].OptionList : [];
    const opts = [];
    for (let j = 0; j < optList.length; j++) {
      const v = String((optList[j] && optList[j].Option) || '').trim();
      if (v) opts.push({ n: v, v: v });
    }
    if (opts.length) byClass[cls] = opts;
  }
  const filters = {};
  for (let i = 0; i < CLASSES.length; i++) {
    const c = CLASSES[i];
    const arr = [];
    for (let k = 0; k < FILTER_CLASS.length; k++) {
      const f = FILTER_CLASS[k];
      const opts = byClass[f.name];
      if (opts && opts.length) arr.push({ key: f.key, name: f.name, value: opts });
    }
    filters[c.type_id] = arr;
  }
  filterCache = { at: now, filters: filters };
  return filters;
}

function extendValue(extend, key, cn) {
  if (!extend) return '';
  const v1 = extend[key];
  if (v1 !== undefined && v1 !== null && String(v1).trim() !== '') return String(v1).trim();
  const v2 = extend[cn];
  if (v2 !== undefined && v2 !== null && String(v2).trim() !== '') return String(v2).trim();
  return '';
}

function pageOf(v) {
  const n = parseInt(v, 10);
  return n > 0 ? n : 1;
}

// ---------- 路由 ----------
let siteExt = '';

async function init(cfg) {
  siteExt = (cfg && cfg.ext) || '';
}

async function home(filter) {
  let filters = {};
  try {
    filters = await loadFilters();
  } catch (e) {
    console.log('牛牛源 取筛选失败：' + (e && e.message ? e.message : e));
  }
  return JSON.stringify({ class: CLASSES, filters: filters });
}

async function homeVod() {
  const sections = await apiGet('/home');
  return JSON.stringify({ list: flattenSections(sections) });
}

async function category(tid, pg, filter, extend) {
  const type = String(tid || '1').trim() || '1';
  const page = pageOf(pg);
  const path = buildShowPath({
    type: type,
    area: extendValue(extend, 'area', '地区'),
    sort: extendValue(extend, 'sort', '排序'),
    genre: extendValue(extend, 'genre', '剧情'),
    lang: extendValue(extend, 'lang', '语言'),
    letter: extendValue(extend, 'letter', '字母'),
    page: page,
    year: extendValue(extend, 'year', '年份'),
  });
  const res = await apiGet(path);
  const rawList = Array.isArray(res && res.VodList) ? res.VodList : [];
  const list = [];
  for (let i = 0; i < rawList.length; i++) {
    const vod = toVodItem(rawList[i]);
    if (vod) list.push(vod);
  }
  const hasMore = list.length >= PAGE_LIMIT;
  return JSON.stringify({
    page: page,
    pagecount: hasMore ? page + 1 : page,
    limit: PAGE_LIMIT,
    total: (page + (hasMore ? 1 : 0) - 1) * PAGE_LIMIT + list.length,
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
      try {
        const arr = JSON.parse(s);
        ids = Array.isArray(arr) ? arr : [s];
      } catch (e) {
        ids = [s];
      }
    } else ids = s.split('#');
  }
  const out = [];
  for (let k = 0; k < ids.length; k++) {
    const raw0 = String(ids[k] || '').trim();
    if (!raw0) continue;
    const path = raw0.charAt(0) === '/' ? raw0 : decodePayload(raw0);
    if (!path) continue;
    const res = await apiGet(path);
    const playlist = Array.isArray(res && res.Playlist) ? res.Playlist : [];
    const episodes = [];
    for (let i = 0; i < playlist.length; i++) {
      const ep = playlist[i] || {};
      const playPath = decodePayload(ep.VId || ep.VuId);
      if (!playPath) continue;
      const label = String(ep.EpisodeName || '').trim() || ('第' + (i + 1) + '集');
      episodes.push(label + '$' + playPath);
    }
    out.push({
      vod_id: path,
      vod_name: String((res && res.Name) || '').trim(),
      vod_pic: decodePayload(res && res.TnId) || '',
      vod_content: String((res && res.Description) || '').trim(),
      vod_year: String((res && res.ReleaseYear) || '').trim(),
      vod_area: String((res && res.Region) || '').trim(),
      vod_actor: String((res && res.Actor) || '').trim(),
      vod_director: String((res && res.Director) || '').trim(),
      vod_play_from: '独播库',
      vod_play_url: episodes.join('#'),
    });
  }
  return JSON.stringify({ list: out });
}

async function play(flag, id, flags) {
  const raw = String(id || '').trim();
  if (!raw) throw new Error('独播库播放参数为空');
  const path = raw.charAt(0) === '/' ? raw : decodePayload(raw);
  const res = await apiGet(path);
  const url = decodePayload(res && res.HId);
  if (!url) throw new Error('独播库未取到播放地址');
  return JSON.stringify({
    parse: 0,
    url: url,
    header: { 'User-Agent': UA, Referer: REFERER },
  });
}

async function search(wd, quick, pg) {
  const word = String(wd || '').trim();
  const page = pageOf(pg);
  if (!word) return JSON.stringify({ page: page, pagecount: page, limit: PAGE_LIMIT, total: 0, list: [] });
  const res = await apiGet('/vodsearch?wd=' + encodeURIComponent(word) + '&page=' + page);
  const rawList = Array.isArray(res) ? res : [];
  const list = [];
  for (let i = 0; i < rawList.length; i++) {
    const vod = toVodItem(rawList[i]);
    if (vod) list.push(vod);
  }
  const hasMore = list.length >= PAGE_LIMIT;
  return JSON.stringify({
    page: page,
    pagecount: hasMore ? page + 1 : page,
    limit: PAGE_LIMIT,
    total: (page + (hasMore ? 1 : 0) - 1) * PAGE_LIMIT + list.length,
    list: list,
  });
}

export function __jsEvalReturn() {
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

export { signQuery, decodePayload, encodePayload, buildShowPath, toVodItem, KEY_OF_CN };
