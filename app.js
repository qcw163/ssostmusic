'use strict';

/* ---------------- 常量 ---------------- */

const EXAMPLES = {
  apple: 'https://music.apple.com/us/album/after-hours/1518220450',
  deezer: 'https://www.deezer.com/album/302127',
  qq: 'https://y.qq.com/n/ryqq/albumDetail/0041WVfh2vtlJE',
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
  const text = String(value).trim();
  if (/^\d{4}$/.test(text)) return text;
  // 形如 2001-03-12 的日期按字面取，避免 new Date() 把纯日期当成 UTC
  // 再转成本地时区，导致西半球用户看到少一天。
  const literal = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (literal) {
    return `${literal[1]}-${pad(Number(literal[2]))}-${pad(Number(literal[3]))}`;
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function upscaleArtwork(url, size = 600) {
  if (!url) return null;
  const text = String(url);
  // iTunes 老格式：.../100x100bb.jpg
  const legacy = text.replace(/\/\d+x\d+bb\.(jpg|jpeg|png|webp)$/i, `/${size}x${size}bb.$1`);
  if (legacy !== text) return legacy;
  // iTunes 新格式：.../100000000.jpg（末尾纯数字）
  return text.replace(/\/\d{4,}\.(jpg|jpeg|png|webp)$/i, `/${size}.$1`);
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
  throw new Error(summarizeFailures(failures));
}

/**
 * 界面上的错误提示只保留首个原因和失败数量，避免四条代理错误堆成一大段；
 * 完整链路在「检测接口」面板里仍可逐条查看。
 */
function summarizeFailures(failures) {
  if (!failures.length) return '请求失败';
  if (failures.length === 1) return failures[0];
  const [first] = failures;
  const rest = failures.slice(1).map((item) => item.split('：')[0]);
  return `${first}（另外 ${rest.length} 种方式也失败：${rest.join('、')}）`;
}

function jsonp(url, param = 'callback', timeout = 15000) {
  return new Promise((resolve, reject) => {
    const callbackName = `__albumCb_${Math.random().toString(36).slice(2)}${Date.now()}`;
    const script = document.createElement('script');
    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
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

    timer = setTimeout(() => finish(new Error('JSONP 回调超时')), timeout);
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

async function deezerRequest(path, timeout = 10000, allowProxies = true) {
  const plainUrl = `https://api.deezer.com${path}`;
  const separator = path.includes('?') ? '&' : '?';
  const jsonpUrl = `${plainUrl}${separator}output=jsonp`;
  try {
    // Deezer API 不支持 CORS，但原生支持 JSONP；浏览器里这条路径最可靠。
    return checkApiError(await jsonp(jsonpUrl, 'callback', timeout));
  } catch (jsonpError) {
    if (!allowProxies) throw new Error(jsonpError.message);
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
  '玺': '璽', '婕': '婕', '儿': '兒', '妆': '妝', '岁': '歲', '炽': '熾', '热': '熱',
  // 扩充：华语专辑曲名常用繁体字
  '号': '號', '岛': '島', '车': '車', '爷': '爺', '兰': '蘭', '凤': '鳳', '鸟': '鳥',
  '点': '點', '样': '樣', '头': '頭', '开': '開', '学': '學', '际': '際', '医': '醫',
  '针': '針', '钉': '釘', '买': '買', '卖': '賣', '读': '讀', '写': '寫', '认': '認',
  '识': '識', '单': '單', '双': '雙', '广': '廣', '应': '應', '该': '該', '当': '當',
  '党': '黨', '区': '區', '厂': '廠', '张': '張', '弹': '彈', '弥': '彌', '归': '歸',
  '兴': '興', '农': '農', '连': '連', '边': '邊', '遥': '遙', '远': '遠', '进': '進',
  '过': '過', '还': '還', '乡': '鄉', '钢': '鋼', '表': '錶', '锅': '鍋', '锁': '鎖',
  '链': '鏈', '钥': '鑰', '陆': '陸', '随': '隨', '险': '險', '电': '電', '灵': '靈',
  '韵': '韻', '项': '項', '顺': '順', '须': '須', '预': '預', '领': '領', '频': '頻',
  '颗': '顆', '题': '題', '类': '類', '顾': '顧', '飘': '飄', '养': '養', '驾': '駕',
  '骑': '騎', '体': '體', '斗': '鬥', '闹': '鬧', '齿': '齒', '团': '團', '园': '園',
  '圆': '圓', '图': '圖', '围': '圍', '坛': '壇', '坏': '壞', '壮': '壯', '够': '夠',
  '奥': '奧', '夺': '奪', '奋': '奮', '妇': '婦', '妈': '媽', '宁': '寧', '实': '實',
  '宽': '寬', '将': '將', '寻': '尋', '对': '對', '导': '導', '属': '屬', '岭': '嶺',
  '帅': '帥', '师': '師', '帮': '幫', '忆': '憶', '扫': '掃', '抛': '拋', '损': '損',
  '换': '換', '扬': '揚', '摇': '搖', '担': '擔', '据': '據', '击': '擊', '拥': '擁',
  '拟': '擬', '扩': '擴', '摄': '攝', '摊': '攤', '敌': '敵', '数': '數', '断': '斷',
  '旧': '舊', '晒': '曬', '会': '會', '极': '極', '构': '構', '枪': '槍', '档': '檔',
  '检': '檢', '柜': '櫃', '权': '權', '欢': '歡', '历': '歷', '杀': '殺', '气': '氣',
  '决': '決', '没': '沒', '汹': '洶', '沟': '溝', '灭': '滅', '济': '濟', '湿': '濕',
  '温': '溫', '滞': '滯', '汉': '漢', '洁': '潔', '浊': '濁', '营': '營', '炉': '爐',
  '争': '爭', '牵': '牽', '独': '獨', '获': '獲', '献': '獻', '现': '現', '玛': '瑪',
  '产': '產', '毕': '畢', '异': '異', '皱': '皺', '监': '監', '众': '眾', '睁': '睜',
  '矫': '矯', '确': '確', '础': '礎', '礼': '禮', '积': '積', '称': '稱', '稳': '穩',
  '穷': '窮', '窃': '竊', '笔': '筆', '节': '節', '范': '範', '筑': '築', '简': '簡',
  '篮': '籃', '粤': '粵', '粮': '糧', '纪': '紀', '约': '約', '纳': '納', '级': '級',
  '纯': '純', '纸': '紙', '细': '細', '终': '終', '组': '組', '结': '結', '给': '給',
  '络': '絡', '统': '統', '绝': '絕', '经': '經', '维': '維', '综': '綜', '纲': '綱',
  '绵': '綿', '紧': '緊', '绪': '緒', '线': '線', '练': '練', '缩': '縮', '织': '織',
  '继': '繼', '续': '續', '罚': '罰', '罗': '羅', '义': '義', '习': '習', '联': '聯',
  '职': '職', '肃': '肅', '脑': '腦', '脸': '臉', '临': '臨', '举': '舉', '蜀': '蜀',
  '虫': '蟲', '蛮': '蠻', '卫': '衛', '复': '複', '觉': '覺', '观': '觀', '触': '觸',
  '订': '訂', '计': '計', '讨': '討', '训': '訓', '讯': '訊', '记': '記', '访': '訪',
  '设': '設', '许': '許', '诉': '訴', '诊': '診', '词': '詞', '试': '試', '诗': '詩',
  '诚': '誠', '详': '詳', '误': '誤', '课': '課', '谁': '誰', '调': '調', '谈': '談',
  '请': '請', '论': '論', '诸': '諸', '谋': '謀', '讲': '講', '谢': '謝', '证': '證',
  '译': '譯', '议': '議', '护': '護', '让': '讓', '丰': '豐', '猫': '貓', '贤': '賢',
  '赚': '賺', '购': '購', '赛': '賽', '赠': '贈', '赞': '贊', '赢': '贏', '赶': '趕',
  '军': '軍', '软': '軟', '较': '較', '载': '載', '辅': '輔', '轻': '輕', '辆': '輛',
  '辈': '輩', '输': '輸', '转': '轉', '达': '達', '违': '違', '递': '遞', '适': '適',
  '选': '選', '遗': '遺', '迈': '邁', '邮': '郵', '郑': '鄭', '酝': '醞', '释': '釋',
  '键': '鍵', '镇': '鎮', '铸': '鑄', '闲': '閒', '阵': '陣', '陈': '陳', '隐': '隱',
  '虽': '雖', '杂': '雜', '鸡': '雞', '离': '離', '显': '顯', '饶': '饒', '岁': '歲',
  '升': '升', '弃': '棄', '脏': '髒', '肿': '腫', '脱': '脫', '舆': '輿', '艰': '艱',
  '艺': '藝', '补': '補', '衬': '襯', '袄': '襖', '袜': '襪', '见': '見', '觉': '覺',
  '课': '課', '调': '調', '谱': '譜', '贝': '貝', '贡': '貢', '财': '財', '责': '責',
  '贤': '賢', '货': '貨', '质': '質', '贩': '販', '贪': '貪', '贯': '貫', '贱': '賤',
  '贴': '貼', '贵': '貴', '贷': '貸', '贸': '貿', '费': '費', '贺': '賀', '赁': '賃',
  '资': '資', '赋': '賦', '赌': '賭', '赏': '賞', '赔': '賠', '赖': '賴', '赚': '賺',
  '赛': '賽', '赞': '贊', '赤': '赤', '迹': '跡', '递': '遞', '邓': '鄧', '郑': '鄭',
  '释': '釋', '针': '針', '钓': '釣', '钟': '鐘', '钢': '鋼', '钥': '鑰', '钦': '欽',
  '钩': '鉤', '钮': '鈕', '钱': '錢', '钻': '鑽', '铁': '鐵', '铃': '鈴', '铅': '鉛',
  '铜': '銅', '银': '銀', '铺': '鋪', '链': '鏈', '销': '銷', '锁': '鎖', '锄': '鋤',
  '锐': '銳', '错': '錯', '锦': '錦', '键': '鍵', '锻': '鍛', '镀': '鍍', '镇': '鎮',
  '镜': '鏡', '长': '長', '门': '門', '闪': '閃', '闭': '閉', '问': '問', '闯': '闖',
  '闲': '閒', '间': '間', '闷': '悶', '闹': '鬧', '闻': '聞', '阀': '閥', '阁': '閣',
  '阅': '閱', '阐': '闡', '队': '隊', '阶': '階', '际': '際', '陆': '陸', '陈': '陳',
  '陕': '陝', '险': '險', '随': '隨', '隐': '隱', '难': '難', '雏': '雛', '雾': '霧',
  '灵': '靈', '韩': '韓', '页': '頁', '顶': '頂', '项': '項', '顺': '順', '须': '須',
  '顽': '頑', '顾': '顧', '顿': '頓', '颁': '頒', '颂': '頌', '预': '預', '领': '領',
  '颇': '頗', '颈': '頸', '频': '頻', '颖': '穎', '颜': '顏', '额': '額', '风': '風',
  '飘': '飄', '飞': '飛', '饥': '飢', '饭': '飯', '饮': '飲', '饰': '飾', '饱': '飽',
  '饲': '飼', '饶': '饒', '饼': '餅', '馆': '館', '马': '馬', '驰': '馳', '驱': '驅',
  '驳': '駁', '驶': '駛', '驾': '駕', '骂': '罵', '骄': '驕', '骆': '駱', '骗': '騙',
  '骤': '驟', '骨': '骨', '鲁': '魯', '鲜': '鮮', '鸟': '鳥', '鸡': '雞', '鸣': '鳴',
  '鸦': '鴉', '鸭': '鴨', '鸿': '鴻', '鹅': '鵝', '鹏': '鵬', '鹤': '鶴', '麦': '麥',
  '黄': '黃', '黉': '黌', '齐': '齊', '齿': '齒', '龄': '齡', '龙': '龍', '龟': '龜',
  '兽': '獸', '狱': '獄', '犹': '猶', '状': '狀', '狮': '獅', '猎': '獵', '疯': '瘋',
  '疗': '療', '痒': '癢', '盗': '盜', '祸': '禍', '禅': '禪', '税': '稅', '罢': '罷',
  '羡': '羨', '聪': '聰', '胁': '脅', '肠': '腸', '肤': '膚', '舱': '艙', '舰': '艦',
  '药': '藥', '纹': '紋', '签': '籤', '废': '廢', '厨': '廚', '庙': '廟', '厅': '廳',
  '径': '徑', '从': '從', '征': '徵', '彻': '徹', '恳': '懇', '懒': '懶', '怜': '憐',
  '惧': '懼', '挂': '掛', '捣': '搗', '撑': '撐', '扑': '撲', '挡': '擋', '拧': '擰',
  '拨': '撥', '择': '擇', '摆': '擺', '携': '攜', '敛': '斂', '于': '於', '楼': '樓',
  '标': '標', '枢': '樞', '桥': '橋', '机': '機', '欧': '歐', '叹': '歎', '残': '殘',
  '壳': '殼', '毁': '毀', '潜': '潛', '涩': '澀', '溅': '濺', '灿': '燦', '灯': '燈',
  '牺': '犧', '尽': '盡', '窝': '窩', '竞': '競', '系': '繫', '诈': '詐', '评': '評',
  '谊': '誼', '谎': '謊', '讥': '譏', '誉': '譽', '猪': '豬', '贾': '賈', '赔': '賠',
  '贱': '賤', '赎': '贖', '跃': '躍', '躯': '軀', '轨': '軌', '运': '運', '邻': '鄰',
  '鉴': '鑑', '钟': '鍾', '闭': '閉', '闪': '閃', '阅': '閱', '阶': '階', '雏': '雛',
  '愿': '願', '饿': '餓', '余': '餘', '驳': '駁', '驻': '駐', '骗': '騙', '骤': '驟',
  '脏': '髒', '松': '鬆', '郁': '鬱', '鲁': '魯', '鲜': '鮮', '鸣': '鳴', '鸿': '鴻',
  '鹤': '鶴', '盐': '鹽', '麦': '麥',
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

// 繁体 → 简体（由简体→繁体表反转，只保留一对一映射）
const ZH_T2S_MAP = (() => {
  const map = {};
  Object.keys(ZH_S2T_MAP).forEach((simplified) => {
    const traditional = ZH_S2T_MAP[simplified];
    if (!map[traditional]) map[traditional] = simplified;
  });
  return map;
})();

function toSimplified(text) {
  return String(text || '').split('').map((char) => ZH_T2S_MAP[char] || char).join('');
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

/**
 * 为 ISRC 补齐生成 Deezer 专辑搜索关键词。
 * Deezer 曲库用繁体或英文译名索引华语专辑（简体名搜不到），
 * 所以艺人名与专辑名都要分别试「繁体 / 别名 / 原文」的组合。
 * 繁体组合实测命中率最高，因此排在最前。
 */
function buildIsrcSearchQueries(artist, title) {
  const artistForms = [];
  const addArtist = (value) => {
    const text = String(value || '').trim();
    if (text && !artistForms.includes(text)) artistForms.push(text);
  };
  const searchText = toTraditional(artist).toLowerCase();
  // 繁体优先：实测 Deezer 对华语专辑用繁体名索引，命中率最高
  addArtist(toTraditional(artist));
  Object.keys(ARTIST_ALIASES)
    .sort((a, b) => b.length - a.length)
    .forEach((key) => {
      if (searchText.includes(key.toLowerCase())) addArtist(ARTIST_ALIASES[key]);
    });
  addArtist(artist);

  const titleForms = [];
  const addTitle = (value) => {
    const text = String(value || '').trim();
    if (text && !titleForms.includes(text)) titleForms.push(text);
  };
  addTitle(toTraditional(title));
  addTitle(title);

  const queries = [];
  artistForms.forEach((a) => {
    titleForms.forEach((t) => {
      const query = `${a} ${t}`.trim();
      if (query && !queries.includes(query)) queries.push(query);
    });
  });
  // 最多试 4 种组合，避免极端情况下拖慢整体解析
  return queries.slice(0, 4);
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
      // page.next 是完整 URL，用 URL 解析取 path+query，避免域名变化时拼错
      const path = next.startsWith('http')
        ? new URL(next).pathname + new URL(next).search
        : next;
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
const ISRC_CACHE_LIMIT = 400;
const ISRC_ENRICH_BUDGET = 12000;

function isrcCacheSet(key, value) {
  if (isrcCache.size >= ISRC_CACHE_LIMIT) {
    // 简单的容量控制：淘汰最早写入的一半
    let drop = Math.ceil(isrcCache.size / 2);
    for (const oldKey of isrcCache.keys()) {
      isrcCache.delete(oldKey);
      if (--drop <= 0) break;
    }
  }
  isrcCache.set(key, value);
}

async function lookupIsrc(title, artist) {
  const query = [artist, title].filter(Boolean).join(' ');
  if (!query) return null;
  const cacheKey = `${normalizeMatchText(artist)}|${normalizeMatchText(title)}`;
  if (isrcCache.has(cacheKey)) return isrcCache.get(cacheKey);

  try {
    const data = await deezerRequest(`/search/track?q=${encodeURIComponent(query)}&limit=5`, 4000, false);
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
    isrcCacheSet(cacheKey, isrc);
    return isrc;
  } catch {
    isrcCacheSet(cacheKey, null);
    return null;
  }
}

/**
 * 补齐 ISRC。
 *
 * 性能要点：
 * 1) 优先走「专辑级」路径——用艺术家 + 专辑名定位到 Deezer 的同一张专辑，
 *    一次 /album/{id}/tracks 拿回全部 ISRC（2 次请求解决 14 首）；
 * 2) Deezer 整体不可达时立刻放弃，不再逐首重试——同样的网络故障重试多少次都一样；
 * 3) 逐首匹配只在「网络正常但没匹配上」时启用，并受总时间预算约束，
 *    避免 ISRC 这个附加信息拖垮整个解析流程。
 *
 * 华语专辑的特殊情况：Deezer 曲库用英文译名（如《八度空间》存作 The Eight Dimensions），
 * 与 Apple 的中文曲名完全对不上，逐首匹配必然失败。
 * 因此专辑级命中后，若曲目数一致、发行年份相近、编号连续，就按曲目位置对应取 ISRC。
 */
async function enrichIsrc(tracks, albumArtist, albumTitle, releaseDate, trackCount) {
  const pending = tracks.filter((track) => !track.isrc);
  if (!pending.length) return { reachable: true, matched: 0 };

  const budgetAt = Date.now() + ISRC_ENRICH_BUDGET;
  let reachable = false;
  let matched = 0;

  if (albumTitle) {
    try {
      const queries = buildIsrcSearchQueries(albumArtist, albumTitle);
      let albums = [];
      for (const query of queries) {
        const found = await deezerRequest(
          `/search/album?q=${encodeURIComponent(query)}&limit=5`,
          4500,
          false
        );
        reachable = true;
        albums = (found.data || []).filter((item) => item && item.id);
        if (albums.length) break;
      }
      const targetYear = Number(String(releaseDate || '').slice(0, 4)) || null;
      const targetCount = Number(trackCount) || tracks.length;

      for (const album of albums) {
        const albumTracks = await deezerRequest(`/album/${album.id}/tracks?limit=100`, 5000, false);
        const list = albumTracks.data || [];
        if (!list.length) continue;

        let matched = 0;
        for (const track of pending) {
          if (track.isrc) continue;
          const hit = list.find(
            (item) =>
              item.isrc &&
              trackMatchScore(track.title, track.artist || albumArtist, item.title, item.artist?.name) >= 7
          );
          if (hit) {
            track.isrc = hit.isrc;
            matched += 1;
          }
        }
        if (matched) break;

        // 曲名对不上（英文译名 vs 中文曲名）时，按曲目位置对应
        if (canAlignByPosition(album, list, tracks, targetYear, targetCount)) {
          list.forEach((item, index) => {
            const track = tracks[index];
            if (track && !track.isrc && item && item.isrc) {
              track.isrc = item.isrc;
              matched += 1;
            }
          });
          break;
        }
      }
    } catch {
      reachable = false;
    }
  }

  // Deezer 根本连不上时，逐首搜索同样会失败，直接放弃避免长时间空等
  if (!reachable) return { reachable: false, matched };

  const remaining = tracks.filter((track) => !track.isrc);
  if (!remaining.length) return { reachable: true, matched };

  const queue = remaining.slice();
  const workers = Array.from({ length: 4 }, async () => {
    while (queue.length) {
      if (Date.now() > budgetAt) {
        queue.length = 0;
        break;
      }
      const track = queue.shift();
      track.isrc = await lookupIsrc(track.title, track.artist || albumArtist);
      if (track.isrc) matched += 1;
    }
  });
  await Promise.all(workers);
  return { reachable: true, matched };
}

/**
 * 判断两张专辑能否按曲目顺序一一对应：
 * 曲目数一致 + 发行年份相近（±1 年）+ 目标曲目编号连续（排除多碟专辑编号重复）。
 */
function canAlignByPosition(candidateAlbum, candidateTracks, targetTracks, targetYear, targetCount) {
  if (!candidateAlbum || !candidateTracks.length) return false;
  if (candidateTracks.length !== targetTracks.length) return false;
  if (targetCount && candidateAlbum.nb_tracks && candidateAlbum.nb_tracks !== targetCount) return false;

  const candidateYear = Number(String(candidateAlbum.release_date || '').slice(0, 4)) || null;
  if (targetYear && candidateYear && Math.abs(candidateYear - targetYear) > 1) return false;

  const positions = targetTracks.map((track) => Number(track.position) || 0).sort((a, b) => a - b);
  const sequential = positions.every((position, index) => position === index + 1);
  return sequential;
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

/**
 * 备用区域。Apple 各区域曲库是独立同步的：同一张专辑在某个区域可能只有
 * 「专辑壳」（collection 有、trackCount 有，但一首 song 都不返回），
 * 而在另一个区域却有完整曲目。繁体区对华语专辑的覆盖通常最完整。
 */
const APPLE_FALLBACK_REGIONS = ['tw', 'hk', 'sg', 'us'];

// 使用简体中文的区域：借用其它区域的曲目时，把曲名一并转成简体
const SIMPLIFIED_REGIONS = ['cn', 'sg', 'my'];

async function lookupAppleAlbum(id, country) {
  const lookup = await appleRequest(buildLookupUrl(id, country, true));
  let collection = lookup.results?.find((item) => item.wrapperType === 'collection');
  let songs = (lookup.results || []).filter((item) => item.wrapperType === 'track' && item.kind === 'song');
  let collectionId = null;

  // 只有单曲、没有专辑主体时，用单曲反查所属专辑
  if (!collection) {
    const track = songs[0] || lookup.results?.find((item) => item.wrapperType === 'track');
    if (track?.collectionId) {
      collectionId = String(track.collectionId);
      const second = await appleRequest(buildLookupUrl(track.collectionId, country, true));
      collection = second.results?.find((item) => item.wrapperType === 'collection');
      songs = (second.results || []).filter((item) => item.wrapperType === 'track' && item.kind === 'song');
      return { collection, songs, country, collectionId };
    }
  }

  // 专辑主体都拿不到时，去掉 entity 再查一次，只要专辑元信息
  if (!collection && !lookup.results?.length) {
    const plain = await appleRequest(buildLookupUrl(id, country, false));
    collection = plain.results?.find((item) => item.wrapperType === 'collection');
  }

  return { collection, songs, country, collectionId };
}

async function parseAppleUrl(url) {
  const id = extractAppleId(url);
  if (!id) throw new Error('没有从这个 Apple Music 链接中识别出专辑 ID');

  const parts = url.pathname.split('/').filter(Boolean);
  const hasRegion = /^[a-z]{2}$/i.test(parts[0] || '') && parts[0].toLowerCase() !== 'album';
  const country = hasRegion ? parts[0].toLowerCase() : (appleRegion?.value || 'us');

  const result = baseResult('apple_music', id, url.toString());
  result.sourceApis.push('iTunes Search API');

  let attempt = await lookupAppleAlbum(id, country);
  let collection = attempt.collection;
  let songs = attempt.songs;

  // 目标区域没有曲目（或整张专辑都查不到）时，换区域再试
  if (!songs.length || !collection) {
    for (const region of APPLE_FALLBACK_REGIONS) {
      if (region === country) continue;
      let alt;
      try {
        alt = await lookupAppleAlbum(id, region);
      } catch {
        continue;
      }
      const better = alt.songs.length > 0 && songs.length === 0;
      const albumOnly = !collection && alt.collection;
      if (!better && !albumOnly) continue;

      if (better) {
        // 只借用曲目，专辑名、艺人、封面、发行日期、链接仍用原区域（如 CN 区）的
        songs = alt.songs;
        if (SIMPLIFIED_REGIONS.includes(country)) {
          songs = songs.map((song) => ({
            ...song,
            trackName: song.trackName ? toSimplified(song.trackName) : song.trackName,
            artistName: song.artistName ? toSimplified(song.artistName) : song.artistName,
          }));
        }
        result.warnings.push(
          `${country.toUpperCase()} 区未收录该专辑的曲目，已补充 ${region.toUpperCase()} 区曲目数据。`
        );
      } else {
        collection = alt.collection;
        result.warnings.push(
          `${country.toUpperCase()} 区没有找到结果，已改用 ${region.toUpperCase()} 区数据。`
        );
      }
      break;
    }
  }

  if (attempt.collectionId) result.id = attempt.collectionId;

  const source = collection || songs[0];
  if (!source) {
    throw new Error(
      `iTunes Search API 在 ${country.toUpperCase()} 区及备用区域均未找到该专辑，可能是区域限制或链接无效`
    );
  }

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
    const outcome = await enrichIsrc(result.tracks, result.artist, result.title, result.releaseDate, result.trackCount);
    const missingIsrc = result.tracks.filter((track) => !track.isrc).length;
    if (missingIsrc) {
      result.warnings.push(
        outcome && outcome.reachable === false
          ? `${missingIsrc} 首曲目的 ISRC 未找到（Deezer 接口当前无法访问，需挂梯后重试）。`
          : `${missingIsrc} 首曲目的 ISRC 未找到（iTunes 不提供 ISRC，已尝试从 Deezer 曲目库匹配）。`
      );
    }
    result.sourceApis.push('Deezer ISRC 匹配');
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
    const outcome = await enrichIsrc(result.tracks, result.artist, result.title, result.releaseDate, result.trackCount);
    result.sourceApis.push('Deezer ISRC 匹配');
    const missingIsrc = result.tracks.filter((track) => !track.isrc).length;
    if (missingIsrc) {
      result.warnings.push(
        outcome && outcome.reachable === false
          ? `${missingIsrc} 首曲目的 ISRC 未找到（Deezer 接口当前无法访问，需挂梯后重试）。`
          : `${missingIsrc} 首曲目的 ISRC 未找到（已尝试从 Deezer 曲目库按艺术家与曲名匹配）。`
      );
    }
  }
  return finalizeResult(result);
}

/* ---------------- 链接解析与搜索 ---------------- */

function detectPlatform(url) {
  const host = url.hostname.toLowerCase();
  if (/(^|\.)deezer\.com$/.test(host) || /(^|\.)deezer\.page\.link$/.test(host)) return 'deezer';
  if (/(^|\.)music\.apple\.com$/.test(host) || /(^|\.)itunes\.apple\.com$/.test(host)) return 'apple_music';
  if (/(^|\.)y\.qq\.com$/.test(host) || /^(music|www)\.qq\.com$/.test(host)) return 'qq';
  return null;
}

function normalizeUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) throw new Error('请先粘贴一个专辑链接');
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
    if (!platform) throw new Error('目前仅支持 Apple Music、Deezer 与 QQ 音乐的专辑链接');

    const parsers = {
      deezer: parseDeezerUrl,
      apple_music: parseAppleUrl,
      qq: parseQQUrl,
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

  try {
    const selected = platformSelect.value;
    const platforms = selected === 'all' ? ['deezer', 'apple_music', 'qq'] : [selected];
    const searchers = {
      deezer: () => searchDeezer(keyword),
      apple_music: () => searchApple(keyword, appleRegion?.value || 'us'),
      qq: () => searchQQ(keyword),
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
      if (outcome.error) warnings.push(`${PLATFORM_LABELS[outcome.platform]} 搜索失败：${outcome.error}`);
      else if (!outcome.items.length && outcome.platform === 'deezer') {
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
    searchResults.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    showError(error.message || '搜索失败，请稍后重试');
  } finally {
    // 无论如何都要恢复按钮，否则一次异常会让输入框永久不可用
    setBusy(false);
  }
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
  ];

  const lines = [];
  try {
    for (const test of tests) {
      try {
        const data = await test.run();
        lines.push(`${test.name}：成功，返回 ${test.count(data)} 条`);
      } catch (error) {
        lines.push(`${test.name}：失败，${error.message}`);
      }
    }
  } finally {
    diagnostics.textContent = lines.join('\n');
    selfTestButton.disabled = false;
  }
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

const modeTabs = Array.from(document.querySelectorAll('.mode-tab'));

function activateTab(tab) {
  modeTabs.forEach((item) => {
    const active = item === tab;
    item.classList.toggle('active', active);
    item.setAttribute('aria-selected', String(active));
  });
}

modeTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode;
    activateTab(tab);
    linkForm.hidden = mode !== 'link';
    searchForm.hidden = mode !== 'search';
    clearError();
  });

  // 左右方向键在两个标签之间切换，符合 tablist 的键盘操作习惯
  tab.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const offset = event.key === 'ArrowRight' ? 1 : -1;
    const next = modeTabs[(index + offset + modeTabs.length) % modeTabs.length];
    next.focus();
    next.click();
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
    activateTab(modeTabs.find((item) => item.dataset.mode === 'link'));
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
copyButton.addEventListener('click', () => copyText(currentJson, copyButton, '复制 JSON'));
