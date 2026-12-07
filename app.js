'use strict';

/* ---------------- 常量 ---------------- */

const EXAMPLES = {
  apple: 'https://music.apple.com/us/album/after-hours/1518220450',
  deezer: 'https://www.deezer.com/album/302127',
  qq: 'https://y.qq.com/n/ryqq/albumDetail/0041WVfh2vtlJE',
  spotify: 'https://open.spotify.com/album/4LH4d3cOWNNsVw41Gqt2kv',
};

const PLACEHOLDER =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600">' +
      '<rect width="100%" height="100%" fill="#eef0f9"/>' +
      '<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" ' +
      'font-family="sans-serif" font-size="30" fill="#9299ad">No Cover</text></svg>'
  );

const CORS_PROXIES = [
  { name: 'AllOrigins', build: (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}` },
  { name: 'CorsProxy', build: (url) => `https://corsproxy.io/?${encodeURIComponent(url)}` },
  { name: 'CodeTabs', build: (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}` },
];

const PLATFORM_LABELS = {
  apple_music: 'Apple Music',
  deezer: 'Deezer',
  qq: 'QQ 音乐',
  spotify: 'Spotify',
};

let currentJson = '';
let currentData = null;

/* ---------------- DOM ---------------- */

const linkForm = document.getElementById('link-form');
const searchForm = document.getElementById('search-form');
const urlInput = document.getElementById('url-input');
const keywordInput = document.getElementById('keyword-input');
const platformSelect = document.getElementById('platform-select');
const appleRegion = document.getElementById('apple-region');
const selfTestButton = document.getElementById('self-test');
const diagnostics = document.getElementById('diagnostics');
const errorBox = document.getElementById('error-box');
const searchResults = document.getElementById('search-results');
const searchSummary = document.getElementById('search-summary');
const searchWarnings = document.getElementById('search-warnings');
const candidateGrid = document.getElementById('candidate-grid');
const result = document.getElementById('result');
const platformBadge = document.getElementById('platform-badge');
const dataLevel = document.getElementById('data-level');
const externalLink = document.getElementById('external-link');
const cover = document.getElementById('cover');
const albumTitle = document.getElementById('album-title');
const albumArtist = document.getElementById('album-artist');
const metaGrid = document.getElementById('meta-grid');
const warningsBox = document.getElementById('warnings');
const trackList = document.getElementById('track-list');
const trackCountLabel = document.getElementById('track-count-label');
const jsonOutput = document.getElementById('json-output');
const copyButton = document.getElementById('copy-json');
const copyIsrcButton = document.getElementById('copy-isrc');
const copyUrlButton = document.getElementById('copy-url');
const copyTracksButton = document.getElementById('copy-tracks');

/* ---------------- 通用工具 ---------------- */

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatDuration(ms) {
  if (!ms || ms <= 0) return '—';
  const total = Math.floor(Number(ms) / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

function formatDate(value) {
  if (!value) return null;
  const text = String(value);
  if (/^\d{4}$/.test(text)) return text;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function upscaleArtwork(url, size = 600) {
  if (!url) return null;
  return String(url).replace(/\/\d+x\d+bb\.(jpg|png)/i, `/${size}x${size}bb.$1`);
}

function setCover(image, src, alt) {
  image.onerror = () => {
    image.onerror = null;
    image.src = PLACEHOLDER;
  };
  image.src = src || PLACEHOLDER;
  image.alt = alt || '专辑封面';
}

function baseResult(platform, id, url, warnings = []) {
  return {
    platform,
    platformLabel: PLATFORM_LABELS[platform] || platform,
    id,
    url,
    title: null,
    artist: null,
    releaseDate: null,
    year: null,
    artwork: null,
    genre: null,
    label: null,
    copyright: null,
    trackCount: null,
    durationMs: null,
    tracks: [],
    dataLevel: null,
    sourceApis: [],
    warnings,
    fetchedAt: new Date().toISOString(),
  };
}

function finalizeResult(result) {
  if (result.releaseDate) {
    const match = String(result.releaseDate).match(/\b(19|20)\d{2}\b/);
    result.year = match ? Number(match[0]) : null;
  }
  return result;
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function clearError() {
  errorBox.textContent = '';
  errorBox.hidden = true;
}

function setBusy(isBusy) {
  document.querySelectorAll('.primary-button').forEach((button) => {
    button.disabled = isBusy;
  });
}

function renderWarningList(container, warnings) {
  container.replaceChildren();
  if (!warnings || !warnings.length) {
    container.hidden = true;
    return;
  }
  const title = document.createElement('strong');
  title.textContent = '提示：';
  const list = document.createElement('ul');
  warnings.forEach((message) => {
    const item = document.createElement('li');
    item.textContent = message;
    list.appendChild(item);
  });
  container.append(title, list);
  container.hidden = false;
}

/* ---------------- 网络请求：按平台选择最可靠的路径 ---------------- */

async function fetchJson(url, timeout = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const text = await response.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`接口返回非 JSON（HTTP ${response.status}）`);
    }
    if (!response.ok) {
      const message = data?.error?.message || data?.error || data?.message || `HTTP ${response.status}`;
      throw new Error(typeof message === 'string' ? message : JSON.stringify(message));
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchViaProxies(url) {
  const failures = [];
  try {
    return await fetchJson(url);
  } catch (error) {
    failures.push(`直连：${error.message}`);
  }

  for (const proxy of CORS_PROXIES) {
    try {
      return await fetchJson(proxy.build(url));
    } catch (error) {
      failures.push(`${proxy.name}：${error.message}`);
    }
  }
  throw new Error(failures.join('；'));
}

function jsonp(url, param = 'callback', timeout = 15000) {
  return new Promise((resolve, reject) => {
    const callbackName = `__albumCb_${Math.random().toString(36).slice(2)}${Date.now()}`;
    const script = document.createElement('script');
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      delete window[callbackName];
      script.remove();
    };
    const finish = (error, data) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(data);
    };
    const timer = setTimeout(() => finish(new Error('JSONP 回调超时')), timeout);

    window[callbackName] = (data) => finish(null, data);
    script.onerror = () => finish(new Error('脚本加载失败'));

    const separator = url.includes('?') ? '&' : '?';
    script.src = `${url}${separator}${param}=${encodeURIComponent(callbackName)}`;
    document.head.appendChild(script);
  });
}

function checkApiError(data) {
  if (data?.error) {
    const error = data.error;
    throw new Error(error.message || `接口错误 ${error.code || error.status || ''}`);
  }
  return data;
}

/* ---------------- Deezer ---------------- */

async function deezerRequest(path, timeout = 10000) {
  const plainUrl = `https://api.deezer.com${path}`;
  const separator = path.includes('?') ? '&' : '?';
  const jsonpUrl = `${plainUrl}${separator}output=jsonp`;
  try {
    // Deezer API 不支持 CORS，但原生支持 JSONP；浏览器里这条路径最可靠。
    return checkApiError(await jsonp(jsonpUrl, 'callback', timeout));
  } catch (jsonpError) {
    try {
      return checkApiError(await fetchViaProxies(plainUrl));
    } catch (fetchError) {
      throw new Error(`JSONP 失败（${jsonpError.message}）；代理也失败（${fetchError.message}）`);
    }
  }
}

function normalizeDeezerCandidate(album) {
  return {
    platform: 'deezer',
    id: String(album.id),
    title: album.title || '未命名专辑',
    artist: album.artist?.name || null,
    year: (album.release_date || '').slice(0, 4) || null,
    artwork: album.cover_medium || album.cover || null,
    url: album.link || `https://www.deezer.com/album/${album.id}`,
  };
}

const ZH_S2T_MAP = {
  '杰': '傑', '伦': '倫', '陈': '陳', '叶': '葉', '国': '國', '华': '華', '荣': '榮',
  '邓': '鄧', '刘': '劉', '张': '張', '学': '學', '孙': '孫', '静': '靜', '苏': '蘇',
  '绿': '綠', '谦': '謙', '泽': '澤', '鹏': '鵬', '飞': '飛', '风': '風', '云': '雲',
  '乐': '樂', '爱': '愛', '听': '聽', '见': '見', '说': '說', '话': '話', '语': '語',
  '台': '臺', '湾': '灣', '韩': '韓', '时': '時', '间': '間', '后': '後', '来': '來',
  '这': '這', '为': '為', '么': '麼', '们': '們', '个': '個', '丽': '麗', '梦': '夢',
  '红': '紅', '黄': '黃', '蓝': '藍', '书': '書', '页': '頁', '网': '網', '视': '視',
  '剧': '劇', '电': '電', '动': '動', '画': '畫', '游': '遊', '戏': '戲', '专': '專',
  '辑': '輯', '录': '錄', '声': '聲', '满': '滿', '亲': '親', '关': '關', '东': '東',
  '马': '馬', '龙': '龍', '齐': '齊', '亚': '亞', '长': '長', '门': '門', '问': '問',
  '闻': '聞', '队': '隊', '阳': '陽', '阴': '陰', '宝': '寶', '钟': '鐘', '银': '銀',
  '铁': '鐵', '铜': '銅', '钱': '錢', '错': '錯', '锋': '鋒', '镜': '鏡', '难': '難',
  '饭': '飯', '饮': '飲', '馆': '館', '验': '驗', '惊': '驚', '怀': '懷', '变': '變',
  '恋': '戀', '战': '戰', '户': '戶', '艺': '藝', '辉': '輝', '煌': '煌', '颖': '穎',
  '玺': '璽', '婕': '婕', '儿': '兒', '妆': '妝', '台': '臺', '岁': '歲', '炽': '熾', '热': '熱',
};

const ARTIST_ALIASES = {
  '周杰伦': 'Jay Chou', '周杰倫': 'Jay Chou', '周傑倫': 'Jay Chou', 'jay chou': 'Jay Chou',
  '林俊杰': 'JJ Lin', '林俊傑': 'JJ Lin',
  '陈奕迅': 'Eason Chan', '陳奕迅': 'Eason Chan',
  '蔡依林': 'Jolin Tsai', '王力宏': 'Leehom Wang',
  '张惠妹': 'A-Mei', '張惠妹': 'A-Mei',
  '孙燕姿': 'Stefanie Sun', '孫燕姿': 'Stefanie Sun',
  '梁静茹': 'Fish Leong', '梁靜茹': 'Fish Leong',
  '五月天': 'Mayday', '苏打绿': 'Sodagreen', '蘇打綠': 'Sodagreen',
  '邓紫棋': 'G.E.M.', '鄧紫棋': 'G.E.M.', 'g.e.m.': 'G.E.M.',
  '李荣浩': 'Li Ronghao', '李榮浩': 'Li Ronghao',
  '薛之谦': 'Joker Xue', '薛之謙': 'Joker Xue',
  '毛不易': 'Mao Buyi', '华晨宇': 'Hua Chenyu', '華晨宇': 'Hua Chenyu',
  '张艺兴': 'Lay Zhang', '張藝興': 'Lay Zhang',
  '鹿晗': 'Lu Han', '易烊千玺': 'Jackson Yee', '易烊千璽': 'Jackson Yee',
  '王一博': 'Wang Yibo', '肖战': 'Xiao Zhan', '肖戰': 'Xiao Zhan',
  '刀郎': 'Dao Lang', '凤凰传奇': 'Phoenix Legend', '鳳凰傳奇': 'Phoenix Legend',
  '刘德华': 'Andy Lau', '劉德華': 'Andy Lau',
  '张学友': 'Jacky Cheung', '張學友': 'Jacky Cheung',
  '张国荣': 'Leslie Cheung', '張國榮': 'Leslie Cheung',
  '梅艳芳': 'Anita Mui', '梅艷芳': 'Anita Mui',
  '容祖儿': 'Joey Yung', '容祖兒': 'Joey Yung',
  '谢霆锋': 'Nicholas Tse', '謝霆鋒': 'Nicholas Tse',
  '任贤齐': 'Richie Jen', '任賢齊': 'Richie Jen',
  '伍佰': 'Wu Bai', 'Beyond': 'Beyond',
};

function toTraditional(text) {
  return String(text || '').split('').map((char) => ZH_S2T_MAP[char] || char).join('');
}

function deezerQueryVariants(keyword) {
  const original = String(keyword || '').trim();
  const traditional = toTraditional(original);
  const variants = [];
  const add = (value) => {
    const text = String(value || '').trim();
    if (text && !variants.includes(text)) variants.push(text);
  };

  const searchText = traditional.toLowerCase();
  Object.keys(ARTIST_ALIASES)
    .sort((a, b) => b.length - a.length)
    .forEach((key) => {
      if (searchText.includes(key.toLowerCase())) add(ARTIST_ALIASES[key]);
    });
  add(traditional);
  add(original);
  return variants;
}

async function searchDeezer(keyword) {
  let lastError = null;
  for (const variant of deezerQueryVariants(keyword)) {
    try {
      const data = await deezerRequest(`/search/album?q=${encodeURIComponent(variant)}&limit=12`);
      const items = (data.data || []).map(normalizeDeezerCandidate);
      if (items.length) return items;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return [];
}

async function parseDeezerUrl(url) {
  const match = url.pathname.match(/\/album\/(\d+)(?:\/|$)/);
  if (!match) throw new Error('没有从这个 Deezer 链接中识别出专辑 ID');
  const id = match[1];
  const result = baseResult('deezer', id, `https://www.deezer.com/album/${id}`);
  result.sourceApis.push('Deezer API');

  const album = await deezerRequest(`/album/${id}`);
  result.title = album.title || null;
  result.artist = album.artist?.name || null;
  result.releaseDate = album.release_date || null;
  result.artwork = album.cover_xl || album.cover_big || album.cover_medium || album.cover || null;
  result.genre = album.genres?.data?.map((item) => item.name).join(' / ') || null;
  result.label = album.label || null;
  result.copyright = album.copyright || null;
  result.trackCount = Number(album.nb_tracks) || null;
  result.durationMs = album.duration ? Number(album.duration) * 1000 : null;
  result.url = album.link || result.url;

  let tracks = [];
  let next = `/album/${id}/tracks?limit=100`;
  let pages = 0;
  try {
    while (next && pages < 5) {
      const path = next.startsWith('http') ? next.replace('https://api.deezer.com', '') : next;
      const page = await deezerRequest(path);
      tracks.push(...(page.data || []));
      next = page.next || null;
      pages += 1;
    }
  } catch (error) {
    result.warnings.push(`曲目列表获取失败：${error.message}`);
  }

  result.tracks = tracks.map((track, index) => ({
    position: Number(track.track_position ?? index + 1),
    title: track.title || track.title_version || '未命名曲目',
    artist: track.artist?.name || album.artist?.name || null,
    durationMs: track.duration ? Number(track.duration) * 1000 : null,
    previewUrl: track.preview || null,
    isrc: track.isrc || null,
    id: track.id ? String(track.id) : null,
  }));
  result.trackCount = result.trackCount || result.tracks.length || null;
  result.dataLevel = '完整（Deezer 开放 API）';
  const missingIsrc = result.tracks.filter((track) => !track.isrc).length;
  if (missingIsrc) result.warnings.push(`${missingIsrc} 首曲目没有返回 ISRC。`);
  return finalizeResult(result);
}

/* ---------------- ISRC 补齐 ---------------- */

function normalizeMatchText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function trackMatchScore(targetTitle, targetArtist, candidateTitle, candidateArtist) {
  const title = normalizeMatchText(targetTitle);
  const candidate = normalizeMatchText(candidateTitle);
  const artist = normalizeMatchText(targetArtist);
  const candidateArtistName = normalizeMatchText(candidateArtist);
  let score = 0;
  if (title && candidate) {
    if (title === candidate) score += 6;
    else if (candidate.includes(title) || title.includes(candidate)) score += 3;
  }
  if (artist && candidateArtistName) {
    if (artist === candidateArtistName) score += 4;
    else if (candidateArtistName.includes(artist) || artist.includes(candidateArtistName)) score += 2;
  }
  return score;
}

const isrcCache = new Map();

async function lookupIsrc(title, artist) {
  const query = [artist, title].filter(Boolean).join(' ');
  if (!query) return null;
  const cacheKey = `${normalizeMatchText(artist)}|${normalizeMatchText(title)}`;
  if (isrcCache.has(cacheKey)) return isrcCache.get(cacheKey);

  try {
    const data = await deezerRequest(`/search/track?q=${encodeURIComponent(query)}&limit=5`, 7000);
    let best = null;
    let bestScore = 0;
    (data.data || []).forEach((item) => {
      if (!item.isrc) return;
      const score = trackMatchScore(title, artist, item.title, item.artist?.name);
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    });
    const isrc = bestScore >= 5 ? best.isrc : null;
    isrcCache.set(cacheKey, isrc);
    return isrc;
  } catch {
    isrcCache.set(cacheKey, null);
    return null;
  }
}

async function enrichIsrc(tracks, albumArtist) {
  const queue = tracks.filter((track) => !track.isrc);
  if (!queue.length) return;
  const workers = Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const track = queue.shift();
      track.isrc = await lookupIsrc(track.title, track.artist || albumArtist);
    }
  });
  await Promise.all(workers);
}

/* ---------------- Apple Music / iTunes ---------------- */

async function appleRequest(url) {
  try {
    // iTunes API 返回 Access-Control-Allow-Origin: *，优先直连。
    return checkApiError(await fetchJson(url));
  } catch (fetchError) {
    const failures = [`直连：${fetchError.message}`];
    try {
      return checkApiError(await jsonp(url, 'callback', 8000));
    } catch (jsonpError) {
      failures.push(`JSONP：${jsonpError.message}`);
    }
    for (const proxy of CORS_PROXIES) {
      try {
        return checkApiError(await fetchJson(proxy.build(url)));
      } catch (error) {
        failures.push(`${proxy.name}：${error.message}`);
      }
    }
    throw new Error(failures.join('；'));
  }
}

function normalizeAppleCandidate(album) {
  return {
    platform: 'apple_music',
    id: String(album.collectionId),
    title: album.collectionName || '未命名专辑',
    artist: album.artistName || null,
    year: (album.releaseDate || '').slice(0, 4) || null,
    artwork: upscaleArtwork(album.artworkUrl100, 300),
    url: album.collectionViewUrl || `https://music.apple.com/us/album/${album.collectionId}`,
  };
}

async function searchApple(keyword, country = 'us') {
  const params = new URLSearchParams({
    term: keyword,
    entity: 'album',
    limit: '12',
    country,
    media: 'music',
  });
  const data = await appleRequest(`https://itunes.apple.com/search?${params.toString()}`);
  return (data.results || []).map(normalizeAppleCandidate);
}

function extractAppleId(url) {
  const parts = url.pathname.split('/').filter(Boolean);
  const albumIndex = parts.findIndex((part) => part.toLowerCase() === 'album');
  let id = null;
  if (albumIndex >= 0) {
    id = parts.slice(albumIndex + 1).find((part) => /^\d+$/.test(part)) || null;
  }
  if (!id && url.searchParams.get('i')) id = url.searchParams.get('i');
  return id;
}

function buildLookupUrl(id, country, withSongs) {
  const params = new URLSearchParams({ id: String(id), country, media: 'music' });
  if (withSongs) {
    params.set('entity', 'song');
    params.set('limit', '200');
  }
  return `https://itunes.apple.com/lookup?${params.toString()}`;
}

async function parseAppleUrl(url) {
  const id = extractAppleId(url);
  if (!id) throw new Error('没有从这个 Apple Music 链接中识别出专辑 ID');

  const parts = url.pathname.split('/').filter(Boolean);
  const hasRegion = /^[a-z]{2}$/i.test(parts[0] || '') && parts[0].toLowerCase() !== 'album';
  const country = hasRegion ? parts[0].toLowerCase() : (appleRegion?.value || 'us');

  const result = baseResult('apple_music', id, url.toString());
  result.sourceApis.push('iTunes Search API');

  let lookup = await appleRequest(buildLookupUrl(id, country, true));
  let collection = lookup.results?.find((item) => item.wrapperType === 'collection');
  let songs = (lookup.results || []).filter((item) => item.wrapperType === 'track' && item.kind === 'song');

  if (!collection) {
    const track = songs[0] || lookup.results?.find((item) => item.wrapperType === 'track');
    if (track?.collectionId) {
      lookup = await appleRequest(buildLookupUrl(track.collectionId, country, true));
      collection = lookup.results?.find((item) => item.wrapperType === 'collection');
      songs = (lookup.results || []).filter((item) => item.wrapperType === 'track' && item.kind === 'song');
      result.id = String(track.collectionId);
    }
  }

  if (!collection && !lookup.results?.length) {
    lookup = await appleRequest(buildLookupUrl(id, country, false));
    collection = lookup.results?.find((item) => item.wrapperType === 'collection');
  }

  if (!collection && !lookup.results?.length && country !== 'us') {
    result.warnings.push(`${country} 区没有找到结果，已尝试美区。`);
    lookup = await appleRequest(buildLookupUrl(id, 'us', true));
    collection = lookup.results?.find((item) => item.wrapperType === 'collection');
    songs = (lookup.results || []).filter((item) => item.wrapperType === 'track' && item.kind === 'song');
  }

  const source = collection || songs[0];
  if (!source) throw new Error('iTunes Search API 没有找到该专辑，可能是区域限制或链接无效');

  result.title = source.collectionName || source.trackName || null;
  result.artist = source.artistName || null;
  result.releaseDate = source.releaseDate || null;
  result.artwork = upscaleArtwork(source.artworkUrl100 || songs[0]?.artworkUrl100, 600);
  result.genre = source.primaryGenreName || null;
  result.copyright = source.copyright || null;
  result.url = collection?.collectionViewUrl || result.url;
  result.trackCount = Number(collection?.trackCount) || songs.length || null;
  result.durationMs = songs.reduce((sum, song) => sum + (song.trackTimeMillis || 0), 0) || null;
  result.tracks = songs
    .sort((a, b) => (a.trackNumber || 0) - (b.trackNumber || 0))
    .map((song, index) => ({
      position: Number(song.trackNumber || index + 1),
      title: song.trackName || '未命名曲目',
      artist: song.artistName || null,
      durationMs: song.trackTimeMillis ? Number(song.trackTimeMillis) : null,
      previewUrl: song.previewUrl || null,
      isrc: null,
      id: song.trackId ? String(song.trackId) : null,
    }));
  result.dataLevel = result.tracks.length ? '完整（iTunes Search API）' : '基础（iTunes Search API）';
  if (!collection) result.warnings.push('未获取到专辑主体，当前结果由单曲关联信息推断。');

  if (result.tracks.length) {
    await enrichIsrc(result.tracks, result.artist);
    const missingIsrc = result.tracks.filter((track) => !track.isrc).length;
    if (missingIsrc) {
      result.warnings.push(`${missingIsrc} 首曲目的 ISRC 未找到（iTunes 不提供 ISRC，已尝试从 Deezer 曲目库匹配）。`);
      result.sourceApis.push('Deezer ISRC 匹配');
    } else {
      result.sourceApis.push('Deezer ISRC 匹配');
    }
  }
  return finalizeResult(result);
}

/* ---------------- QQ 音乐 ---------------- */

function checkQQApiError(data) {
  if (!data) throw new Error('接口无返回');
  if (typeof data.code === 'number' && data.code !== 0) {
    throw new Error(data.message || `接口错误 ${data.code}`);
  }
  return data;
}

async function qqRequest(path, timeout = 10000) {
  const url = `https://c.y.qq.com${path}`;
  try {
    // QQ 音乐网页接口原生支持 jsonpCallback，浏览器里走 JSONP 最可靠。
    return checkQQApiError(await jsonp(url, 'jsonpCallback', timeout));
  } catch (jsonpError) {
    try {
      return checkQQApiError(await fetchViaProxies(url));
    } catch (proxyError) {
      throw new Error(`JSONP 失败（${jsonpError.message}）；代理也失败（${proxyError.message}）`);
    }
  }
}

function qqArtwork(mid) {
  if (!mid) return null;
  return `https://y.gtimg.cn/music/photo_new/T002R800x800M000${mid}_1.jpg`;
}

function normalizeQQCandidate(album) {
  const mid = album.albumMID || album.albummid || '';
  return {
    platform: 'qq',
    id: String(album.albumID || mid),
    title: album.albumName || album.albumname || '未命名专辑',
    artist: album.singerName || album.singername || null,
    year: (album.publicTime || album.aDate || '').slice(0, 4) || null,
    artwork: qqArtwork(mid),
    url: `https://y.qq.com/n/ryqq/albumDetail/${mid}`,
  };
}

async function searchQQ(keyword) {
  const params = new URLSearchParams({
    w: keyword,
    t: '8', // 8 = 专辑
    p: '1',
    n: '12',
    format: 'jsonp',
  });
  const data = await qqRequest(`/soso/fcgi-bin/client_search_cp?${params.toString()}`);
  return (data.data?.album?.list || []).map(normalizeQQCandidate);
}

function extractQQMid(url) {
  const pathMatch = url.pathname.match(/\/albumDetail\/([A-Za-z0-9]+)/i)
    || url.pathname.match(/\/album\/([A-Za-z0-9]+)/i);
  if (pathMatch) return pathMatch[1];
  return url.searchParams.get('albummid') || url.searchParams.get('mid') || null;
}

async function parseQQUrl(url) {
  const mid = extractQQMid(url);
  if (!mid) throw new Error('没有从 QQ 音乐链接中识别出专辑 ID');

  const result = baseResult('qq', mid, `https://y.qq.com/n/ryqq/albumDetail/${mid}`);
  result.sourceApis.push('QQ 音乐公开接口');

  const data = await qqRequest(
    `/v8/fcg-bin/fcg_v8_album_info_cp.fcg?albummid=${encodeURIComponent(mid)}&platform=yqq&format=jsonp`
  );
  const album = data.data || {};
  const tip = album.albumTips ? String(album.albumTips).replace(/\s+/g, ' ').trim() : '';
  const albumName = album.name || album.albumname;
  if (data.code !== 0 || !albumName) {
    throw new Error(tip || 'QQ 音乐没有返回该专辑，可能是链接无效或版权限制');
  }

  result.title = albumName || null;
  result.artist = album.singername || null;
  result.releaseDate = album.aDate || null;
  result.artwork = qqArtwork(mid);
  result.genre = album.genre || null;
  result.label = album.company || null;
  if (tip) result.warnings.push(tip);

  const list = album.list || [];
  result.tracks = list.map((song, index) => ({
    position: Number(song.belongCD || index + 1),
    title: song.songname || song.songorig || '未命名曲目',
    artist: (song.singer || []).map((item) => item.name).filter(Boolean).join(' / ') || album.singername || null,
    durationMs: song.interval ? Number(song.interval) * 1000 : null,
    previewUrl: null,
    isrc: null,
    id: song.songmid || (song.songid ? String(song.songid) : null),
  }));
  result.trackCount = Number(album.total_song_num || album.cur_song_num) || result.tracks.length || null;
  result.durationMs = result.tracks.reduce((sum, track) => sum + (track.durationMs || 0), 0) || null;
  result.dataLevel = result.tracks.length ? '完整（QQ 音乐公开接口）' : '基础（QQ 音乐公开接口）';

  if (result.tracks.length) {
    await enrichIsrc(result.tracks, result.artist);
    result.sourceApis.push('Deezer ISRC 匹配');
    const missingIsrc = result.tracks.filter((track) => !track.isrc).length;
    if (missingIsrc) {
      result.warnings.push(`${missingIsrc} 首曲目的 ISRC 未找到（已尝试从 Deezer 曲目库按艺术家与曲名匹配）。`);
    }
  }
  return finalizeResult(result);
}

/* ---------------- Spotify ---------------- */

const SPOTIFY_TOKEN_ENDPOINT =
  'https://open.spotify.com/get_access_token?reason=transport&productType=web_player';
const SPOTIFY_SEARCH_PAGE = 'https://open.spotify.com/search';
const SPOTIFY_EMBED_BASE = 'https://open.spotify.com/embed';

let spotifyTokenCache = { token: null, clientId: null, expiresAt: 0 };

function readManualSpotifyToken() {
  try {
    return (localStorage.getItem('spotify_access_token') || '').trim();
  } catch {
    return '';
  }
}

function writeManualSpotifyToken(token) {
  try {
    if (token) localStorage.setItem('spotify_access_token', token);
    else localStorage.removeItem('spotify_access_token');
  } catch {
    // 隐私模式下可能不可写，忽略即可
  }
}

function readProxyBase() {
  try {
    return (localStorage.getItem('cors_proxy_base') || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/**
 * 支持用 URL 参数直接携带代理地址，例如
 *   https://qcw163.github.io/ssostmusic/?proxy=https://album-proxy.xxx.workers.dev
 * 读取后写入本地存储，并从地址栏移除，避免令牌式地址长期留在历史记录里。
 */
function applyProxyFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const incoming = (params.get('proxy') || '').trim();
    if (!incoming) return;
    writeProxyBase(incoming.replace(/\/+$/, ''));
    params.delete('proxy');
    const query = params.toString();
    const clean = window.location.pathname + (query ? `?${query}` : '') + window.location.hash;
    window.history.replaceState({}, '', clean);
    if (proxyBaseHint) {
      proxyBaseHint.textContent = `已从链接接收代理地址：${incoming}`;
    }
  } catch {
    // 忽略 URL 处理异常
  }
}

function writeProxyBase(value) {
  try {
    if (value) localStorage.setItem('cors_proxy_base', value);
    else localStorage.removeItem('cors_proxy_base');
  } catch {
    // 隐私模式下可能不可写
  }
}

function withProxy(url) {
  const base = readProxyBase();
  if (!base) return url;
  return `${base}/proxy?url=${encodeURIComponent(url)}`;
}

async function fetchTextFlexible(url, options = {}, timeout = 10000, useProxies = true) {
  const attempts = [];
  const proxyBase = readProxyBase();

  // 自建代理优先（能带上 Authorization 头，解决 Spotify 令牌问题）
  if (proxyBase) {
    attempts.push(() => proxyFetch(proxyBase, url, options, timeout));
  }
  attempts.push(() => directFetch(url, options, timeout));

  let lastError = null;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (error) {
      lastError = error;
    }
  }

  if (!useProxies) throw new Error(lastError ? lastError.message : '请求失败');

  for (const proxy of CORS_PROXIES) {
    try {
      const response = await fetch(proxy.build(url), options);
      if (!response.ok) continue;
      const text = await response.text();
      if (text && !looksLikeErrorPage(text)) return text;
    } catch {
      // 换下一个代理
    }
  }
  throw new Error(lastError ? lastError.message : '请求失败');
}

async function directFetch(url, options, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const response = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  clearTimeout(timer);
  if (!response.ok) throw new Error(describeHttpError(response.status, url));
  const text = await response.text();
  if (looksLikeErrorPage(text)) throw new Error(describeErrorPage(text));
  return text;
}

async function proxyFetch(base, url, options, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const response = await fetch(withProxy(url), Object.assign({}, options, { signal: controller.signal }));
  clearTimeout(timer);
  if (!response.ok) throw new Error(`代理返回 HTTP ${response.status}`);
  const text = await response.text();
  if (looksLikeErrorPage(text)) throw new Error(describeErrorPage(text));
  return text;
}

function describeHttpError(status, url) {
  if (status === 403) {
    return `HTTP 403 拒绝访问（${url.includes('get_access_token') ? 'Spotify 要求同站 Cookie，跨域页面无法自动获取令牌' : '被目标站点拒绝'}）`;
  }
  if (status === 429) return 'HTTP 429 请求过于频繁，被限流了';
  return `HTTP ${status}`;
}

function looksLikeErrorPage(text) {
  const head = (text || '').trim().slice(0, 60).toLowerCase();
  // Spotify / S3 风格错误页是 XML
  if (head.startsWith('<?xml')) return true;
  // HTML 只在明确是错误页时才算（正常页面如 embed 页、搜索页都是 HTML）
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
    const sample = (text || '').slice(0, 4000).toLowerCase();
    return (
      sample.includes('<code>accessdenied</code>') ||
      sample.includes('<code>access denied</code>') ||
      /<title>[^<]*error[^<]*<\/title>/.test(sample)
    );
  }
  return false;
}

function describeErrorPage(text) {
  const head = (text || '').trim().slice(0, 200);
  const codeMatch = head.match(/<Code>(\w+)<\/Code>/);
  const messageMatch = head.match(/<Message>([^<]+)<\/Message>/);
  if (codeMatch) {
    return `接口返回了错误页（${codeMatch[1]}${messageMatch ? ' ' + messageMatch[1] : ''}），说明请求已到达对方服务器但被拒绝`;
  }
  return '接口返回了 HTML 错误页而不是数据';
}

async function fetchJsonFlexible(url, options = {}, timeout = 10000, useProxies = true) {
  const text = await fetchTextFlexible(url, options, timeout, useProxies);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('返回内容不是有效 JSON');
  }
}

function extractEmbedToken(html) {
  const match = html.match(/"accessToken"\s*:\s*"([^"]+)"/);
  return match ? match[1] : null;
}

function extractEmbedEntity(html) {
  const match = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return null;
  try {
    const data = JSON.parse(match[1]);
    return data?.props?.pageProps?.state?.data?.entity || null;
  } catch {
    return null;
  }
}

function embedTrackList(entity) {
  if (!entity) return [];
  const list =
    entity.trackList ||
    entity.tracklist ||
    entity.tracks ||
    (entity.visualIdentity && entity.visualIdentity.tracks) ||
    [];
  return Array.isArray(list) ? list : [];
}

function normalizeEmbedTrack(track, index, fallbackArtist) {
  const artists = track.artists || track.artist;
  const names = Array.isArray(artists)
    ? artists.map((item) => (typeof item === 'string' ? item : item && item.name)).filter(Boolean)
    : artists && artists.name
      ? [artists.name]
      : [];
  const duration = track.duration || track.duration_ms || track.durationMs;
  return {
    position: track.trackNumber || track.track_number || track.index || index + 1,
    title: track.title || track.name || '未命名曲目',
    artist: names.length ? names.join(' / ') : fallbackArtist || null,
    durationMs: duration ? Number(duration) : null,
    previewUrl: (track.audioPreview && track.audioPreview.url) || track.previewUrl || null,
    isrc: track.isrc || (track.external_ids && track.external_ids.isrc) || null,
    id: track.id || (track.uri ? String(track.uri).split(':').pop() : null),
    discNumber: track.discNumber || track.disc_number || null,
  };
}

async function fetchSpotifyEmbed(albumId) {
  const url = `${SPOTIFY_EMBED_BASE}/album/${albumId}`;
  const html = await fetchTextFlexible(url, {}, 10000);
  return { html, entity: extractEmbedEntity(html), token: extractEmbedToken(html) };
}

async function resolveSpotifyToken() {
  const manual = readManualSpotifyToken();
  if (manual) return { token: manual, clientId: null, source: '手动输入' };

  if (spotifyTokenCache.token && Date.now() < spotifyTokenCache.expiresAt) {
    return Object.assign({}, spotifyTokenCache, { source: '缓存' });
  }

  // 方式一：从 embed 页面引导匿名令牌（2026 年 Spotify 的实际做法）
  try {
    const embed = await fetchSpotifyEmbed('4LH4d3cOWNNsVw41Gqt2kv');
    if (embed.token) {
      spotifyTokenCache = { token: embed.token, clientId: null, expiresAt: Date.now() + 1800000 };
      return Object.assign({}, spotifyTokenCache, { source: 'embed 页面匿名令牌' });
    }
  } catch {
    // 继续尝试下一条路径
  }

  // 方式二：旧的 Web Player 令牌端点（多数情况下已返回 403）
  try {
    const data = await fetchJsonFlexible(SPOTIFY_TOKEN_ENDPOINT, {}, 5000, false);
    if (data && data.accessToken) {
      const expiresAt = data.accessTokenExpirationTimestampMs || Date.now() + 1800000;
      spotifyTokenCache = { token: data.accessToken, clientId: data.clientId || null, expiresAt };
      return Object.assign({}, spotifyTokenCache, { source: 'Web Player 匿名令牌' });
    }
  } catch {
    // 继续尝试下一条路径
  }

  // 方式三：从 Spotify 搜索页的服务端渲染内容里提取内嵌令牌
  try {
    const html = await fetchTextFlexible(SPOTIFY_SEARCH_PAGE, {}, 8000);
    const tokenMatch = html.match(/"accessToken"\s*:\s*"([^"]+)"/);
    const clientMatch = html.match(/"clientId"\s*:\s*"([^"]+)"/);
    if (tokenMatch) {
      spotifyTokenCache = {
        token: tokenMatch[1],
        clientId: clientMatch ? clientMatch[1] : null,
        expiresAt: Date.now() + 900000,
      };
      return Object.assign({}, spotifyTokenCache, { source: '页面内嵌令牌' });
    }
  } catch {
    // 走手动流程
  }

  throw new Error(
    'Spotify 的 embed 页面无法跨域读取，自动解析失败。' +
      '请在浏览器打开 https://open.spotify.com/embed/album/<专辑ID> 后按 F12 打开控制台，执行 ' +
      '(async()=>{const t=await(await fetch(location.href)).text();const m=t.match(/"accessToken"\\s*:\\s*"([^"]+)"/);' +
      'if(!m)return console.log("未找到令牌");const tk=m[1];console.log("令牌长度",tk.length);' +
      'try{await navigator.clipboard.writeText(tk);console.log("已复制到剪贴板");}catch(e){console.log("自动复制失败，请手动复制这串：",tk);}})() ' +
      '把令牌复制出来，再粘贴到下方「Spotify 访问令牌」输入框。'
  );
}

async function spotifyApi(path) {
  const token = await resolveSpotifyToken();
  const url = `https://api.spotify.com/v1${path}`;
  const headers = { Authorization: `Bearer ${token.token}` };
  const proxyBase = readProxyBase();
  let lastError = null;

  // 自建代理优先：能透传 Authorization 头，直连拿不到令牌时也能工作
  const attempts = [];
  if (proxyBase) attempts.push(() => spotifyFetch(withProxy(url), headers));
  attempts.push(() => spotifyFetch(url, headers));

  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (error) {
      lastError = error;
      if (error.message.includes('令牌已失效')) throw error;
    }
  }

  for (const proxy of CORS_PROXIES) {
    try {
      const response = await fetch(proxy.build(url), { headers });
      if (!response.ok) continue;
      return await response.json();
    } catch {
      // 换下一个代理
    }
  }
  throw lastError || new Error('Spotify 接口请求失败');
}

async function spotifyFetch(url, headers) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const response = await fetch(url, { headers, signal: controller.signal });
  clearTimeout(timer);
  if (response.status === 401) {
    spotifyTokenCache = { token: null, clientId: null, expiresAt: 0 };
    throw new Error('Spotify 令牌已失效或无权限，请重新获取或粘贴新的 Token');
  }
  if (response.status === 403) {
    throw new Error('HTTP 403：Spotify 拒绝了该令牌（embed 页令牌只能用于播放器接口）');
  }
  if (!response.ok) throw new Error(`Spotify 接口返回 HTTP ${response.status}`);
  return await response.json();
}

function extractSpotifyAlbumId(url) {
  const pathMatch = url.pathname.match(/\/album\/([A-Za-z0-9]+)/i);
  if (pathMatch) return pathMatch[1];
  const param = url.searchParams.get('id') || url.searchParams.get('album');
  if (param && /^[A-Za-z0-9]+$/.test(param)) return param;
  const uri = url.searchParams.get('uri') || '';
  const uriMatch = uri.match(/album:([A-Za-z0-9]+)/i);
  if (uriMatch) return uriMatch[1];
  return null;
}

function spotifyArtwork(images, size = 640) {
  if (!images) return null;
  const list = Array.isArray(images) ? images : [images];
  if (!list.length) return null;
  const sorted = list.slice().sort((a, b) => (b.width || 0) - (a.width || 0));
  const best = sorted[0];
  const rawUrl = best && (best.url || best.uri || best.src);
  if (!rawUrl) return null;
  return String(rawUrl).replace(/\/\d+$/, `/${size}`);
}

function spotifyArtistName(artists, fallback) {
  const list = Array.isArray(artists) ? artists : artists ? [artists] : [];
  const names = list
    .map((item) => (typeof item === 'string' ? item : item && item.name))
    .filter(Boolean);
  return names.length ? names.join(' / ') : fallback || null;
}

async function parseSpotifyUrl(url) {
  const albumId = extractSpotifyAlbumId(url);
  if (!albumId) throw new Error('没有从 Spotify 链接中识别出专辑 ID');

  const canonical = `https://open.spotify.com/album/${albumId}`;
  const result = baseResult('spotify', albumId, canonical);

  // 快速路径：embed 页面自带服务端渲染的专辑数据，含曲目时无需任何令牌
  let embedEntity = null;
  try {
    const embed = await fetchSpotifyEmbed(albumId);
    embedEntity = embed.entity;
    if (embed.token && !readManualSpotifyToken()) {
      spotifyTokenCache = { token: embed.token, clientId: null, expiresAt: Date.now() + 1800000 };
    }
    if (embedEntity) {
      result.sourceApis.push('Spotify Embed 页面数据');
      const embedTracks = embedTrackList(embedEntity);
      if (embedTracks.length) {
        const artist = spotifyArtistName(embedEntity.artists);
        result.title = embedEntity.title || embedEntity.name || null;
        result.artist = artist;
        result.releaseDate =
          (embedEntity.releaseDate && (embedEntity.releaseDate.isoString || embedEntity.releaseDate.date)) ||
          embedEntity.releaseDate ||
          null;
        result.artwork = spotifyArtwork(embedEntity.visualIdentity && embedEntity.visualIdentity.image);
        result.tracks = embedTracks.map((track, index) => normalizeEmbedTrack(track, index, artist));
        result.trackCount = embedEntity.trackCount || result.tracks.length || null;
        result.durationMs = result.tracks.reduce((sum, track) => sum + (track.durationMs || 0), 0) || null;
        result.dataLevel = '完整（Spotify Embed SSR）';
        return finalizeResult(result);
      }
    }
  } catch {
    // embed 页面读不到就继续走 Web API
  }

  result.sourceApis.push('Spotify Web API');

  let album;
  try {
    album = await spotifyApi(`/albums/${albumId}`);
  } catch (error) {
    // 降级：oEmbed 至少能拿到标题与封面
    try {
      const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(canonical)}&format=json`;
      const oembed = await fetchJsonFlexible(oembedUrl, {}, 10000);
      const rawTitle = String(oembed.title || '').replace(/\s*-\s*Spotify\s*$/i, '');
      const pieces = rawTitle.split(/\s+-\s+/);
      result.title = pieces[0] || rawTitle || null;
      result.artist =
        pieces.length > 1
          ? pieces.slice(1).join(' - ')
          : oembed.author_name || oembed.author || null;
      result.artwork = oembed.thumbnail_url || null;
      result.dataLevel = '基础（Spotify oEmbed）';
      result.sourceApis.push('Spotify oEmbed');
      result.warnings.push(
        `Spotify Web API 不可用（${error.message}），当前仅返回标题与封面，没有曲目与 ISRC。`
      );
      return finalizeResult(result);
    } catch (fallbackError) {
      throw new Error(`${error.message}；oEmbed 降级也失败（${fallbackError.message}）`);
    }
  }

  result.title = album.name || null;
  result.artist = spotifyArtistName(album.artists);
  result.releaseDate = album.release_date || null;
  result.artwork = spotifyArtwork(album.images);
  result.genre = (album.genres || []).join(', ') || null;
  result.label = album.label || null;
  result.copyright = (album.copyrights || [])
    .map((item) => item.text)
    .filter(Boolean)
    .join(' / ') || null;
  result.albumType = album.album_type || null;

  const items = [];
  let offset = 0;
  let page = null;
  do {
    page = await spotifyApi(`/albums/${albumId}/tracks?limit=50&offset=${offset}`);
    items.push(...(page.items || []));
    offset += (page.items || []).length;
    if (!page.next || !page.items || !page.items.length) break;
  } while (offset < (album.total_tracks || 0) && items.length < 500);

  result.tracks = items.map((item, index) => ({
    position: item.track_number || index + 1,
    title: item.name || '未命名曲目',
    artist: spotifyArtistName(item.artists, result.artist),
    durationMs: item.duration_ms || null,
    previewUrl: null,
    isrc: (item.external_ids && item.external_ids.isrc) || null,
    id: item.id || null,
    discNumber: item.disc_number || null,
  }));
  result.trackCount = album.total_tracks || result.tracks.length || null;
  result.durationMs = result.tracks.reduce((sum, track) => sum + (track.durationMs || 0), 0) || null;
  result.dataLevel = result.tracks.length ? '完整（Spotify Web API）' : '基础（Spotify Web API）';

  const missingIsrc = result.tracks.filter((track) => !track.isrc).length;
  if (missingIsrc) {
    result.warnings.push(`${missingIsrc} 首曲目没有 ISRC（Spotify 本地发行曲目常见这种情况）。`);
  }
  return finalizeResult(result);
}

async function searchSpotify(keyword) {
  const data = await spotifyApi(`/search?q=${encodeURIComponent(keyword)}&type=album&limit=12`);
  return (data.albums && data.albums.items ? data.albums.items : []).map((item) => ({
    platform: 'spotify',
    id: item.id,
    title: item.name || '未命名专辑',
    artist: spotifyArtistName(item.artists),
    year: (item.release_date || '').slice(0, 4) || null,
    artwork: spotifyArtwork(item.images, 300),
    url:
      (item.external_urls && item.external_urls.spotify) ||
      `https://open.spotify.com/album/${item.id}`,
  }));
}

/* ---------------- 链接解析与搜索 ---------------- */

function detectPlatform(url) {
  const host = url.hostname.toLowerCase();
  if (/(^|\.)deezer\.com$/.test(host) || /(^|\.)deezer\.page\.link$/.test(host)) return 'deezer';
  if (/(^|\.)music\.apple\.com$/.test(host) || /(^|\.)itunes\.apple\.com$/.test(host)) return 'apple_music';
  if (/(^|\.)y\.qq\.com$/.test(host) || /^(music|www)\.qq\.com$/.test(host)) return 'qq';
  if (/(^|\.)open\.spotify\.com$/.test(host) || /(^|\.)spotify\.com$/.test(host) || /(^|\.)spot\.lnk\.to$/.test(host)) {
    return 'spotify';
  }
  return null;
}

function normalizeUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) throw new Error('请先粘贴一个专辑链接');
  const spotifyUri = value.match(/^spotify:album:([A-Za-z0-9]+)/i);
  if (spotifyUri) return new URL(`https://open.spotify.com/album/${spotifyUri[1]}`);
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  try {
    return new URL(value);
  } catch {
    throw new Error('链接格式不正确，请检查后重试');
  }
}

async function resolveShortUrl(url) {
  if (!/(^|\.)deezer\.page\.link$/.test(url.hostname.toLowerCase())) return url;
  try {
    const response = await fetch(url.toString(), { redirect: 'follow' });
    if (response.url) return new URL(response.url);
  } catch {
    // 继续尝试代理
  }
  for (const proxy of CORS_PROXIES) {
    try {
      const response = await fetch(proxy.build(url.toString()));
      const text = await response.text();
      const match = text.match(/https?:\/\/(?:www\.)?deezer\.com\/[a-z]{0,3}\/?album\/\d+/);
      if (match) return new URL(match[0]);
    } catch {
      // 换下一个代理
    }
  }
  return url;
}

async function parseUrl(rawUrl) {
  clearError();
  result.hidden = true;
  setBusy(true);
  try {
    const normalized = normalizeUrl(rawUrl);
    const finalUrl = await resolveShortUrl(normalized);
    const platform = detectPlatform(finalUrl);
    if (!platform) throw new Error('目前仅支持 Apple Music、Deezer、QQ 音乐与 Spotify 的专辑链接');

    const parsers = {
      deezer: parseDeezerUrl,
      apple_music: parseAppleUrl,
      qq: parseQQUrl,
      spotify: parseSpotifyUrl,
    };
    const data = await parsers[platform](finalUrl);

    renderResult(data);
    result.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    showError(error.message || '解析失败，请稍后重试');
  } finally {
    setBusy(false);
  }
}

function dedupeCandidates(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = `${item.platform}:${item.title || ''}:${item.artist || ''}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function runSearch(keyword) {
  clearError();
  result.hidden = true;
  searchResults.hidden = true;
  renderWarningList(searchWarnings, []);
  setBusy(true);

  const selected = platformSelect.value;
  const platforms = selected === 'all' ? ['deezer', 'apple_music', 'qq', 'spotify'] : [selected];
  const searchers = {
    deezer: () => searchDeezer(keyword),
    apple_music: () => searchApple(keyword, appleRegion?.value || 'us'),
    qq: () => searchQQ(keyword),
    spotify: () => searchSpotify(keyword),
  };

  const outcomes = await Promise.all(
    platforms.map(async (platform) => {
      try {
        return { platform, items: await searchers[platform]() };
      } catch (error) {
        return { platform, items: [], error: error.message };
      }
    })
  );

  const candidates = [];
  const warnings = [];
  outcomes.forEach((outcome) => {
    if (outcome.error) {
      if (outcome.platform === 'spotify') {
        warnings.push('Spotify 搜索不可用：未取得访问令牌。可在下方粘贴自己的 Access Token 后重试。');
      } else {
        warnings.push(`${PLATFORM_LABELS[outcome.platform]} 搜索失败：${outcome.error}`);
      }
    } else if (!outcome.items.length && outcome.platform === 'deezer') {
      warnings.push('Deezer 没有找到匹配专辑，可试试英文艺人名，或切换到 Apple Music。');
    }
    candidates.push(...outcome.items);
  });

  const unique = dedupeCandidates(candidates);
  searchSummary.textContent = `${unique.length} 个候选`;
  candidateGrid.replaceChildren();

  unique.forEach((candidate) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'candidate-card';
    card.addEventListener('click', () => parseUrl(candidate.url));

    const image = document.createElement('img');
    image.className = 'candidate-cover';
    image.alt = '';
    setCover(image, candidate.artwork, '');

    const badge = document.createElement('span');
    badge.className = `candidate-platform ${candidate.platform}`;
    badge.textContent = PLATFORM_LABELS[candidate.platform];

    const title = document.createElement('span');
    title.className = 'candidate-title';
    title.textContent = candidate.title || '未命名专辑';

    const meta = document.createElement('span');
    meta.className = 'candidate-meta';
    meta.textContent = [candidate.artist, candidate.year].filter(Boolean).join(' · ') || '点击查看详情';

    card.append(image, badge, title, meta);
    candidateGrid.appendChild(card);
  });

  renderWarningList(searchWarnings, warnings);
  searchResults.hidden = false;
  setBusy(false);
  searchResults.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ---------------- 接口自检 ---------------- */

async function selfTest() {
  diagnostics.hidden = false;
  diagnostics.textContent = '正在检测…';
  selfTestButton.disabled = true;

  const tests = [
    {
      name: 'Deezer 搜索',
      run: () => deezerRequest('/search/album?q=discovery&limit=1'),
      count: (data) => (data.data || []).length,
    },
    {
      name: 'iTunes 搜索',
      run: () => appleRequest('https://itunes.apple.com/search?term=discovery&entity=album&limit=1&country=us'),
      count: (data) => (data.results || []).length,
    },
    {
      name: 'QQ 音乐搜索',
      run: () => qqRequest('/soso/fcgi-bin/client_search_cp?w=discovery&t=8&p=1&n=1&format=jsonp'),
      count: (data) => (data.data?.album?.list || []).length,
    },
    {
      name: 'Spotify 令牌与专辑',
      run: () => spotifyApi('/albums/4LH4d3cOWNNsVw41Gqt2kv'),
      count: (data) => (data.tracks ? data.tracks.total : 0),
    },
  ];

  const lines = [];
  for (const test of tests) {
    try {
      const data = await test.run();
      lines.push(`${test.name}：成功，返回 ${test.count(data)} 条`);
    } catch (error) {
      lines.push(`${test.name}：失败，${error.message}`);
    }
  }
  diagnostics.textContent = lines.join('\n');
  selfTestButton.disabled = false;
}

/* ---------------- 详情渲染 ---------------- */

function addMetaItem(label, value) {
  if (value === null || value === undefined || value === '') return;
  const item = document.createElement('div');
  item.className = 'meta-item';

  const labelEl = document.createElement('span');
  labelEl.className = 'meta-label';
  labelEl.textContent = label;

  const valueEl = document.createElement('span');
  valueEl.className = 'meta-value';
  valueEl.textContent = String(value);

  item.append(labelEl, valueEl);
  metaGrid.appendChild(item);
}

function renderTracks(tracks) {
  trackList.replaceChildren();
  if (!tracks || !tracks.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-tracks';
    empty.textContent = '该接口没有返回曲目列表';
    trackList.appendChild(empty);
    trackCountLabel.textContent = '0 首';
    return;
  }

  trackCountLabel.textContent = `${tracks.length} 首`;
  tracks.forEach((track) => {
    const row = document.createElement('div');
    row.className = 'track-row';

    const number = document.createElement('span');
    number.className = 'track-number';
    number.textContent = pad(track.position || 1);

    const titleWrap = document.createElement('span');
    titleWrap.className = 'track-title-wrap';

    const title = document.createElement('span');
    title.className = 'track-title';
    title.textContent = track.title || '未命名曲目';
    titleWrap.appendChild(title);

    if (track.isrc) {
      const isrc = document.createElement('code');
      isrc.className = 'track-isrc';
      isrc.textContent = track.isrc;
      titleWrap.appendChild(isrc);
    }

    const artist = document.createElement('span');
    artist.className = 'track-artist';
    artist.textContent = track.artist || '—';

    const duration = document.createElement('span');
    duration.className = 'track-duration';
    duration.textContent = formatDuration(track.durationMs);

    const preview = document.createElement('span');
    if (track.previewUrl) {
      const link = document.createElement('a');
      link.className = 'track-preview';
      link.href = track.previewUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '试听';
      preview.appendChild(link);
    }

    row.append(number, titleWrap, artist, duration, preview);
    trackList.appendChild(row);
  });
}

function renderResult(data) {
  platformBadge.className = `platform-badge ${data.platform}`;
  platformBadge.textContent = data.platformLabel || data.platform;
  dataLevel.textContent = data.dataLevel || '数据来源未知';

  if (data.url) {
    externalLink.href = data.url;
    externalLink.hidden = false;
  } else {
    externalLink.hidden = true;
  }

  setCover(cover, data.artwork, data.title ? `${data.title} 专辑封面` : '专辑封面');
  albumTitle.textContent = data.title || '未识别到专辑标题';
  albumArtist.textContent = data.artist || '未识别到艺术家';

  metaGrid.replaceChildren();
  addMetaItem('发行日期', formatDate(data.releaseDate));
  addMetaItem('曲目数量', data.trackCount ? `${data.trackCount} 首` : null);
  const isrcCount = (data.tracks || []).filter((track) => track.isrc).length;
  addMetaItem('ISRC', isrcCount ? `已解析 ${isrcCount}/${data.tracks.length}` : null);
  addMetaItem('总时长', formatDuration(data.durationMs));
  addMetaItem('流派', data.genre);
  addMetaItem('厂牌', data.label);
  addMetaItem('版权', data.copyright);
  addMetaItem('数据来源', data.sourceApis?.join(' + '));

  renderWarningList(warningsBox, data.warnings);
  renderTracks(data.tracks);

  currentData = data;
  currentJson = JSON.stringify(data, null, 2);
  jsonOutput.textContent = currentJson;
  copyButton.textContent = '复制 JSON';
  copyIsrcButton.disabled = !isrcCount;
  copyUrlButton.disabled = !data.url;
  copyTracksButton.disabled = !(data.tracks || []).length;
  result.hidden = false;
}

/* ---------------- 事件绑定 ---------------- */

document.querySelectorAll('.mode-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode;
    document.querySelectorAll('.mode-tab').forEach((item) => {
      const active = item === tab;
      item.classList.toggle('active', active);
      item.setAttribute('aria-selected', String(active));
    });
    linkForm.hidden = mode !== 'link';
    searchForm.hidden = mode !== 'search';
    clearError();
  });
});

linkForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = urlInput.value.trim();
  if (!value) {
    showError('请先粘贴一个专辑链接');
    urlInput.focus();
    return;
  }
  parseUrl(value);
});

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = keywordInput.value.trim();
  if (!value) {
    showError('请输入搜索关键词');
    keywordInput.focus();
    return;
  }
  runSearch(value);
});

document.querySelectorAll('.example-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    urlInput.value = EXAMPLES[chip.dataset.platform] || '';
    linkForm.hidden = false;
    searchForm.hidden = true;
    document.querySelectorAll('.mode-tab').forEach((item) => {
      const active = item.dataset.mode === 'link';
      item.classList.toggle('active', active);
      item.setAttribute('aria-selected', String(active));
    });
    urlInput.focus();
    clearError();
  });
});

function updateRegionVisibility() {
  const show = platformSelect.value === 'all' || platformSelect.value === 'apple_music';
  appleRegion.hidden = !show;
}

platformSelect.addEventListener('change', updateRegionVisibility);
updateRegionVisibility();

selfTestButton.addEventListener('click', selfTest);

function getIsrcText() {
  return (currentData?.tracks || [])
    .map((track) => track.isrc)
    .filter(Boolean)
    .join('\n');
}

function getTracksTxt() {
  return (currentData?.tracks || [])
    .map((track, index) => {
      const artist = track.artist || currentData?.artist || '';
      const title = track.title || '未命名曲目';
      const name = [artist, title].filter(Boolean).join(' - ');
      return `${pad(track.position || index + 1)}. ${name} ${formatDuration(track.durationMs)}`;
    })
    .join('\n');
}

async function copyText(text, button, label) {
  if (!text) return;
  try {
    if (!navigator.clipboard) throw new Error('Clipboard API unavailable');
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
  }
  button.textContent = '已复制 ✓';
  setTimeout(() => {
    button.textContent = label;
  }, 1800);
}

copyIsrcButton.addEventListener('click', () => copyText(getIsrcText(), copyIsrcButton, '复制全部 ISRC'));
copyUrlButton.addEventListener('click', () => copyText(currentData?.url || '', copyUrlButton, '复制专辑链接'));
copyTracksButton.addEventListener('click', () => copyText(getTracksTxt(), copyTracksButton, '复制曲目 TXT'));

const spotifyTokenInput = document.getElementById('spotify-token');
const saveSpotifyTokenButton = document.getElementById('save-spotify-token');
const clearSpotifyTokenButton = document.getElementById('clear-spotify-token');
const pasteSpotifyTokenButton = document.getElementById('paste-spotify-token');
const spotifyTokenHint = document.getElementById('spotify-token-hint');

if (spotifyTokenInput) {
  spotifyTokenInput.value = readManualSpotifyToken();
}

if (saveSpotifyTokenButton) {
  saveSpotifyTokenButton.addEventListener('click', () => {
    const token = spotifyTokenInput.value.trim();
    writeManualSpotifyToken(token);
    spotifyTokenCache = { token: null, clientId: null, expiresAt: 0 };
    if (spotifyTokenHint) {
      spotifyTokenHint.textContent = token
        ? '已保存到本机浏览器，下次解析 Spotify 会优先使用它。'
        : '已清除保存的令牌。';
    }
    saveSpotifyTokenButton.textContent = '已保存 ✓';
    setTimeout(() => {
      saveSpotifyTokenButton.textContent = '保存';
    }, 1800);
  });
}

if (clearSpotifyTokenButton) {
  clearSpotifyTokenButton.addEventListener('click', () => {
    writeManualSpotifyToken('');
    spotifyTokenInput.value = '';
    spotifyTokenCache = { token: null, clientId: null, expiresAt: 0 };
    if (spotifyTokenHint) spotifyTokenHint.textContent = '已清除保存的令牌。';
  });
}

if (pasteSpotifyTokenButton) {
  pasteSpotifyTokenButton.addEventListener('click', async () => {
    if (!navigator.clipboard || !navigator.clipboard.readText) {
      if (spotifyTokenHint) spotifyTokenHint.textContent = '当前浏览器不允许读取剪贴板，请手动粘贴。';
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        if (spotifyTokenHint) spotifyTokenHint.textContent = '剪贴板是空的。';
        return;
      }
      spotifyTokenInput.value = text;
      if (spotifyTokenHint) {
        spotifyTokenHint.textContent = `已从剪贴板读取 ${text.length} 个字符，确认无误后点「保存」。`;
      }
    } catch {
      if (spotifyTokenHint) spotifyTokenHint.textContent = '读取剪贴板失败，请手动粘贴或检查浏览器权限。';
    }
  });
}

const proxyBaseInput = document.getElementById('proxy-base');
const saveProxyBaseButton = document.getElementById('save-proxy-base');
const clearProxyBaseButton = document.getElementById('clear-proxy-base');
const proxyBaseHint = document.getElementById('proxy-base-hint');

if (proxyBaseInput) {
  proxyBaseInput.value = readProxyBase();
}

applyProxyFromUrl();

if (proxyBaseInput) {
  proxyBaseInput.value = readProxyBase();
}

if (saveProxyBaseButton) {
  saveProxyBaseButton.addEventListener('click', () => {
    const value = proxyBaseInput.value.trim().replace(/\/+$/, '');
    writeProxyBase(value);
    if (proxyBaseHint) {
      proxyBaseHint.textContent = value
        ? `已保存代理地址：${value}，下次解析会优先走代理。`
        : '已清除代理地址，将使用浏览器直连。';
    }
    saveProxyBaseButton.textContent = '已保存 ✓';
    setTimeout(() => {
      saveProxyBaseButton.textContent = '保存';
    }, 1800);
  });
}

if (clearProxyBaseButton) {
  clearProxyBaseButton.addEventListener('click', () => {
    writeProxyBase('');
    proxyBaseInput.value = '';
    if (proxyBaseHint) proxyBaseHint.textContent = '已清除代理地址，将使用浏览器直连。';
  });
}
copyButton.addEventListener('click', () => copyText(currentJson, copyButton, '复制 JSON'));
