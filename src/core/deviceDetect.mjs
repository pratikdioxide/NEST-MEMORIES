/* Accurate device, OS, browser and IP detection combining HTTP headers + optional User-Agent Client Hints. */

const cleanStr = (v, max = 80) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);

const stripQuotes = (v) => cleanStr(v, 120).replace(/^"|"$/g, '');

/* Common mobile model codes -> friendly commercial names. */
const MODEL_MAP = [
  [/^SM-S928/i, 'Samsung Galaxy S24 Ultra'],
  [/^SM-S926/i, 'Samsung Galaxy S24+'],
  [/^SM-S921/i, 'Samsung Galaxy S24'],
  [/^SM-S918/i, 'Samsung Galaxy S23 Ultra'],
  [/^SM-S916/i, 'Samsung Galaxy S23+'],
  [/^SM-S911/i, 'Samsung Galaxy S23'],
  [/^SM-S908/i, 'Samsung Galaxy S22 Ultra'],
  [/^SM-S901/i, 'Samsung Galaxy S22'],
  [/^SM-G998/i, 'Samsung Galaxy S21 Ultra'],
  [/^SM-G991/i, 'Samsung Galaxy S21'],
  [/^SM-A556/i, 'Samsung Galaxy A55'],
  [/^SM-A546/i, 'Samsung Galaxy A54'],
  [/^SM-A536/i, 'Samsung Galaxy A53'],
  [/^SM-F946/i, 'Samsung Galaxy Z Fold 5'],
  [/^SM-F731/i, 'Samsung Galaxy Z Flip 5'],
  [/^SM-[TX]/i, 'Samsung Galaxy Tab'],
  [/^SM-/i, 'Samsung Galaxy'],
  [/^Pixel\s+/i, null], // keep exact e.g. "Pixel 8 Pro"
  [/^ONEPLUS\s+|^CPH2/i, 'OnePlus'],
  [/^Redmi\s+/i, null],
  [/^POCO\s+/i, null],
  [/^Xiaomi\s+/i, null],
  [/^Nothing\s+/i, null],
  [/^moto\s+/i, 'Motorola'],
];

function friendlyModel(raw) {
  const s = cleanStr(raw, 60);
  if (!s || /^(K|Android|Linux|Mobile|Build|wv)$/i.test(s)) return '';
  for (const [re, name] of MODEL_MAP) {
    if (re.test(s)) return name === null ? s : name;
  }
  return s;
}

export function sanitizeClientDevice(raw) {
  if (!raw || typeof raw !== 'object') {
    return { model: '', platform: '', platformVersion: '', mobile: null, touchPoints: 0, screenWidth: 0, screenHeight: 0, timezone: '', brands: [] };
  }
  const brands = Array.isArray(raw.brands)
    ? raw.brands.slice(0, 8).map((b) => ({
      brand: cleanStr(b?.brand, 40),
      version: cleanStr(b?.version, 16),
    })).filter((b) => b.brand)
    : [];
  return {
    model: cleanStr(raw.model, 60),
    platform: cleanStr(raw.platform, 40),
    platformVersion: cleanStr(raw.platformVersion, 24),
    mobile: typeof raw.mobile === 'boolean' ? raw.mobile : null,
    touchPoints: Number.isFinite(Number(raw.touchPoints)) ? Math.max(0, Math.min(20, Math.trunc(Number(raw.touchPoints)))) : 0,
    screenWidth: Number.isFinite(Number(raw.screenWidth)) ? Math.max(0, Math.min(16000, Math.trunc(Number(raw.screenWidth)))) : 0,
    screenHeight: Number.isFinite(Number(raw.screenHeight)) ? Math.max(0, Math.min(16000, Math.trunc(Number(raw.screenHeight)))) : 0,
    timezone: cleanStr(raw.timezone, 64),
    brands,
  };
}

function readHeader(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return Array.isArray(v) ? v[0] || '' : String(v || '');
  }
  return '';
}

export function extractIp(headers) {
  const cf = cleanStr(readHeader(headers, 'cf-connecting-ip'), 64);
  const xff = cleanStr(readHeader(headers, 'x-forwarded-for'), 128).split(',')[0].trim();
  const real = cleanStr(readHeader(headers, 'x-real-ip'), 64);
  const raw = cf || xff || real || '';
  if (!raw) return '';
  if (raw === '::1' || raw === '127.0.0.1' || raw === '::ffff:127.0.0.1') return 'Local';
  return raw.replace(/^::ffff:/i, '');
}

function parseBrandHeader(chUa) {
  if (!chUa) return [];
  const out = [];
  const re = /"([^"]+)"\s*;\s*v="([^"]+)"/g;
  let m;
  while ((m = re.exec(chUa)) !== null) {
    out.push({ brand: cleanStr(m[1], 40), version: cleanStr(m[2], 16) });
  }
  return out;
}

function majorVer(v) {
  const m = String(v || '').match(/^(\d+)/);
  return m ? m[1] : '';
}

function detectBrowser(ua, brands) {
  const byBrand = (needle) => brands.find((b) => b.brand.toLowerCase().includes(needle));
  const brave = byBrand('brave');
  if (brave) return brave.version ? `Brave ${majorVer(brave.version)}` : 'Brave';

  const rules = [
    [/Edg(?:A|iOS)?\/(\d+)/, 'Edge'],
    [/OPR\/(\d+)/, 'Opera'],
    [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
    [/Vivaldi\/(\d+)/, 'Vivaldi'],
    [/DuckDuckGo\/(\d+)/, 'DuckDuckGo'],
    [/FxiOS\/(\d+)/, 'Firefox'],
    [/Firefox\/(\d+)/, 'Firefox'],
    [/CriOS\/(\d+)/, 'Chrome'],
    [/HeadlessChrome\/(\d+)/, 'Chrome'],
    [/Chrome\/(\d+)/, 'Chrome'],
    [/Version\/(\d+(?:\.\d+)?).*Safari\//, 'Safari'],
    [/Safari\/(\d+)/, 'Safari'],
  ];
  for (const [re, name] of rules) {
    const m = ua.match(re);
    if (m) {
      const v = name === 'Safari' && m[1].includes('.') ? m[1] : majorVer(m[1]);
      return v && name !== 'Safari' ? `${name} ${v}` : v && m[0].startsWith('Version/') ? `${name} ${v}` : name;
    }
  }
  const edgeB = byBrand('edge');
  if (edgeB) return edgeB.version ? `Edge ${majorVer(edgeB.version)}` : 'Edge';
  const chromeB = byBrand('google chrome') || byBrand('chromium');
  if (chromeB) return chromeB.version ? `Chrome ${majorVer(chromeB.version)}` : 'Chrome';
  return 'Web Browser';
}

function detectOSAndDevice(ua, chPlatform, chPlatformVer, chModel, chMobile, client) {
  const touchPoints = client.touchPoints || 0;
  const plat = (client.platform || chPlatform || '').toLowerCase();
  const platVer = client.platformVersion || chPlatformVer || '';
  const rawModel = client.model || chModel || '';

  // 1. iPhone
  if (/iPhone/i.test(ua)) {
    const ver = (ua.match(/iPhone OS (\d+[_\d]*)/i)?.[1] || '').replace(/_/g, '.');
    return {
      os: ver ? `iOS ${ver.split('.').slice(0, 2).join('.')}` : 'iOS',
      deviceType: 'mobile',
      deviceModel: 'iPhone',
    };
  }

  // 2. iPad (explicit UA or iPadOS desktop-mode Safari: Macintosh + multi-touch)
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints >= 2)) {
    const ver = (ua.match(/CPU OS (\d+[_\d]*)/i)?.[1] || '').replace(/_/g, '.');
    return {
      os: ver ? `iPadOS ${ver.split('.').slice(0, 2).join('.')}` : 'iPadOS',
      deviceType: 'tablet',
      deviceModel: 'iPad',
    };
  }

  // 3. Android (Phone or Tablet)
  if (/Android/i.test(ua) || plat === 'android') {
    const ver = ua.match(/Android\s+(\d+(?:\.\d+)?)/i)?.[1] || majorVer(platVer);
    const uaModelMatch = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|;|\))/i);
    const uaModel = uaModelMatch ? uaModelMatch[1].trim() : '';
    const model = friendlyModel(rawModel) || friendlyModel(uaModel);
    const isTablet = /Tablet|SM-[TX]/i.test(ua) || /Tab/i.test(model) || (!/Mobile/i.test(ua) && chMobile === false && client.mobile !== true);
    return {
      os: ver ? `Android ${ver}` : 'Android',
      deviceType: isTablet ? 'tablet' : 'mobile',
      deviceModel: model || (isTablet ? 'Android Tablet' : 'Android Phone'),
    };
  }

  // 4. Windows (distinguish Windows 11 vs Windows 10 via UA-CH platformVersion >= 13)
  if (/Windows/i.test(ua) || plat === 'windows') {
    let os = 'Windows';
    const major = Number(majorVer(platVer));
    if (major >= 13) os = 'Windows 11';
    else if (major >= 1 && major < 13) os = 'Windows 10';
    else if (/Windows NT 10\.0/i.test(ua)) os = 'Windows 10/11';
    else if (/Windows NT 6\.3/i.test(ua)) os = 'Windows 8.1';
    else if (/Windows NT 6\.1/i.test(ua)) os = 'Windows 7';
    return {
      os,
      deviceType: 'desktop',
      deviceModel: `${os} PC`,
    };
  }

  // 5. macOS
  if (/Macintosh|Mac OS X/i.test(ua) || plat === 'macos') {
    let ver = '';
    if (platVer && Number(majorVer(platVer)) >= 10) {
      ver = platVer.split('.').slice(0, 2).join('.');
    } else {
      const m = ua.match(/Mac OS X (\d+[_\d]*)/i);
      if (m) ver = m[1].replace(/_/g, '.').split('.').slice(0, 2).join('.');
    }
    return {
      os: ver ? `macOS ${ver}` : 'macOS',
      deviceType: 'desktop',
      deviceModel: 'Mac',
    };
  }

  // 6. ChromeOS
  if (/CrOS/i.test(ua) || plat === 'chrome os' || plat === 'chromeos') {
    return {
      os: 'ChromeOS',
      deviceType: 'desktop',
      deviceModel: 'Chromebook',
    };
  }

  // 7. Linux
  if (/Linux/i.test(ua) || plat === 'linux') {
    const distro = /Ubuntu/i.test(ua) ? 'Ubuntu Linux' : /Fedora/i.test(ua) ? 'Fedora Linux' : 'Linux';
    return {
      os: distro,
      deviceType: 'desktop',
      deviceModel: `${distro} PC`,
    };
  }

  const isMob = client.mobile === true || chMobile === true || /Mobile/i.test(ua);
  return {
    os: plat ? plat.charAt(0).toUpperCase() + plat.slice(1) : 'Unknown OS',
    deviceType: isMob ? 'mobile' : 'desktop',
    deviceModel: isMob ? 'Mobile Device' : 'Desktop Device',
  };
}

export function detectDevice({ userAgent = '', headers = null, clientHints = null } = {}) {
  const ua = cleanStr(userAgent || readHeader(headers, 'user-agent'), 500);
  const client = sanitizeClientDevice(clientHints);
  const chPlatform = stripQuotes(readHeader(headers, 'sec-ch-ua-platform'));
  const chPlatformVer = stripQuotes(readHeader(headers, 'sec-ch-ua-platform-version'));
  const chModel = stripQuotes(readHeader(headers, 'sec-ch-ua-model'));
  const chMobileRaw = readHeader(headers, 'sec-ch-ua-mobile');
  const chMobile = chMobileRaw === '?1' ? true : chMobileRaw === '?0' ? false : null;
  const brands = client.brands.length ? client.brands : parseBrandHeader(readHeader(headers, 'sec-ch-ua'));

  const browser = detectBrowser(ua, brands);
  const { os, deviceType, deviceModel } = detectOSAndDevice(ua, chPlatform, chPlatformVer, chModel, chMobile, client);
  const shortBrowser = browser.replace(/\s+\d+(?:\.\d+)?$/, '');
  const deviceName = `${deviceModel} · ${shortBrowser}`;
  const ipAddress = extractIp(headers);

  return {
    deviceName: cleanStr(deviceName, 120),
    deviceType,
    browser: cleanStr(browser, 60),
    os: cleanStr(os, 60),
    deviceModel: cleanStr(deviceModel, 80),
    ipAddress: cleanStr(ipAddress, 64),
    userAgent: ua,
  };
}
