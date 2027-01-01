const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const Server = require('./models/Server');
const Channel = require('./models/Channel');
const Message = require('./models/Message');
const User = require('./models/User');
const VoiceSession = require('./models/VoiceSession');
const { computePermissions, hasPermission } = require('./utils/permissionCalculator');
const { Permissions } = require('./utils/permissions');
const { logAction } = require('./utils/auditLogger');
const { getBrand } = require('./utils/branding');
const { pushIfOffline: pushOfflineWithIo, previewText, formatMessagePreview } = require('./utils/webPush');
const { isCommunicationBlocked } = require('./utils/privacy');
const fs = require('fs');

const compression = require('compression');

const app = express();
/**
 * Доверяем РОВНО одному прокси — nginx на этой же машине.
 *
 * Было `true`, то есть «доверять всем». В этом режиме Express берёт из
 * X-Forwarded-For САМЫЙ ЛЕВЫЙ адрес, а левый — тот, что прислал клиент: nginx
 * лишь дописывает настоящий адрес справа. Значит любой мог подставить чужой IP
 * заголовком, и это не теория:
 *   — ограничитель попыток входа считает по req.ip, то есть перебор паролей
 *     обходился сменой заголовка на каждом запросе;
 *   — в журналы по 152-ФЗ и в сведения об устройствах попадал вымышленный адрес.
 *
 * С числом 1 доверенным считается один переход, и req.ip — адрес, который
 * подставил nginx, то есть настоящий. Если прокси станет больше (например,
 * появится CDN), число нужно увеличить ровно на их количество.
 */
app.set('trust proxy', 1);
const server = http.createServer(app);

// Медленный режим: последний таймстемп отправки сообщения, ключ `${channelId}:${userId}`.
const slowModeTracker = new Map();

// Повторные отправки одного и того же сообщения, ключ `${userId}:${nonce}`.
// Клиент повторяет отправку, если не дождался ответа (обрыв связи, таймаут),
// а первая попытка при этом могла и дойти. По метке отдаём уже сохранённое
// сообщение вместо второй копии. Значение — промис результата, чтобы
// одновременная повторная попытка дождалась первой, а не обогнала её.
const sendNonces = new Map();
const SEND_NONCE_TTL = 10 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of sendNonces) if (now - entry.at > SEND_NONCE_TTL) sendNonces.delete(key);
}, 60 * 1000).unref();

app.use(compression());

const io = socketIo(server, {
  cors: { origin: [process.env.CLIENT_URL || "http://localhost:3000", "http://127.0.0.1:3000", "http://localhost:3000"], methods: ["GET", "POST"] },
  pingInterval: 10000,
  // Ответ на пинг идёт тем же сокетом, что и всё остальное: за крупной
  // отправкой, подвисшей на пару секунд страницей или в плохой сети он легко
  // опаздывает. При 5 с сервер «терял» живых клиентов — их выкидывало из
  // голоса, а остальные видели, как люди пропадают из сети. 20 с — значение
  // socket.io по умолчанию.
  pingTimeout: 20000,
});

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin) return callback(null, true);
    const allowedOrigins = [
      process.env.CLIENT_URL || 'http://localhost:3000',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'https://zvon.duckdns.com',
      'http://zvon.duckdns.com',
      'https://zvonserver.ru',
      'http://zvonserver.ru',
      // Поддомен Vlyne ID. Свой же клиент на своём же сервере: страницы оттуда
      // обычно ходят на собственный origin, но список нужен на случай, когда
      // сборка настроена на главный домен (VITE_API_URL) — иначе вход в личный
      // кабинет упирается в отказ на предварительном запросе.
      'https://vlyneid.zvonserver.ru',
      'http://vlyneid.zvonserver.ru',
      'https://maxcord.fun',
      'http://maxcord.fun',
      // Настольный клиент на Tauri: страница интерфейса открыта с этого origin
      // (WebView2), а API — на основном домене.
      'http://tauri.localhost',
      'https://tauri.localhost'
    ];
    // Сравнение строго по совпадению. Было `startsWith`, а это дыра:
    // https://zvonserver.ru.example.com начинается с https://zvonserver.ru,
    // то есть чужой домен проходил проверку.
    if (allowedOrigins.includes(origin)) return callback(null, true);

    // Раньше обе ветки возвращали `true` — список был декоративным, и запрос
    // принимался с любого сайта. Теперь чужие источники отклоняются.
    console.warn('[cors] отклонён источник:', origin);
    callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'X-Device-Id',
    'x-device-id',
    'X-Brand',
    'x-brand',
    'X-Zvon-Client',
    'x-zvon-client',
    'X-Zvon-Platform',
    'x-zvon-platform',
    'X-Zvon-Version',
    'x-zvon-version',
    'Accept'
  ],
  exposedHeaders: ['Content-Type', 'Authorization']
};

/**
 * Vlyne ID открыт для любых источников — это провайдер входа, и обращаться к
 * его /oauth/* будет всякое приложение экосистемы со своего домена. Общий
 * ограничитель доменов ниже отвечает на preflight сам и без совпадения по
 * списку не ставит заголовков, поэтому этот CORS обязан стоять ПЕРЕД ним.
 * Никакого послабления тут нет: доступ дают токен и PKCE, а не origin.
 */
app.use(['/oauth', '/.well-known'], cors({
  origin: true,
  credentials: false,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(cors(corsOptions));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/sessions', require('./routes/sessions'));
app.use('/api/push', require('./routes/push'));
app.use('/api/personal-data', require('./routes/personalData'));
app.use('/api/servers', require('./routes/servers'));
app.use('/api/channels', require('./routes/channels'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/users', require('./routes/users'));
app.use('/api/friends', require('./routes/friends'));
app.use('/api/direct-messages', require('./routes/directMessages'));
app.use('/api/read-states', require('./routes/readStates'));
app.use('/api/groups', require('./routes/groups'));
app.use('/api/invites', require('./routes/invites'));
app.use('/api/gifs', require('./routes/gifs'));
app.use('/api/bots', require('./routes/bots'));
app.use('/api/miniapps', require('./routes/miniapps'));
app.use('/api/store', require('./routes/store'));
app.use('/api/showcase', require('./routes/showcase'));
app.use('/api/webhooks', require('./routes/webhooks'));
app.use('/api/upload-files', require('./routes/uploads'));
app.use('/api/livekit', require('./routes/livekit'));

// --- Vlyne ID: единый вход в экосистему Vlyne ---
// Аккаунт Zvon и есть Vlyne ID: отдельного реестра пользователей нет, иначе
// пришлось бы сводить два списка людей между тремя проектами.
// /oauth/* регистрируется до отдачи SPA ниже — иначе эти адреса перехватил бы
// catch-all и вернул index.html вместо токена.
const vlyneId = require('./routes/vlyneId');
app.use('/oauth', vlyneId.oauthRouter);
app.use('/api/vlyne-id', vlyneId.apiRouter);
// Оба адреса — один документ: первый ждут клиенты OIDC, второй — OAuth 2.
app.get('/.well-known/openid-configuration', vlyneId.discovery);
app.get('/.well-known/oauth-authorization-server', vlyneId.discovery);
app.get('/zvon-sdk.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.sendFile(path.join(__dirname, 'public/zvon-sdk.js'));
});
const embeddedPageCsp = "frame-ancestors 'self' https: http: file: zvon:; object-src 'none'; base-uri 'self';";

app.use('/miniapps', express.static(path.join(__dirname, 'public/miniapps'), {
  setHeaders: (res) => {
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', embeddedPageCsp);
  }
}));
app.use('/api/moderation', require('./routes/moderation'));
app.use('/api/verification', require('./routes/verification'));
app.use('/api/awards', require('./routes/awards'));
app.use('/api/admin', require('./routes/admin'));
const brandingRoutes = require('./routes/branding');
app.use('/api/branding', brandingRoutes.router);
app.use('/api/admin/branding', brandingRoutes.adminRouter);
app.use('/api/version', require('./routes/version'));
app.use('/api/roadmap', require('./routes/roadmap'));
app.use('/api/themes', require('./routes/themes'));
const { router: downloadRouter, latestRedirect: downloadLatestRedirect } = require('./routes/download');
app.use('/api/download', downloadRouter);
// Friendly public URLs (registered before the SPA catch-all below):
//   https://zvonserver.ru/download         -> latest Windows installer
//   https://zvonserver.ru/download/latest  -> latest installer (?platform=win|mac|linux)
app.get('/download', downloadLatestRedirect);
app.get('/download/latest', downloadLatestRedirect);
// Прокси для внешних картинок (иконки игр из SteamGridDB и т.п.), которым нужен canvas-доступ
// на клиенте (усреднение цвета для подложки события) — внешние CDN обычно не отдают
// Access-Control-Allow-Origin, из-за чего canvas "затейнчивается". Отдаём с разрешающим CORS.
const axios = require('axios');
// Без auth: запрос уходит через нативный <img>/Image(), который не может нести заголовок
// Authorization. Безопасность — за счёт ограничения протокола и блокировки внутренних адресов ниже.
app.get('/api/media-proxy', async (req, res) => {
  try {
    const target = req.query.url;
    if (!target || typeof target !== 'string') return res.status(400).json({ message: 'Missing url' });
    let parsed;
    try { parsed = new URL(target); } catch { return res.status(400).json({ message: 'Invalid url' }); }
    if (!['http:', 'https:'].includes(parsed.protocol)) return res.status(400).json({ message: 'Invalid protocol' });
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || /^(10|127|169\.254|192\.168)\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
      return res.status(400).json({ message: 'Host not allowed' });
    }
    const response = await axios.get(target, { responseType: 'arraybuffer', timeout: 8000, maxContentLength: 8 * 1024 * 1024 });
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Content-Type', response.headers['content-type'] || 'application/octet-stream');
    res.send(response.data);
  } catch (error) {
    res.status(502).json({ message: 'Failed to fetch media' });
  }
});

app.use('/api/uploads', express.static(path.join(__dirname, 'uploads'), {
  maxAge: '7d',
  immutable: true,
  setHeaders: (res, filePath) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    // Защита от stored XSS через загруженные файлы (SVG/HTML с <script>):
    // запрет MIME-сниффинга + песочница для документов (скрипты не выполняются,
    // origin становится opaque — нет доступа к localStorage/токену).
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    // SVG/HTML/прочее потенциально активное — отдаём как вложение, не как страницу.
    if (/\.(svg|svgz|html?|xht(ml)?|xml|js|mjs)$/i.test(filePath)) {
      res.setHeader('Content-Disposition', 'attachment');
      res.setHeader('Content-Type', 'application/octet-stream');
    }
  }
}));

// Middleware проверки поведения доменов для брендов:
// Если домен настроен на редирект на основной или отключен,
// перенаправляем браузер до отдачи статики или рендеринга страницы.
app.use((req, res, next) => {
  // Не трогаем API, OAuth, well-known и SDK
  if (
    req.path.startsWith('/api') || 
    req.path.startsWith('/oauth') || 
    req.path.startsWith('/.well-known') ||
    req.path === '/zvon-sdk.js'
  ) {
    return next();
  }

  const rawHost = (req.get('x-forwarded-host') || req.get('host') || '').toLowerCase();
  const host = rawHost.split(':')[0].trim();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === 'tauri.localhost') {
    return next();
  }

  const { BRANDS } = require('./utils/branding');
  for (const [k, b] of Object.entries(BRANDS)) {
    if (k !== 'zvon' && b.domain) {
      const cleanBrandDomain = b.domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').split(':')[0].trim().toLowerCase();
      if (cleanBrandDomain && (host === cleanBrandDomain || host.endsWith('.' + cleanBrandDomain))) {
        if (b.domainBehavior === 'redirect') {
          const rawTarget = BRANDS.zvon?.domain || 'zvonserver.ru';
          const targetHost = rawTarget.replace(/^https?:\/\//, '').replace(/\/.*$/, '').split(':')[0].trim();
          if (host !== targetHost.toLowerCase()) {
            return res.redirect(302, `https://${targetHost}${req.originalUrl || ''}`);
          }
        }
        if (b.domainBehavior === 'disabled') {
          return res.status(503).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Сайт недоступен</title><style>body{background:#0b0c10;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}div{text-align:center;padding:24px;border:1px solid rgba(255,255,255,0.1);border-radius:12px;background:rgba(255,255,255,0.03);}</style></head><body><div><h2>Домен временно недоступен</h2><p style="color:#888;">Обслуживание сайта по этому домену приостановлено.</p></div></body></html>`);
        }
      }
    }
  }

  next();
});

// Serve static assets from the React app (без отдачи index.html для корня, чтобы корень шёл в catchall с динамической подстановкой брендинга)
app.use(express.static(path.join(__dirname, '../client/build'), { index: false }));

// The "catchall" handler: for any request that doesn't
// match one above, send back React's index.html file.
app.get(/^(?!\/api).+/, (req, res) => {
  res.removeHeader('X-Frame-Options');
  // Allow framing for miniapps and deep linking
  res.setHeader('Content-Security-Policy', embeddedPageCsp);
  
  const indexPath = path.join(__dirname, '../client/build/index.html');
  if (fs.existsSync(indexPath)) {
      const rawHost = (req.get('x-forwarded-host') || req.get('host') || '').toLowerCase();
      const host = rawHost.split(':')[0].trim();
      const { BRANDS } = require('./utils/branding');

      // Check domain behavior for incoming request host
      for (const [k, b] of Object.entries(BRANDS)) {
        if (k !== 'zvon' && b.domain) {
          const cleanBrandDomain = b.domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').split(':')[0].trim().toLowerCase();
          if (cleanBrandDomain && (host === cleanBrandDomain || host.endsWith('.' + cleanBrandDomain))) {
            if (b.domainBehavior === 'redirect') {
              const rawTarget = BRANDS.zvon?.domain || 'zvonserver.ru';
              const targetHost = rawTarget.replace(/^https?:\/\//, '').replace(/\/.*$/, '').split(':')[0].trim();
              if (host !== targetHost.toLowerCase()) {
                return res.redirect(302, `https://${targetHost}${req.originalUrl || ''}`);
              }
            }
            if (b.domainBehavior === 'disabled') {
              return res.status(503).send(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Сайт недоступен</title><style>body{background:#0b0c10;color:#fff;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}div{text-align:center;padding:24px;border:1px solid rgba(255,255,255,0.1);border-radius:12px;background:rgba(255,255,255,0.03);}</style></head><body><div><h2>Домен временно недоступен</h2><p style="color:#888;">Обслуживание сайта по этому домену приостановлено.</p></div></body></html>`);
            }
          }
        }
      }

    try {
      let html = fs.readFileSync(indexPath, 'utf8');
      const brand = getBrand(req);

      // Поддомен Vlyne ID отдаёт ту же сборку, но это витрина отдельного
      // продукта: во вкладке должны стоять его имя и его значок, а не «Zvon».
      const isVlyneId = /^vlyneid\./.test(host);
      const isZvonHomepage = req.path === '/' && (host === 'zvonserver.ru' || host === 'www.zvonserver.ru');
      const title = isZvonHomepage
        ? 'Звон — мессенджер для общения и сообществ'
        : isVlyneId ? 'Vlyne ID' : brand.name;
      // Уменьшенная копия, а не оригинал: исходный значок — 1254×1254 и 1,4 МБ,
      // во вкладке от этого ничего не выигрывает, а грузится на каждой странице.
      const favicon = isVlyneId ? 'iconVlyneID-192.png' : brand.favicon;

      // Dynamically replace title and favicon for better SEO/Initial load
      html = html.replace(/<title>.*?<\/title>/g, `<title>${title}</title>`);
      if (isZvonHomepage) {
        const canonicalUrl = 'https://zvonserver.ru/';
        const description = 'Общайтесь с друзьями в Звоне, созванивайтесь по голосу и видео, делитесь экраном и создавайте серверы с каналами и мини-приложениями.';
        html = html.replace(/(<meta\s+name="description"\s+content=")[^"]*(")/i,
          (_match, start, end) => `${start}${description}${end}`);
        const homepageMetadata = [
          `<link rel="canonical" href="${canonicalUrl}">`,
          `<meta property="og:title" content="${title}">`,
          `<meta property="og:description" content="${description}">`,
          '<meta property="og:type" content="website">',
          `<meta property="og:url" content="${canonicalUrl}">`,
          `<meta property="og:image" content="${canonicalUrl}icon.png">`,
          '<meta property="og:image:alt" content="Логотип Звона">',
          '<meta property="og:site_name" content="Звон">',
          '<meta property="og:locale" content="ru_RU">',
        ];
        html = html.replace('</head>', () => `${homepageMetadata.join('\n')}\n</head>`);
        html = html.replace(/<noscript>[^<]*<\/noscript>/i, '<noscript>Для входа в веб-клиент Звона включите JavaScript.</noscript>');
        // React replaces this initial content when the client mounts.
        html = html.replace(/<div id="root"><\/div>/, `<div id="root">
  <main style="max-width:48rem;margin:0 auto;padding:2rem">
    <h1>${title}</h1>
    <p aria-label="Возрастная маркировка: 16 лет и старше">16+</p>
    <p>${description}</p>
    <h2>Переписка, звонки и демонстрация экрана</h2>
    <p>Пишите друзьям в личных сообщениях, включайте видео или показывайте экран во время звонка. В голосовых каналах можно присоединиться к разговору, когда удобно, например во время совместной игры.</p>
    <h2>Серверы и каналы для сообществ</h2>
    <p>Создайте сервер для друзей, команды или игрового сообщества. Разделите обсуждения по текстовым каналам, выделите голосовые комнаты и настройте роли и права доступа участников.</p>
    <h2>Боты и мини-приложения</h2>
    <p>Подключайте ботов для музыки и модерации, открывайте мини-приложения внутри Звона или создавайте свои интеграции с помощью Bot API.</p>
    <nav aria-label="Ссылки Звона">
      <a href="/docs">Документация Звона</a> · <a href="/vlyneid">Как работает Vlyne ID</a> · <a href="/download">Скачать Звон</a> · <a href="/login">Войти</a> · <a href="/register">Создать аккаунт</a>
    </nav>
    <h2>Персональные данные</h2>
    <p>Обработка персональных данных описана в документах Звона по Федеральному закону № 152-ФЗ «О персональных данных».</p>
    <p><a href="/policy">Политика обработки персональных данных</a> · <a href="/consent">Согласие на обработку персональных данных</a></p>
  </main>
</div>`);
      }
      // Update favicons and logos
      html = html.replace(/href="\/icon\.png"/g, `href="/${favicon}"`);
      // Update OpenGraph / Meta tags if they exist
      html = html.replace(/content="Zvon"/g, `content="${brand.name}"`);

      // Inject brand configuration for synchronous client hydration
      const brandDataScript = `<script>window.__INITIAL_BRAND__ = ${JSON.stringify(brand).replace(/</g, '\\u003c')};</script>`;
      if (html.includes('</head>')) {
        html = html.replace('</head>', `${brandDataScript}</head>`);
      }
      
      res.send(html);
    } catch (e) {
      res.sendFile(indexPath);
    }
  } else {
    res.sendFile(indexPath);
  }
});

const channelVoiceStartTimes = new Map();

const getVoiceChannelUsers = async (channelId) => {
  const room = io.sockets.adapter.rooms.get(`voice-channel-${channelId}`);
  if (!room || room.size === 0) {
    channelVoiceStartTimes.delete(String(channelId));
    return [];
  }
  const users = [];
  const User = require('./models/User');
  // Build nickname map for this server's members
  let nickByUserId = new Map();
  try {
    const channel = await Channel.findById(channelId).select('server');
    if (channel?.server) {
      const srv = await Server.findById(channel.server).select('members');
      (srv?.members || []).forEach(m => {
        if (m.user && m.nickname) nickByUserId.set(String(m.user), m.nickname);
      });
    }
  } catch (e) { /* fall back to username */ }
  let earliestJoinedAt = Infinity;
  for (const socketId of room) {
    const socket = io.sockets.sockets.get(socketId);
    if (socket && socket.userId) {
      const user = await User.findById(socket.userId).select('username displayName avatar status banner badges activity displayedTag').populate('displayedTag.server', 'name icon tag');
      if (user && socket.rooms.has(`voice-channel-${channelId}`)) {
        const userData = user.toObject();
        userData.isMuted = socket.isMuted || false;
        userData.isDeafened = socket.isDeafened || false;
        userData.isScreenSharing = socket.isScreenSharing || false;
        userData.isServerMuted = socket.isServerMuted || false;
        userData.isServerDeafened = socket.isServerDeafened || false;
        userData.nickname = nickByUserId.get(String(user._id)) || null;
        userData.joinedVoiceAt = socket.joinedVoiceAt || Date.now();
        if (socket.joinedVoiceAt && socket.joinedVoiceAt < earliestJoinedAt) {
          earliestJoinedAt = socket.joinedVoiceAt;
        }
        users.push(userData);
      }
    }
  }

  const channelKey = String(channelId);
  if (users.length > 0) {
    if (!channelVoiceStartTimes.has(channelKey) || (earliestJoinedAt !== Infinity && earliestJoinedAt < channelVoiceStartTimes.get(channelKey))) {
      channelVoiceStartTimes.set(channelKey, earliestJoinedAt !== Infinity ? earliestJoinedAt : Date.now());
    }
  } else {
    channelVoiceStartTimes.delete(channelKey);
  }

  return users;
};

// Рассылки состава канала идут по очереди: сборка списка медленная (по
// запросу к базе на участника), и параллельные вызовы могли прийти не по
// порядку — старый снимок без «эфира» затирал новый. Пока идёт рассылка,
// повторные вызовы сливаются в одну следующую.
const voiceNotifyState = new Map(); // channelId -> { running, dirty, waiters }
const notifyVoiceChannelUpdate = (channelId) => {
  const key = String(channelId);
  let st = voiceNotifyState.get(key);
  if (!st) { st = { running: false, dirty: false, waiters: [] }; voiceNotifyState.set(key, st); }
  const done = new Promise(resolve => st.waiters.push(resolve));
  if (st.running) { st.dirty = true; return done; }
  const run = async () => {
    st.running = true;
    do {
      st.dirty = false;
      const waiters = st.waiters.splice(0);
      try {
        const channel = await Channel.findById(channelId);
        if (channel) {
          const users = await getVoiceChannelUsers(channelId);
          io.to(`server-${channel.server}`).emit('voice-channel-users-update', { channelId, users });
        }
      } catch (err) { }
      waiters.forEach(w => w());
    } while (st.dirty || st.waiters.length);
    st.running = false;
    voiceNotifyState.delete(key);
  };
  run();
  return done;
};

// Флаги голоса на сокете относятся к одному сеансу в канале.
const resetVoiceFlags = (socket) => {
  socket.isScreenSharing = false;
  socket.isVideoOn = false;
};

/*
 * Короткий обрыв сокета (смена сети, сон ноутбука, перезапуск Wi-Fi) не должен
 * выглядеть как выход из голоса. Голос идёт через LiveKit и переживает такой
 * обрыв, а сокет через секунду-другую переподключается и заходит обратно.
 * Раньше выход объявлялся сразу — собеседники видели «вышел — вошёл» и
 * слышали звуки, а сессия голоса дробилась. Теперь выход откладывается на
 * VOICE_GRACE_MS: вернулся за это время — для остальных ничего не случилось.
 */
const VOICE_GRACE_MS = 15000;
const pendingVoiceLeaves = new Map(); // userId -> { channelId, timer, finish }
const pendingDmLeaves = new Map();    // `${userId}:${dmId}` -> { timer, finish }

/** Кто сейчас в звонке переписки (по сокетам в комнате dm-call-<id>). */
const dmCallUserIds = (dmId) => {
  const room = io.sockets.adapter.rooms.get(`dm-call-${dmId}`);
  const ids = new Set();
  if (room) for (const sid of room) {
    const s = io.sockets.sockets.get(sid);
    if (s?.userId) ids.add(String(s.userId));
  }
  return [...ids];
};

/**
 * Состояние звонка переписки всем её участникам: по нему в чате и в списке
 * переписок видно, что идёт звонок, и к нему можно присоединиться. Раньше об
 * идущем групповом звонке знал только тот, кому дошёл вызов.
 */
const broadcastDmCallState = async (dmId) => {
  try {
    const DirectMessage = require('./models/DirectMessage');
    const dm = await DirectMessage.findById(dmId).select('participants').lean();
    if (!dm) return;
    const payload = { dmId: String(dmId), userIds: dmCallUserIds(dmId) };
    dm.participants.forEach(p => io.to(`user-${String(p)}`).emit('dm-call-state', payload));
  } catch (e) { /* не критично */ }
};

const userSocketInRoom = (roomName, userId) => {
  const room = io.sockets.adapter.rooms.get(roomName);
  if (!room) return false;
  for (const sid of room) {
    const s = io.sockets.sockets.get(sid);
    if (s && String(s.userId) === String(userId)) return true;
  }
  return false;
};

app.get('/api/channels/:id/voice-participants', async (req, res) => {
  try { res.json(await getVoiceChannelUsers(req.params.id)); }
  catch (error) { res.status(500).json({ message: 'Server error' }); }
});

// Active collaborative mini-app session per voice channel, used to auto-open the
// app for members who join while a session (e.g. a watch-together) is running.
// Map<channelId, { appId, hostUserId, ts }>
const miniappWatchByChannel = new Map();

// --- 3D-комнаты (channel.type === 'room') ---
// Позиции аватарок пользователей на плоскости комнаты. Храним только x/z
// (y — высота — фиксирована на клиенте), синхронизируем по voice-channel room.
// Map<channelId, Map<userId, { x: number, z: number }>>
const roomPositionsByChannel = new Map();

function getRoomPositionsSnapshot(channelId) {
  const m = roomPositionsByChannel.get(String(channelId));
  return m ? Array.from(m.entries()).map(([userId, pos]) => ({ userId, ...pos })) : [];
}
function setRoomPosition(channelId, userId, pos) {
  const key = String(channelId);
  let m = roomPositionsByChannel.get(key);
  if (!m) { m = new Map(); roomPositionsByChannel.set(key, m); }
  const avatar = m.get(String(userId))?.avatar;
  m.set(String(userId), avatar ? { ...pos, avatar } : pos);
}
function removeRoomPosition(channelId, userId) {
  const m = roomPositionsByChannel.get(String(channelId));
  if (!m) return;
  m.delete(String(userId));
  if (m.size === 0) roomPositionsByChannel.delete(String(channelId));
}

// --- Voice presences (mini-app virtual participants) ---
// Map<channelId, Map<sessionId, presence>>
const voicePresencesByChannel = new Map();

function getPresencesSnapshot(channelId) {
  const m = voicePresencesByChannel.get(String(channelId));
  return m ? Array.from(m.values()) : [];
}
function setPresence(channelId, presence) {
  const key = String(channelId);
  let m = voicePresencesByChannel.get(key);
  if (!m) { m = new Map(); voicePresencesByChannel.set(key, m); }
  m.set(presence.sessionId, presence);
}
function removePresence(channelId, sessionId) {
  const m = voicePresencesByChannel.get(String(channelId));
  if (!m) return null;
  const p = m.get(sessionId);
  if (!p) return null;
  m.delete(sessionId);
  if (m.size === 0) voicePresencesByChannel.delete(String(channelId));
  return p;
}
function cleanupUserPresencesInChannel(channelId, userId, io) {
  const m = voicePresencesByChannel.get(String(channelId));
  if (!m) return;
  for (const [sid, p] of Array.from(m.entries())) {
    if (String(p.ownerUserId) === String(userId)) {
      m.delete(sid);
      io.to(`voice-channel-${channelId}`).emit('voice-presence-removed', { sessionId: sid, channelId });
    }
  }
  if (m.size === 0) voicePresencesByChannel.delete(String(channelId));
}
// If the leaving user hosts the channel's collaborative session, tear it down.
// `channelId` here is the RAW voice channel id (the key used by miniappWatchByChannel
// and the `voice-channel-<id>` socket room).
function endWatchIfHost(channelId, userId, io) {
  const w = miniappWatchByChannel.get(String(channelId));
  if (w && String(w.hostUserId) === String(userId)) {
    miniappWatchByChannel.delete(String(channelId));
    io.to(`voice-channel-${channelId}`).emit('miniapp-broadcast', {
      appId: w.appId, event: 'stop', data: {}, fromUserId: String(userId),
    });
  }
}
function cleanupUserPresencesEverywhere(userId, io) {
  for (const [chId, m] of voicePresencesByChannel.entries()) {
    for (const [sid, p] of Array.from(m.entries())) {
      if (String(p.ownerUserId) === String(userId)) {
        m.delete(sid);
        io.to(`voice-channel-${chId}`).emit('voice-presence-removed', { sessionId: sid, channelId: chId });
      }
    }
    if (m.size === 0) voicePresencesByChannel.delete(chId);
  }
}

// Сокращение, чтобы не таскать io в каждый вызов — реализация в utils/webPush.js.
const pushIfOffline = (userId, payload, category = null) => pushOfflineWithIo(io, userId, payload, category);

// Уведомление о звонке живёт недолго: если человек взял телефон через десять
// минут, «вам звонят» уже неправда и только путает. 45 секунд примерно
// соответствуют времени, пока звонящий ждёт ответа.
const CALL_PUSH_OPTS = { ttl: 45, urgency: 'high' };

// Запись завершённой голосовой сессии в базу для аналитики/статистики
async function finalizeVoiceSession(socket, channelId, dmId = null) {
  try {
    const joinedAt = socket.joinedVoiceAt;
    if (!joinedAt || !socket.userId) return;
    const durationSeconds = Math.max(0, Math.floor((Date.now() - joinedAt) / 1000));
    socket.joinedVoiceAt = null;

    // Игнорируем сеансы меньше 3 секунд (случайный клик/промах)
    if (durationSeconds < 3) return;

    let serverId = null;
    if (channelId) {
      const channel = await Channel.findById(channelId).select('server');
      serverId = channel?.server || null;
    }

    await VoiceSession.create({
      user: socket.userId,
      channel: channelId || null,
      server: serverId,
      dmId: dmId || null,
      joinedAt: new Date(joinedAt),
      leftAt: new Date(),
      durationSeconds
    });
  } catch (e) {
    console.error('Error finalizing voice session:', e);
  }
}

/*
 * Голос у пользователя один на все устройства, как в Discord: вошёл в голосовой
 * канал или в звонок с одного устройства — прочие его сессии (голосовые каналы
 * и звонки в переписках) закрываются. Раньше закрывались только голосовые
 * каналы и только при входе в канал: звонок с телефона оставлял ПК сидеть в
 * канале сервера, а на LiveKit в одном и том же звонке возникал конфликт
 * identity (одинаковый userId).
 *
 * target — куда пользователь входит сейчас: { channelId } или { dmId }. Если
 * другое устройство уже в этом же звонке, для собеседников это не выход, а
 * переезд звонка: dm-call-user-left им не шлём, иначе личный звонок у них
 * завершится.
 */
const disconnectOtherVoiceSessions = async (userId, exceptSocketId, target = {}) => {
  const uid = String(userId);
  const targetDmId = target.dmId ? String(target.dmId) : null;
  const targetChannelId = target.channelId ? String(target.channelId) : null;

  // Устройство, чей сокет оборвался и ещё не вернулся, тоже числится в голосе:
  // его отложенный выход завершаем сразу.
  for (const [key, pending] of Array.from(pendingDmLeaves.entries())) {
    if (!key.startsWith(uid + ':') || (targetDmId && key === `${uid}:${targetDmId}`)) continue;
    clearTimeout(pending.timer);
    pending.finish();
  }
  const pendingVoice = pendingVoiceLeaves.get(uid);
  if (pendingVoice && pendingVoice.channelId !== targetChannelId) {
    clearTimeout(pendingVoice.timer);
    pendingVoice.finish();
  }

  const connections = io.sockets.adapter.rooms.get(`user-${uid}`);
  if (!connections) return;
  for (const sid of Array.from(connections)) {
    if (sid === exceptSocketId) continue;
    const s = io.sockets.sockets.get(sid);
    if (!s) continue;
    if (s.voiceChannelId) {
      const oldChannelId = s.voiceChannelId;
      finalizeVoiceSession(s, oldChannelId);
      cleanupUserPresencesInChannel('channel-' + oldChannelId, userId, io);
      endWatchIfHost(oldChannelId, userId, io);
      s.emit('force-disconnect-voice', { reason: 'other-device' });
      s.leave(`voice-channel-${oldChannelId}`);
      s.voiceChannelId = null;
      resetVoiceFlags(s);
      io.to(`voice-channel-${oldChannelId}`).emit('voice-user-left', { userId: uid });
      removeRoomPosition(oldChannelId, userId);
      io.to(`voice-channel-${oldChannelId}`).emit('room-position-removed', { channelId: oldChannelId, userId: uid });
      await notifyVoiceChannelUpdate(oldChannelId);
    }
    if (s.dmCallId) {
      const oldDmId = String(s.dmCallId);
      const sameCall = oldDmId === targetDmId;
      finalizeVoiceSession(s, null, oldDmId);
      cleanupUserPresencesInChannel('call-' + oldDmId, userId, io);
      s.leave(`dm-call-${oldDmId}`);
      s.dmCallId = null;
      s.emit('force-end-dm-call', { dmId: oldDmId, reason: 'other-device', sameCall });
      if (!sameCall) {
        io.to(`dm-call-${oldDmId}`).emit('dm-call-user-left', { userId: uid });
        broadcastDmCallState(oldDmId);
      }
    }
  }
};

/** Сидит ли пользователь в голосе (канал или звонок) с другого живого сокета. */
const hasOtherLiveVoiceSession = (userId, exceptSocketId) => {
  const connections = io.sockets.adapter.rooms.get(`user-${String(userId)}`);
  if (!connections) return false;
  for (const sid of connections) {
    if (sid === exceptSocketId) continue;
    const s = io.sockets.sockets.get(sid);
    if (s && s.connected && (s.voiceChannelId || s.dmCallId)) return true;
  }
  return false;
};

app.set('io', io);
app.set('voiceManager', { getVoiceChannelUsers, notifyVoiceChannelUpdate });

// Periodic sweep: kick zombie sockets (disconnected but still listed in voice rooms)
// out of voice-channel rooms and notify everyone. This is a safety net for cases
// where the normal disconnect event never fires (proxy keepalives, transport upgrades,
// abrupt power loss without TCP RST, etc.).
setInterval(async () => {
  try {
    const affectedChannels = new Set();
    for (const [roomName, sockets] of io.sockets.adapter.rooms.entries()) {
      if (!roomName.startsWith('voice-channel-')) continue;
      const channelId = roomName.replace('voice-channel-', '');
      for (const sid of sockets) {
        const s = io.sockets.sockets.get(sid);
        if (!s || !s.connected) {
          if (s) {
            finalizeVoiceSession(s, channelId);
            s.leave(roomName);
            s.voiceChannelId = null;
            resetVoiceFlags(s);
          } else {
            sockets.delete(sid);
          }
          if (s && s.userId) {
            io.to(roomName).emit('voice-user-left', { userId: s.userId });
            removeRoomPosition(channelId, s.userId);
            io.to(roomName).emit('room-position-removed', { channelId, userId: String(s.userId) });
          }
          affectedChannels.add(channelId);
        }
      }
    }
    for (const channelId of affectedChannels) {
      await notifyVoiceChannelUpdate(channelId);
    }
  } catch (err) {
    console.error('Voice sweep error:', err);
  }
}, 10000);
io.use(async (socket, next) => {
  const token = socket.handshake.auth.token;
  if (token) {
    try {
      if (token.startsWith('bot_')) {
        const User = require('./models/User');
        const bot = await User.findOne({ botToken: token, isBot: true });
        if (bot) {
          socket.userId = bot._id;
          socket.isBot = true;
          return next();
        }
      }

      const jwt = require('jsonwebtoken');
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      socket.userId = decoded.userId;
      socket.iosSession = decoded.sid && String(decoded.sid);
      next();
    } catch (err) { next(new Error('Authentication error')); }
  } else next(new Error('Authentication error'));
});

io.on('connection', (socket) => {
  socket.on('ios-active', value => { socket.iosActive = value === true; });
  socket.join(`user-${String(socket.userId)}`);
  socket.emit('ready', { userId: socket.userId });
  const updateStatusOnConnect = async () => {
    try {
      const user = await User.findById(socket.userId);
      if (user) {
        if (user.servers) user.servers.forEach(s => socket.join(`server-${s}`));
        if (user.status === 'offline') {
          const newStatus = user.statusPreference || 'online';
          user.status = newStatus;
          await user.save();
          io.emit('user-updated', { _id: user._id, status: newStatus });
        }
      }
    } catch (err) { }
  };
  updateStatusOnConnect();

  socket.on('join-server', async (serverId, reply) => {
    socket.join(`server-${serverId}`);
    try {
      const server = await Server.findById(serverId).populate('channels');
      if (server) {
        const voiceStates = {};
        for (const ch of server.channels) if (ch.type === 'voice' || ch.type === 'room') voiceStates[ch._id] = await getVoiceChannelUsers(ch._id);
        // Только тому, кто открыл сервер: остальные и так получают точечные
        // voice-channel-users-update. Рассылка всем заменяла у каждого клиента
        // всё дерево голосовых каналов при каждом заходе кого-то на сервер.
        socket.emit('server-voice-states', voiceStates, String(serverId));
        if (typeof reply === 'function') reply(voiceStates);
      }
    } catch (err) { }
  });

  socket.on('leave-server', (serverId) => socket.leave(`server-${serverId}`));
  socket.on('join-channel', (channelId) => socket.join(`channel-${channelId}`));
  socket.on('leave-channel', (channelId) => socket.leave(`channel-${channelId}`));

  // Отметка «прочитано» для одного чата или пачки (сочетание «прочитать
  // сервер»). Время ставит сервер — часы клиента могут врать. Остальным
  // устройствам человека сообщаем, чтобы и у них погасли счётчики.
  socket.on('mark-read', async (data) => {
    try {
      const ids = (Array.isArray(data?.chatIds) ? data.chatIds : [data?.chatId])
        .map(String)
        .filter(id => mongoose.Types.ObjectId.isValid(id))
        .slice(0, 500);
      if (ids.length === 0) return;
      const ReadState = require('./models/ReadState');
      const lastReadAt = new Date();
      await ReadState.bulkWrite(ids.map(chat => ({
        updateOne: {
          filter: { user: socket.userId, chat },
          update: { $max: { lastReadAt } },
          upsert: true,
        },
      })), { ordered: false });
      io.to(`user-${String(socket.userId)}`).emit('read-state', { chatIds: ids, lastReadAt });
    } catch (err) { }
  });

  socket.on('send-message', async (data, callback) => {
    const reply = typeof callback === 'function' ? callback : null;
    const nonce = typeof data?.nonce === 'string' && data.nonce.length <= 64 ? data.nonce : null;
    const nonceKey = nonce ? `${socket.userId}:${nonce}` : null;
    if (nonceKey && sendNonces.has(nonceKey)) {
      const result = await sendNonces.get(nonceKey).promise;
      if (reply) reply(result);
      return;
    }
    let settle = null;
    if (nonceKey) {
      const promise = new Promise(resolve => { settle = resolve; });
      sendNonces.set(nonceKey, { promise, at: Date.now() });
    }
    const finish = (result) => {
      if (settle) {
        settle(result);
        // Отказ не запоминаем: повтор после него — это новая попытка.
        if (result.error) sendNonces.delete(nonceKey);
      }
      if (reply) reply(result);
    };
    // Клиент с меткой показывает отказ прямо у сообщения («Не отправлено»),
    // и общий тост был бы вторым сообщением о том же. Ботам и старым
    // клиентам по-прежнему отвечаем событием 'error'.
    const fail = (payload) => {
      if (!(nonce && reply)) socket.emit('error', payload);
      finish({ error: payload.message, blocked: !!payload.blocked });
    };
    let activityServerId = null;
    try {
      const user = await User.findById(socket.userId);
      if (user && user.isBanned) {
        if (user.banExpires && user.banExpires < Date.now()) {
          user.isBanned = false;
          user.banExpires = undefined;
          user.banReason = undefined;
          await user.save();
        } else {
          return fail({ message: 'Ваш аккаунт заблокирован. Вы не можете отправлять сообщения.' });
        }
      }

      const messageData = {
        content: data.content || '',
        author: socket.userId,
        channel: data.channelId || null,
        directMessage: data.dmId || null,
        attachments: [],
        embeds: Array.isArray(data.embeds) ? data.embeds : [],
        buttons: Array.isArray(data.buttons) ? data.buttons.map(b => ({
          label: b.label,
          url: b.url,
          actionId: b.actionId,
          style: b.style || 'primary',
          row: b.row || 0
        })) : [],
        replyTo: data.replyToId || null,
        nonce: nonce || undefined
      };

      if (data.attachments) {
        let raw = data.attachments;
        if (typeof raw === 'string' && (raw.startsWith('[') || raw.startsWith('{'))) { try { raw = JSON.parse(raw); } catch (e) { } }
        if (!Array.isArray(raw)) raw = [raw];
        messageData.attachments = raw.filter(a => a && typeof a === 'object' && a.url).map(a => ({ url: String(a.url), filename: String(a.filename || ''), size: Number(a.size || 0), type: String(a.type || '') }));
      }
      if (data.poll && typeof data.poll === 'object' && data.poll.question) {
        const opts = Array.isArray(data.poll.options) ? data.poll.options : [];
        const cleanOptions = opts
          .map(o => ({ text: String((o && o.text) || '').trim() }))
          .filter(o => o.text)
          .slice(0, 20)
          .map((o, i) => ({ id: `${Date.now().toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`, text: o.text.slice(0, 120), custom: false, voters: [] }));
        if (cleanOptions.length >= 2) {
          messageData.poll = {
            question: String(data.poll.question).trim().slice(0, 300),
            multiple: !!data.poll.multiple,
            allowCustom: !!data.poll.allowCustom,
            options: cleanOptions
          };
        }
      }
      if (data.channelId) {
        const channel = await Channel.findById(data.channelId);
        if (!channel) return fail({ message: 'Channel not found' });
        const server = await Server.findById(channel.server);
        if (!server) return fail({ message: 'Server not found' });
        activityServerId = server._id;
        const perms = computePermissions(socket.userId, server, channel);
        if (!hasPermission(perms, Permissions.SEND_MESSAGES)) {
          return fail({ message: 'У вас нет прав для отправки сообщений в этот канал' });
        }
        // Мут / кулдаун новичков (не действуют на владельца)
        if (String(server.owner) !== String(socket.userId)) {
          const member = server.members.find(m => String(m.user) === String(socket.userId));
          if (member) {
            if (member.communicationDisabledUntil && new Date(member.communicationDisabledUntil) > new Date()) {
              return fail({ message: 'Вы временно не можете отправлять сообщения на этом сервере (мут)' });
            }
            if (server.newcomerCooldownSeconds > 0) {
              const remainingMs = new Date(member.joinedAt).getTime() + server.newcomerCooldownSeconds * 1000 - Date.now();
              if (remainingMs > 0) {
                return fail({ message: `Подождите ещё ${Math.ceil(remainingMs / 1000)} с. после присоединения к серверу` });
              }
            }
          }
        }
        // Медленный режим
        const slow = channel.slowMode || 0;
        if (slow > 0) {
          const isOwner = String(server.owner) === String(socket.userId);
          const exempt = isOwner
            || hasPermission(perms, Permissions.MANAGE_MESSAGES)
            || hasPermission(perms, Permissions.MANAGE_CHANNELS)
            || hasPermission(perms, Permissions.ADMINISTRATOR);
          if (!exempt) {
            const key = `${data.channelId}:${socket.userId}`;
            const now = Date.now();
            const waitMs = slow * 1000 - (now - (slowModeTracker.get(key) || 0));
            if (waitMs > 0) {
              return fail({ message: `Медленный режим: подождите ${Math.ceil(waitMs / 1000)} с.` });
            }
            slowModeTracker.set(key, now);
          }
        }
      }
      // Личный чат: отправлять может только участник.
      if (data.dmId) {
        const DirectMessage = require('./models/DirectMessage');
        const dm = await DirectMessage.findById(data.dmId);
        if (!dm) return fail({ message: 'DM not found' });
        if (!dm.participants.some(p => String(p) === String(socket.userId))) {
          return fail({ message: 'Нет доступа к этому чату' });
        }
        // Блокировка в любую сторону закрывает переписку один на один.
        // Основной путь отправки идёт именно через сокет, поэтому без этой
        // проверки чёрный список не работал бы вовсе (см. пояснение в
        // routes/directMessages.js).
        if (dm.participants.length === 2 && !dm.isGroup && !dm.name) {
          const other = dm.participants.find(p => String(p) !== String(socket.userId));
          if (other && await isCommunicationBlocked(socket.userId, other)) {
            return fail({ message: 'Отправка сообщений недоступна', blocked: true });
          }
        }
      }

      // Пересылка сообщения: подтягиваем оригинал и копируем его содержимое,
      // сохраняя снимок об авторе исходника.
      if (data.forwardOf) {
        const original = await Message.findById(data.forwardOf).populate('author', 'username avatar');
        if (!original) return fail({ message: 'Исходное сообщение не найдено' });
        messageData.content = original.content || '';
        messageData.attachments = (original.attachments || []).map(a => ({ url: a.url, filename: a.filename, size: a.size, type: a.type }));
        messageData.embeds = Array.isArray(original.embeds) ? original.embeds.map(e => (e.toObject ? e.toObject() : e)) : [];
        messageData.poll = null;
        messageData.replyTo = null;
        messageData.forwardedFrom = {
          authorId: original.author?._id || original.author || null,
          authorUsername: original.author?.username || 'Пользователь',
          authorAvatar: original.author?.avatar || null,
          content: original.content || '',
          createdAt: original.createdAt,
        };
      }

      const message = new Message(messageData);

      // Parse mentions
      if (message.content) {
        const foundMentions = [];

        // Handle User Mentions
        const escapeRegex = (str) => String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const userMentionRegex = /@([\p{L}\p{N}_.-]+)/gu;
        let userMatch;
        while ((userMatch = userMentionRegex.exec(message.content)) !== null) {
          const username = userMatch[1];
          const mentionedUser = await User.findOne({ username: new RegExp(`^${escapeRegex(username)}$`, 'i') });
          if (mentionedUser) {
            if (data.channelId) {
              const channel = await Channel.findById(data.channelId);
              const server = await Server.findById(channel?.server);
              if (server && server.members.some(m => String(m.user) === String(mentionedUser._id))) {
                foundMentions.push(mentionedUser._id);
              }
            } else {
              foundMentions.push(mentionedUser._id);
            }
          }
        }

        // Handle Role Mentions (only in channels)
        if (data.channelId) {
          const channel = await Channel.findById(data.channelId);
          const server = await Server.findById(channel?.server);
          if (server) {
            const perms = computePermissions(socket.userId, server, channel);
            const canMentionEveryone = hasPermission(perms, Permissions.MENTION_EVERYONE);

            server.roles.forEach(role => {
              const cleanRoleName = (role.name || '').replace(/^@+/, '');
              if (role.name !== '@everyone' && cleanRoleName !== 'everyone' && message.content.includes(`@${cleanRoleName}`)) {
                // If it's a role mention, verify permission or if role is mentionable
                if (canMentionEveryone || role.mentionable) {
                  server.members.forEach(member => {
                    if (member.roles.some(r => String(r) === String(role._id))) {
                      foundMentions.push(member.user);
                    }
                  });
                }
              }
            });

            // Handle @everyone and @here
            if (message.content.includes('@everyone') || message.content.includes('@here')) {
              if (canMentionEveryone) {
                server.members.forEach(member => {
                  foundMentions.push(member.user);
                });
              }
            }
          }
        }

        if (foundMentions.length > 0) {
          message.mentions = [...new Set(foundMentions.map(id => String(id)))];
        }
      }

      // Extract URL Previews
      const urlRegex = /(https?:\/\/[^\s]+)/g;
      const urls = message.content ? message.content.match(urlRegex) : null;
      if (urls && urls.length > 0) {
        try {
          const { getUrlPreview } = require('./utils/urlPreview');
          const uniqueUrls = [...new Set(urls)];
          const previewPromises = uniqueUrls.slice(0, 3).map(getUrlPreview);
          const previews = await Promise.all(previewPromises);
          const validPreviews = previews.filter(p => p !== null);
          if (validPreviews.length > 0) {
            message.embeds = [...(message.embeds || []), ...validPreviews];
          }
        } catch (err) {
          console.error('URL Preview error:', err);
        }
      }

      await message.save();
      await message.populate({ path: 'author', select: 'username avatar activity badges displayedTag', populate: { path: 'displayedTag.server', select: 'name icon tag' } });
      if (message.replyTo) {
        await message.populate({
          path: 'replyTo',
          populate: { path: 'author', select: 'username avatar activity badges displayedTag', populate: { path: 'displayedTag.server', select: 'name icon tag' } }
        });
      }

      if (data.channelId) {
        const fullMessage = await Message.findById(message._id)
          .populate({ path: 'author', select: 'username avatar activity badges displayedTag', populate: { path: 'displayedTag.server', select: 'name icon tag' } })
          .populate({ path: 'mentions', select: 'username badges displayedTag', populate: { path: 'displayedTag.server', select: 'name icon tag' } })
          .populate({
            path: 'replyTo',
            populate: { path: 'author', select: 'username avatar activity badges displayedTag', populate: { path: 'displayedTag.server', select: 'name icon tag' } }
          });
        io.to(`channel-${data.channelId}`).emit('new-message', fullMessage);
        // Открытый канал сокет слушает через комнату channel-*, а об остальных
        // каналах сервера клиент иначе не узнал бы вовсе — и счётчики
        // непрочитанного в боковой панели стояли бы на нуле. Шлём короткий
        // сигнал без текста: содержимое приедет, когда канал откроют.
        if (activityServerId) {
          io.to(`server-${activityServerId}`).except(`channel-${data.channelId}`).emit('channel-activity', {
            channelId: String(data.channelId),
            serverId: String(activityServerId),
            authorId: String(socket.userId),
            messageId: String(message._id),
            createdAt: message.createdAt,
          });
        }

        // Название канала для текста уведомления. Отдельным запросом, потому что
        // в fullMessage поле channel не populate-ится (там ObjectId), а
        // одноимённая переменная выше объявлена в другом блоке и сюда не видна.
        // Ходим в базу только если есть кого уведомлять.
        let pushChannelName = '';
        let mentionChannel = null;
        if (message.mentions && message.mentions.length) {
          try {
            const ch = await Channel.findById(data.channelId).select('name server');
            pushChannelName = ch?.name || '';
            mentionChannel = ch;
          } catch { /* название необязательно — уведомление уйдёт и без него */ }
        }

        // Specifically notify mentioned users if they are not in the channel
        message.mentions.forEach(userId => {
          if (String(userId) !== String(socket.userId)) {
            io.to(`user-${userId}`).emit('mention', mentionChannel
              ? { ...fullMessage.toObject(), channel: mentionChannel.toObject() } : fullMessage);
            // Упомянули, а приложение закрыто — доставим системным уведомлением.
            const authorName = fullMessage.author?.displayName || fullMessage.author?.username || 'Кто-то';
            const channelName = pushChannelName;
            const preview = formatMessagePreview(fullMessage.content, fullMessage.attachments);
            pushIfOffline(userId, {
              title: channelName ? `📢 #${channelName} · @${authorName}` : `📢 Упоминание от @${authorName}`,
              body: preview.body,
              icon: fullMessage.author?.avatar || null,
              image: preview.image,
              tag: `channel-${data.channelId}`,
              url: `/?channel=${data.channelId}`,
              data: { type: 'mention', channelId: String(data.channelId), messageId: String(fullMessage._id) }
            }, 'channelMentions');
          }
        });
      }
      else if (data.dmId) {
        const DirectMessage = require('./models/DirectMessage');
        const dm = await DirectMessage.findById(data.dmId).populate('participants');
        if (dm) {
          dm.participants.forEach(p => io.to(`user-${p._id}`).emit('new-message', message));

          // Личное сообщение — уведомляем всех участников, кроме автора.
          // Имя берём из базы: при аутентификации сокета проставляется только
          // socket.userId, объекта socket.user нет.
          const sender = dm.participants.find(p => String(p._id) === String(socket.userId));
          const authorName = sender?.displayName || sender?.username || 'Новое сообщение';
          const isGroup = (dm.participants || []).length > 2 || !!dm.name;
          // Модерационные обращения помечаем явно: для модератора это рабочая
          // очередь, и он должен отличать её от личной переписки, не открывая.
          const dmTitle = dm.isModeration
            ? `🛡️ Модерация · ${authorName}`
            : (isGroup ? `👥 ${dm.name || 'Групповой чат'} · ${authorName}` : `💬 ${authorName}`);
          const preview = formatMessagePreview(message.content, message.attachments);
          dm.participants.forEach(p => {
            if (String(p._id) === String(socket.userId)) return;
            // Уведомления по этой переписке отключены получателем — не шлём.
            // Проверяем здесь, а не на клиенте: push доставляется системой, и
            // до кода приложения он бы дошёл уже показанным.
            if ((p.mutedDMs || []).some(id => String(id) === String(data.dmId))) return;
            pushIfOffline(p._id, {
              title: dmTitle,
              body: preview.body,
              icon: sender?.avatar || null,
              image: preview.image,
              tag: `dm-${data.dmId}`,
              url: `/?dm=${data.dmId}`,
              data: { type: 'dm', dmId: String(data.dmId), messageId: String(message._id) }
            }, 'directMessages');
          });
        }
      }
        finish({ messageId: String(message._id) });
      } catch (error) { fail({ message: 'Не удалось отправить сообщение' }); }
  });

  socket.on('interactive-button-click', async (data) => {
    try {
      const { messageId, actionId, channelId } = data;
      if (!channelId || !messageId || !actionId) return;

      const userPayload = { _id: socket.user?._id, username: socket.user?.username };
      io.to(`channel-${channelId}`).emit('interactive-button-click', {
        messageId,
        actionId,
        channelId,
        user: userPayload
      });
    } catch (err) {
      console.error('interative-button-click error:', err);
    }
  });

  socket.on('edit-message', async (data) => {
    try {
      const { messageId, content, attachments } = data;
      const message = await Message.findById(messageId);
      if (!message) return;

      if (message.author.toString() !== socket.userId.toString()) {
        return socket.emit('error', { message: 'You can only edit your own messages' });
      }

      message.content = content !== undefined ? content : message.content;
      if (Array.isArray(attachments)) message.attachments = attachments;
      if (data.embeds) message.embeds = data.embeds;
      
      // Re-extract URL Previews on edit if content changed
      if (content !== undefined) {
        const urlRegex = /(https?:\/\/[^\s]+)/g;
        const urls = message.content ? message.content.match(urlRegex) : null;
        if (urls && urls.length > 0) {
          try {
            const { getUrlPreview } = require('./utils/urlPreview');
            const uniqueUrls = [...new Set(urls)];
            const previewPromises = uniqueUrls.slice(0, 3).map(getUrlPreview);
            const previews = await Promise.all(previewPromises);
            const validPreviews = previews.filter(p => p !== null);
            message.embeds = validPreviews;
          } catch (err) { }
        } else {
          message.embeds = [];
        }
      }

      if (data.buttons) message.buttons = data.buttons;
      message.edited = true;
      message.editedAt = new Date();
      await message.save();
      await message.populate({ path: 'author', select: 'username displayName avatar activity badges displayedTag', populate: { path: 'displayedTag.server', select: 'name icon tag' } });
      await message.populate({ path: 'mentions', select: 'username displayName badges displayedTag', populate: { path: 'displayedTag.server', select: 'name icon tag' } });
      if (message.replyTo) {
        await message.populate({
          path: 'replyTo',
          populate: { path: 'author', select: 'username displayName avatar activity badges displayedTag', populate: { path: 'displayedTag.server', select: 'name icon tag' } }
        });
      }

      if (message.channel) {
        io.to(`channel-${message.channel}`).emit('message-updated', message);
      } else if (message.directMessage) {
        const DirectMessage = require('./models/DirectMessage');
        const dm = await DirectMessage.findById(message.directMessage);
        if (dm) dm.participants.forEach(p => io.to(`user-${p._id || p}`).emit('message-updated', message));
      }
    } catch (error) { socket.emit('error', { message: 'Failed to edit message' }); }
  });

  socket.on('delete-message', async (data) => {
    try {
      const { messageId, channelId } = data;
      const msg = await Message.findById(messageId);
      if (!msg) return;

      const isAuthor = String(msg.author) === String(socket.userId);
      let canDelete = isAuthor;

      if (!isAuthor && channelId) {
        const channel = await Channel.findById(channelId);
        if (channel) {
          const server = await Server.findById(channel.server);
          if (server) {
            const perms = computePermissions(socket.userId, server, channel);
            if (hasPermission(perms, Permissions.MANAGE_MESSAGES)) {
              canDelete = true;
            }
          }
        }
      }

      if (canDelete) {
        await Message.findByIdAndDelete(messageId);
        if (channelId) io.to(`channel-${channelId}`).emit('message-deleted', messageId);
        else if (msg.directMessage) {
          const dm = await require('./models/DirectMessage').findById(msg.directMessage);
          if (dm) dm.participants.forEach(p => io.to(`user-${p}`).emit('message-deleted', messageId));
        }
      } else socket.emit('error', { message: 'Insufficient permissions' });
    } catch (error) { }
  });

  socket.on('typing-start', async (data) => {
    if (data.channelId) {
      socket.to(`channel-${data.channelId}`).emit('user-typing', { userId: socket.userId, channelId: data.channelId });
    } else if (data.dmId) {
      try {
        const dm = await DirectMessage.findById(data.dmId);
        if (dm) {
          dm.participants.forEach(p => {
            if (String(p) !== String(socket.userId)) {
              io.to(`user-${p}`).emit('user-typing', { userId: socket.userId, dmId: data.dmId });
            }
          });
        }
      } catch (e) {}
    }
  });
  socket.on('typing-stop', async (data) => {
    if (data.channelId) {
      socket.to(`channel-${data.channelId}`).emit('user-stopped-typing', { userId: socket.userId, channelId: data.channelId });
    } else if (data.dmId) {
      try {
        const dm = await DirectMessage.findById(data.dmId);
        if (dm) {
          dm.participants.forEach(p => {
            if (String(p) !== String(socket.userId)) {
              io.to(`user-${p}`).emit('user-stopped-typing', { userId: socket.userId, dmId: data.dmId });
            }
          });
        }
      } catch (e) {}
    }
  });

  socket.on('activity-update', async (activity) => {
    try {
      const user = await User.findById(socket.userId);
      if (!user) return;

      /*
       * Активность сообщает КАЖДОЕ устройство пользователя, и раньше побеждало
       * то, которое написало последним. Настольный клиент видит запущенную игру
       * и шлёт её, а вкладка в браузере игр не видит и шлёт null — статус
       * «играет» то появлялся, то пропадал без всякой причины.
       *
       * Держим активность на самом сокете, а в профиль пишем первую живую среди
       * всех устройств человека. Тогда null от устройства без игры лишь снимает
       * его собственную активность, а не чужую.
       */
      socket.activity = activity || null;
      if (!activity) {
        const connections = io.sockets.adapter.rooms.get(`user-${String(socket.userId)}`) || new Set();
        for (const sid of connections) {
          const s = io.sockets.sockets.get(sid);
          if (s && s.id !== socket.id && s.activity) { activity = s.activity; break; }
        }
      }

      // Enrich with SteamGridDB icons if it's a game and icons are missing OR remote
      if (activity?.type === 'playing' && activity.name && (!activity.assets || !activity.assets.largeImage || activity.assets.largeImage.startsWith('http'))) {
        try {
          const { getGameIcon } = require('./utils/steamGridDB');
          const iconUrl = await getGameIcon(activity.name);
          if (iconUrl) {
            if (!activity.assets) activity.assets = {};
            activity.assets.largeImage = iconUrl;
          }
        } catch (enrichErr) {
          console.error('Activity enrichment error:', enrichErr);
        }
      }

      // Засчитываем завершившуюся игровую сессию в gameStats (для «Любимых игр»).
      try {
        const { recordGameSession } = require('./utils/gamePlaytime');
        const prevActivity = user.activity && user.activity.toObject ? user.activity.toObject() : user.activity;
        recordGameSession(user, prevActivity, activity, socket.handshake.auth?.timeZone);
      } catch (e) { console.error('Playtime accumulation error:', e); }

      user.activity = activity;
      await user.save();
      io.emit('user-updated', { _id: user._id, activity });
    } catch (err) { }
  });

  socket.on('call-offer', async (data) => {
    const user = await User.findById(socket.userId);
    if (user && user.isBanned) {
      if (user.banExpires && user.banExpires < Date.now()) {
        user.isBanned = false;
        user.banExpires = undefined;
        user.banReason = undefined;
        await user.save();
      } else {
        return socket.emit('error', { message: 'Ваш аккаунт заблокирован. Звонки запрещены.' });
      }
    }

    if (data.dmId && !data.targetUserId) {
      // Group call offer
      try {
        const DirectMessage = require('./models/DirectMessage');
        const dm = await DirectMessage.findById(data.dmId);
        if (dm) {
          /*
           * «Групповой» звонок в переписке на двоих — это обычный личный
           * звонок, и блокировка на него распространяется. Интерфейс сюда не
           * приводит, но проверка на клиенте ничего не стоит обойти: запрос
           * можно отправить и напрямую.
           */
          if (dm.participants.length === 2 && !dm.isGroup && !dm.name) {
            const other = dm.participants.find(p => String(p) !== String(socket.userId));
            if (other && await isCommunicationBlocked(socket.userId, other)) {
              return socket.emit('error', { message: 'Звонок недоступен', blocked: true });
            }
          }

          console.log(`[Call] Group offer from ${socket.userId} in DM ${data.dmId}`);
          const callerName = user?.displayName || user?.username || 'Кто-то';
          // Раньше здесь использовался callerAvatar, объявленный только в ветке
          // личного звонка: на первом же участнике ReferenceError обрывал цикл
          // (ошибку глотал catch ниже), и вызов доходил лишь до одного человека.
          const callerAvatar = user?.avatar || null;
          dm.participants.forEach(p => {
            if (String(p) !== String(socket.userId)) {
              io.to(`user-${String(p)}`).emit('call-offer', {
                fromUserId: String(socket.userId),
                offer: data.offer,
                dmId: data.dmId,
                isGroup: true
              });
              pushIfOffline(p, {
                title: dm.name ? `📞 Групповой звонок · ${dm.name}` : '📞 Групповой звонок',
                body: `${callerName} звонит`,
                ...CALL_PUSH_OPTS,
                icon: callerAvatar || null,
                tag: `call-${data.dmId}`,
                url: `/?dm=${data.dmId}`,
                data: { type: 'call', dmId: String(data.dmId), isGroup: true, caller: String(socket.userId) }
              }, 'voiceCalls');
            }
          });
        }
      } catch (err) { console.error('[Call] групповой вызов:', err.message); }
    } else {
      /*
       * Личный звонок при блокировке не проходит — в любую сторону.
       *
       * Проверка была только на переписке, и звонок оставался обходным путём:
       * заблокированный не мог написать, но мог позвонить, а у собеседника
       * ещё и звенел вызов. Для чёрного списка это дыра того же рода, что и
       * доставка сообщений.
       *
       * Групповые звонки не трогаем: блокировка одного участника не повод
       * отрезать человека от общей беседы (так же, как с сообщениями).
       */
      if (data.targetUserId && await isCommunicationBlocked(socket.userId, data.targetUserId)) {
        return socket.emit('error', { message: 'Звонок недоступен', blocked: true });
      }

      console.log(`[Call] Offer from ${socket.userId} to ${data.targetUserId}`);
      io.to(`user-${String(data.targetUserId)}`).emit('call-offer', { fromUserId: String(socket.userId), offer: data.offer, dmId: data.dmId });
      const callerAvatar = user?.avatar || null;
      const callerDisplayName = user?.displayName || user?.username || 'Кто-то';
      pushIfOffline(data.targetUserId, {
        title: '📞 Входящий звонок',
        body: `${callerDisplayName} звонит вам`,
        ...CALL_PUSH_OPTS,
        icon: callerAvatar,
        tag: `call-${data.dmId || data.targetUserId}`,
        url: data.dmId ? `/?dm=${data.dmId}` : '/',
        data: { type: 'call', dmId: data.dmId ? String(data.dmId) : null, caller: String(socket.userId) }
      }, 'voiceCalls');
    }
  });

  socket.on('call-end', async (data) => {
    if (data.dmId && !data.targetUserId) {
      // Notify all in DM room
      io.to(`dm-call-${data.dmId}`).emit('call-end', { fromUserId: socket.userId, dmId: data.dmId });
    } else {
      console.log(`[Call] End from ${socket.userId} to ${data.targetUserId}`);
      io.to(`user-${data.targetUserId}`).emit('call-end', { fromUserId: socket.userId, dmId: data.dmId });
    }
  });

  socket.on('join-dm-call', async (data) => {
    if (!data?.dmId) return;
    const pendingKey = `${socket.userId}:${data.dmId}`;
    const pendingDm = pendingDmLeaves.get(pendingKey);
    /*
     * resume — устройство возвращается в звонок после обрыва своего сокета.
     * Если за это время человек зашёл в голос с другого устройства, возвращать
     * звонок сюда нельзя: иначе проснувшийся телефон отбирал бы голос у ПК.
     */
    if (data.resume && hasOtherLiveVoiceSession(socket.userId, socket.id)) {
      if (pendingDm) { clearTimeout(pendingDm.timer); pendingDm.finish(); }
      socket.emit('force-end-dm-call', { dmId: String(data.dmId), reason: 'other-device', sameCall: false });
      return;
    }
    console.log(`[Call] User ${socket.userId} joined DM room ${data.dmId}`);
    // Возвращение в звонок после обрыва сокета — сессия продолжается.
    if (pendingDm) { clearTimeout(pendingDm.timer); pendingDmLeaves.delete(pendingKey); }
    await disconnectOtherVoiceSessions(socket.userId, socket.id, { dmId: data.dmId });
    socket.join(`dm-call-${data.dmId}`);
    socket.dmCallId = data.dmId;
    const requestedJoinedAt = Number(data?.joinedVoiceAt);
    const isValidJoinedAt = requestedJoinedAt && !isNaN(requestedJoinedAt) && requestedJoinedAt > 0 && requestedJoinedAt <= (Date.now() + 5000);
    socket.joinedVoiceAt = isValidJoinedAt ? requestedJoinedAt : Date.now();
    socket.to(`dm-call-${data.dmId}`).emit('dm-call-user-joined', { userId: socket.userId });
    const room = io.sockets.adapter.rooms.get(`dm-call-${data.dmId}`);
    const existing = [];
    if (room) {
      for (const sid of room) {
        const s = io.sockets.sockets.get(sid);
        if (s && s.userId && s.userId !== socket.userId) existing.push(String(s.userId));
      }
    }
    socket.emit('dm-call-existing-users', existing);
    socket.emit('voice-presences-snapshot', {
      channelId: `call-${data.dmId}`,
      presences: getPresencesSnapshot(`call-${data.dmId}`),
    });
    broadcastDmCallState(data.dmId);
  });

  // Снимок идущих звонков в переписках пользователя — при запуске клиента и
  // после переподключения сокета.
  socket.on('get-dm-call-states', async (_data, ack) => {
    if (typeof ack !== 'function') return;
    try {
      const DirectMessage = require('./models/DirectMessage');
      const dms = await DirectMessage.find({ participants: socket.userId }).select('_id').lean();
      const states = {};
      dms.forEach(d => {
        const ids = dmCallUserIds(d._id);
        if (ids.length) states[String(d._id)] = ids;
      });
      ack(states);
    } catch (e) { ack({}); }
  });

  socket.on('leave-dm-call', (data) => {
    const dmId = data?.dmId || socket.dmCallId;
    // Сокет уже не в этом звонке (звонок переехал на другое устройство) —
    // запоздалый выход не должен объявлять собеседникам, что человек ушёл.
    // Если же это сокет после переподключения, не успевший вернуться в звонок,
    // отложенный выход прежнего сокета завершаем сразу.
    if (dmId && !socket.rooms.has(`dm-call-${dmId}`)) {
      const pending = pendingDmLeaves.get(`${socket.userId}:${dmId}`);
      if (pending) { clearTimeout(pending.timer); pending.finish(); }
      if (String(socket.dmCallId || '') === String(dmId)) socket.dmCallId = null;
      return;
    }
    // Обработчик один: второй такой же ниже по файлу рассылал
    // dm-call-user-left повторно, и у собеседника звонок «завершался» дважды.
    if (dmId) {
      console.log(`[Call] User ${socket.userId} left DM room ${dmId}`);
      finalizeVoiceSession(socket, null, dmId);
      cleanupUserPresencesInChannel('call-' + dmId, socket.userId, io);
      socket.leave(`dm-call-${dmId}`);
      socket.to(`dm-call-${dmId}`).emit('dm-call-user-left', { userId: socket.userId });
      broadcastDmCallState(dmId);
    }
    socket.dmCallId = null;
    socket.joinedVoiceAt = null;
  });

  // --- Voice presence lifecycle ---
  // The mini-app sends a "channelHint" — either the LiveKit room name (e.g.
  // "call-<dmId>" or "channel-<id>") — and the server validates the user is
  // actually in that room before broadcasting.

  function presenceSocketRoom(channelId) {
    if (channelId.startsWith('call-')) return 'dm-call-' + channelId.slice(5);
    if (channelId.startsWith('channel-')) return 'voice-channel-' + channelId.slice(8);
    return null;
  }
  function userIsInPresenceChannel(s, channelId) {
    if (channelId.startsWith('call-')) return s.dmCallId === channelId.slice(5);
    if (channelId.startsWith('channel-')) return String(s.voiceChannelId) === channelId.slice(8);
    return false;
  }

  socket.on('voice-presence-create', (data) => {
    const { sessionId, channelId, displayName, avatar, appId } = data || {};
    if (!sessionId || !channelId || !userIsInPresenceChannel(socket, channelId)) return;
    const room = presenceSocketRoom(channelId);
    if (!room) return;
    const presence = {
      sessionId, channelId,
      ownerUserId: String(socket.userId),
      displayName: displayName || 'Мини-приложение',
      avatar: avatar || null,
      appId: appId ? String(appId) : null,
      background: null,
      controls: [],
    };
    setPresence(channelId, presence);
    io.to(room).emit('voice-presence-added', presence);
    if (typeof socket._ownedPresences !== 'object') socket._ownedPresences = new Set();
    socket._ownedPresences.add(sessionId + '|' + channelId);
  });

  socket.on('voice-presence-update', (data) => {
    const { sessionId, channelId, patch } = data || {};
    const m = voicePresencesByChannel.get(String(channelId));
    const presence = m?.get(sessionId);
    if (!presence || presence.ownerUserId !== String(socket.userId)) return;
    if (patch.background !== undefined) presence.background = patch.background;
    if (patch.subtitle !== undefined) presence.subtitle = patch.subtitle;
    if (patch.accentColor !== undefined) presence.accentColor = patch.accentColor;
    if (patch.displayName !== undefined) presence.displayName = patch.displayName;
    if (patch.avatar !== undefined) presence.avatar = patch.avatar;
    if (Array.isArray(patch.controls)) presence.controls = patch.controls;
    if (patch.controlPatch) {
      const ctrl = (presence.controls || []).find(c => c.id === patch.controlPatch.id);
      if (ctrl) Object.assign(ctrl, patch.controlPatch.partial || {});
    }
    const room = presenceSocketRoom(channelId);
    if (room) io.to(room).emit('voice-presence-updated', presence);
  });

  socket.on('voice-presence-destroy', (data) => {
    const { sessionId, channelId } = data || {};
    const m = voicePresencesByChannel.get(String(channelId));
    const presence = m?.get(sessionId);
    if (!presence || presence.ownerUserId !== String(socket.userId)) return;
    removePresence(channelId, sessionId);
    const room = presenceSocketRoom(channelId);
    if (room) io.to(room).emit('voice-presence-removed', { sessionId, channelId });
    socket._ownedPresences?.delete(sessionId + '|' + channelId);
  });

  // Any voice-channel member can send a control — forwarded to the presence owner.
  socket.on('voice-presence-control', (data) => {
    const { sessionId, channelId, controlId, value } = data || {};
    if (!userIsInPresenceChannel(socket, channelId)) return;
    const presence = voicePresencesByChannel.get(String(channelId))?.get(sessionId);
    if (!presence) return;
    io.to(`user-${presence.ownerUserId}`).emit('voice-presence-control', {
      sessionId, channelId, controlId, value, fromUserId: String(socket.userId),
    });
  });

  socket.on('join-voice-channel', async (data) => {
    try {
      const user = await User.findById(socket.userId);
      if (user && user.isBanned) {
        if (user.banExpires && user.banExpires < Date.now()) {
          user.isBanned = false;
          user.banExpires = undefined;
          user.banReason = undefined;
          await user.save();
        } else {
          return socket.emit('error', { message: 'Ваш аккаунт заблокирован. Доступ в голосовые каналы запрещен.' });
        }
      }

      const channelId = data.channelId;
      const channel = await Channel.findById(channelId);
      if (!channel) return;

      const fullServer = await Server.findById(channel.server);
      const perms = computePermissions(socket.userId, fullServer, channel);
      if (!hasPermission(perms, Permissions.CONNECT)) {
        socket.emit('error', { message: 'No permission to connect to this channel' });
        return;
      }

      // Возвращение после обрыва сокета: отложенный выход отменяем. Если человек
      // вернулся в другой канал — прежний выход завершаем сразу.
      const userKey = String(socket.userId);
      const pendingLeave = pendingVoiceLeaves.get(userKey);
      // Пока сокет этого устройства лежал, человек зашёл в голос с другого —
      // голос остаётся там, а это устройство из канала выходит.
      if (data?.resume && hasOtherLiveVoiceSession(socket.userId, socket.id)) {
        if (pendingLeave) { clearTimeout(pendingLeave.timer); pendingLeave.finish(); }
        socket.emit('force-disconnect-voice', { reason: 'other-device' });
        return;
      }
      const returning = !!pendingLeave && pendingLeave.channelId === String(channelId);
      if (pendingLeave) {
        clearTimeout(pendingLeave.timer);
        pendingVoiceLeaves.delete(userKey);
        if (!returning) pendingLeave.finish();
      }
      // Повторный вход того же сокета в тот же канал (переподключение LiveKit,
      // повтор события клиентом) — не новый вход для остальных.
      const alreadyHere = String(socket.voiceChannelId || '') === String(channelId);

      if (socket.voiceChannelId && socket.voiceChannelId !== channelId) {
        finalizeVoiceSession(socket, socket.voiceChannelId);
        cleanupUserPresencesInChannel('channel-' + socket.voiceChannelId, socket.userId, io);
        endWatchIfHost(socket.voiceChannelId, socket.userId, io);
        socket.leave(`voice-channel-${socket.voiceChannelId}`);
        resetVoiceFlags(socket);
        io.to(`voice-channel-${socket.voiceChannelId}`).emit('voice-user-left', { userId: socket.userId });
        removeRoomPosition(socket.voiceChannelId, socket.userId);
        io.to(`voice-channel-${socket.voiceChannelId}`).emit('room-position-removed', { channelId: socket.voiceChannelId, userId: String(socket.userId) });
        await notifyVoiceChannelUpdate(socket.voiceChannelId);
      }

      // Отключаем прочие устройства этого пользователя из голосовых каналов,
      // чтобы активной осталась только новая сессия (поведение как в Discord).
      await disconnectOtherVoiceSessions(socket.userId, socket.id, { channelId });

      const requestedJoinedAt = Number(data?.joinedVoiceAt);
      const isValidJoinedAt = requestedJoinedAt && !isNaN(requestedJoinedAt) && requestedJoinedAt > 0 && requestedJoinedAt <= (Date.now() + 5000);

      socket.join(`voice-channel-${channelId}`); socket.voiceChannelId = channelId;
      // Состояние присылает клиент: при обычном входе демонстрации и камеры нет,
      // при повторном входе после переподключения сокета — то, что идёт сейчас.
      // Раньше флаги оставались от прошлого сеанса: вышел, не остановив эфир, —
      // и при следующем входе «эфир» висел у ника, хотя трансляции не было.
      socket.isScreenSharing = !!data?.isScreenSharing;
      socket.isVideoOn = !!data?.isVideoOn;
      if (typeof data?.isMuted === 'boolean') socket.isMuted = data.isMuted;
      if (typeof data?.isDeafened === 'boolean') socket.isDeafened = data.isDeafened;
      socket.joinedVoiceAt = isValidJoinedAt ? requestedJoinedAt : Date.now();
      const existingUsers = await getVoiceChannelUsers(channelId);
      // Presence хранятся под ключом LiveKit-комнаты ('channel-<id>'), а не под сырым id —
      // иначе зашедший позже не получал снапшот presence (нет плитки мини-аппа).
      socket.emit('voice-presences-snapshot', { channelId, presences: getPresencesSnapshot('channel-' + channelId) });
      // user is already declared above
      const memberRec = (fullServer.members || []).find(m => String(m.user) === String(socket.userId));
      const serverNickname = memberRec?.nickname || null;
      await user.populate('displayedTag.server', 'name icon tag');
      if (!returning && !alreadyHere) socket.to(`voice-channel-${channelId}`).emit('voice-user-joined', {
        userId: socket.userId,
        user: {
          _id: user._id,
          username: user.username,
          displayName: user.displayName || null,
          nickname: serverNickname,
          avatar: user.avatar,
          banner: user.banner,
          badges: user.badges || [],
          displayedTag: user.displayedTag || null,
          isMuted: socket.isMuted || false,
          isDeafened: socket.isDeafened || false,
          isScreenSharing: socket.isScreenSharing || false,
          isServerMuted: socket.isServerMuted || false,
          isServerDeafened: socket.isServerDeafened || false,
          joinedVoiceAt: socket.joinedVoiceAt
        }
      });
      socket.emit('voice-existing-users', existingUsers);
      socket.emit('voice-server-state-update', {
        isServerMuted: socket.isServerMuted || false,
        isServerDeafened: socket.isServerDeafened || false,
        myNickname: serverNickname,
      });

      // 3D-комната: даём присоединившемуся снапшот позиций всех, кто уже в
      // комнате, назначаем ему случайную стартовую позицию и рассылаем её остальным.
      if (channel.type === 'room') {
        socket.emit('room-positions-snapshot', { channelId, positions: getRoomPositionsSnapshot(channelId) });
        const startPos = { x: (Math.random() - 0.5) * 6, z: (Math.random() - 0.5) * 6 };
        setRoomPosition(channelId, socket.userId, startPos);
        io.to(`voice-channel-${channelId}`).emit('room-position-update', { channelId, userId: String(socket.userId), ...startPos });
      }

      await notifyVoiceChannelUpdate(channelId);

      // If a collaborative mini-app session (e.g. watch-together) is active in
      // this channel, auto-open the app for the joining member so they sync up.
      const activeWatch = miniappWatchByChannel.get(channelId);
      if (activeWatch && String(activeWatch.hostUserId) !== String(socket.userId)) {
        socket.emit('miniapp-open-app', { appId: activeWatch.appId });
      }
    } catch (e) { console.error('Join voice error', e); }
  });

  // Generic real-time relay between members of a voice channel who have the same
  // mini-app open. Powers collaborative apps via zvon.broadcast(event, data).
  socket.on('miniapp-broadcast', (data) => {
    const { channelId, appId, event, data: payload, open } = data || {};
    if (!channelId || !appId || !event) return;
    socket.to(`voice-channel-${channelId}`).emit('miniapp-broadcast', {
      appId, event, data: payload, fromUserId: String(socket.userId),
    });
    if (open) {
      miniappWatchByChannel.set(channelId, { appId, hostUserId: String(socket.userId), ts: Date.now() });
      socket.to(`voice-channel-${channelId}`).emit('miniapp-open-app', { appId });
    }
    // A collaborative session ends — stop auto-opening for late joiners.
    if (event === 'stop') {
      const w = miniappWatchByChannel.get(channelId);
      if (w && w.appId === appId) miniappWatchByChannel.delete(channelId);
    }
  });

  socket.on('admin-voice-kick', async (data) => {
    try {
      const { userId, channelId } = data;
      const ch = await Channel.findById(channelId);
      if (!ch) return;
      const server = await Server.findById(ch.server);
      if (!server) return;

      const perms = computePermissions(socket.userId, server);
      if (!hasPermission(perms, Permissions.MOVE_MEMBERS)) return;

      const connections = io.sockets.adapter.rooms.get(`user-${userId}`);
      if (connections) {
        for (const sid of connections) {
          const s = io.sockets.sockets.get(sid);
          if (s && s.voiceChannelId === channelId) {
            s.emit('force-disconnect-voice');
            s.leave(`voice-channel-${channelId}`);
            s.voiceChannelId = null;
            resetVoiceFlags(s);
            io.to(`voice-channel-${channelId}`).emit('voice-user-left', { userId });
            await notifyVoiceChannelUpdate(channelId);
            
            await logAction({
              serverId: ch.server,
              executorId: socket.userId,
              targetId: userId,
              targetModel: 'User',
              action: 'MEMBER_VOICE_KICK',
              reason: `Kicked from voice channel #${ch.name}`
            });
          }
        }
      }
    } catch (e) { console.error('Voice kick error', e); }
  });

  socket.on('voice-state-update', (data) => {
    if (!socket.voiceChannelId || socket.voiceChannelId !== data.channelId) return;

    const wasMuted = socket.isMuted;
    const wasDeafened = socket.isDeafened;

    socket.isMuted = !!data.isMuted;
    socket.isDeafened = !!data.isDeafened;
    socket.isScreenSharing = !!data.isScreenSharing;
    socket.isVideoOn = !!data.isVideoOn;

    // МОМЕНТАЛЬНО транслируем состояние остальным — без ожидания записи в аудит/БД,
    // иначе мьют-бар «подвисал» (бродкаст ждал завершения logAction).
    socket.to(`voice-channel-${data.channelId}`).emit('voice-user-state-update', {
      userId: socket.userId,
      isMuted: socket.isMuted,
      isDeafened: socket.isDeafened,
      isScreenSharing: socket.isScreenSharing,
      isVideoOn: socket.isVideoOn,
      isServerMuted: socket.isServerMuted || false,
      isServerDeafened: socket.isServerDeafened || false
    });
    notifyVoiceChannelUpdate(data.channelId).catch(() => {});

    // Аудит self mute/deaf — асинхронно, не блокируя трансляцию.
    if (wasMuted !== socket.isMuted || wasDeafened !== socket.isDeafened) {
      Channel.findById(data.channelId).then(channel => {
        if (!channel) return;
        return logAction({
          serverId: channel.server,
          executorId: socket.userId,
          targetId: socket.userId,
          targetModel: 'User',
          action: 'MEMBER_VOICE_SELF_STATE',
          changes: [
            { key: 'isMuted', oldValue: wasMuted, newValue: socket.isMuted },
            { key: 'isDeafened', oldValue: wasDeafened, newValue: socket.isDeafened }
          ].filter(c => c.oldValue !== c.newValue)
        });
      }).catch(() => {});
    }
  });

  socket.on('leave-voice-channel', async (data) => {
    const channelId = data.channelId;
    // Игнорируем, если этот сокет уже не числится в данном канале — иначе при
    // переезде на другое устройство запоздалый leave со старого устройства
    // прислал бы лишний voice-user-left и убрал участника с нового устройства.
    if (String(socket.voiceChannelId || '') !== String(channelId)) return;
    finalizeVoiceSession(socket, channelId);
    cleanupUserPresencesInChannel('channel-' + channelId, socket.userId, io);
    endWatchIfHost(channelId, socket.userId, io);
    socket.leave(`voice-channel-${channelId}`);
    socket.voiceChannelId = null;
    socket.joinedVoiceAt = null;
    resetVoiceFlags(socket);
    io.to(`voice-channel-${channelId}`).emit('voice-user-left', { userId: socket.userId });
    removeRoomPosition(channelId, socket.userId);
    io.to(`voice-channel-${channelId}`).emit('room-position-removed', { channelId, userId: String(socket.userId) });
    await notifyVoiceChannelUpdate(channelId);
  });

  // 3D-комната: пользователь перетащил свою аватарку. Рассылаем позицию всем
  // прочим участникам того же голосового канала.
  socket.on('room-avatar-change', (data) => {
    const { channelId, avatar } = data || {};
    if (!channelId || String(socket.voiceChannelId || '') !== String(channelId)) return;
    if (avatar !== 'male' && avatar !== 'female') return;
    const userId = String(socket.userId);
    const pos = roomPositionsByChannel.get(String(channelId))?.get(userId);
    if (!pos || pos.avatar === avatar) return;
    pos.avatar = avatar;
    socket.to(`voice-channel-${channelId}`).emit('room-avatar-change', { channelId, userId, avatar });
  });

  socket.on('room-position-update', (data) => {
    const { channelId, x, z } = data || {};
    if (!channelId || String(socket.voiceChannelId || '') !== String(channelId)) return;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    const seat = data.seat;
    const userId = String(socket.userId);
    if (seat != null) {
      if (!Number.isInteger(seat) || seat < 0 || seat >= 16) return;
      const positions = roomPositionsByChannel.get(String(channelId));
      if (positions) {
        for (const [other, position] of positions) {
          if (other !== userId && position.seat === seat) {
            socket.emit('room-seat-busy', { channelId, seat });
            return;
          }
        }
      }
      // Same four tables and clockwise chair order as roomModels.ts.
      const [dx, dz] = [[0, 1], [1, 0], [0, -1], [-1, 0]][seat % 4];
      const pos = { seat, x: (seat < 8 ? -6 : 6) + dx * 1.37, z: (seat % 8 < 4 ? -5 : 5) + dz * 1.37 };
      setRoomPosition(channelId, userId, pos);
      io.to(`voice-channel-${channelId}`).emit('room-position-update', { channelId, userId, ...pos });
      return;
    }
    const pos = { x: Math.max(-13.5, Math.min(13.5, x)), z: Math.max(-13.5, Math.min(13.5, z)), sprint: data.sprint === true };
    setRoomPosition(channelId, socket.userId, pos);
    socket.to(`voice-channel-${channelId}`).emit('room-position-update', { channelId, userId: String(socket.userId), ...pos });
  });

  // 3D-комната: клиент просит актуальный снапшот позиций. Нужен потому, что
  // three.js-сцена инициализируется асинхронно и обычно НЕ успевает подписаться
  // на 'room-positions-snapshot' к моменту его отправки при входе в voice-канал.
  // Клиент повторно запрашивает снапшот, когда сцена готова.
  socket.on('room-request-snapshot', (data) => {
    const { channelId } = data || {};
    if (!channelId || String(socket.voiceChannelId || '') !== String(channelId)) return;
    socket.emit('room-positions-snapshot', { channelId, positions: getRoomPositionsSnapshot(channelId) });
  });

  // Перемещение участника между голосовыми каналами.
  // Отвечаем подтверждением: раньше при любом отказе (нет прав, участник вышел
  // из голосового) обработчик молча возвращался, и модератор видел ровно ничего.
  socket.on('admin-voice-move', async (data, ack) => {
    const reply = (payload) => { if (typeof ack === 'function') ack(payload); };
    try {
      const { userId, channelId } = data || {};
      const targetChannel = await Channel.findById(channelId);
      if (!targetChannel) {
        console.log('[VoiceMove] отказ: канал назначения не найден', channelId);
        return reply({ ok: false, error: 'Канал назначения не найден.' });
      }
      const server = await Server.findById(targetChannel.server);
      if (!server) return reply({ ok: false, error: 'Сервер канала не найден.' });

      const perms = computePermissions(socket.userId, server);
      if (!hasPermission(perms, Permissions.MOVE_MEMBERS)) {
        console.log(`[VoiceMove] отказ: у ${socket.userId} нет права MOVE_MEMBERS`);
        return reply({ ok: false, error: 'Недостаточно прав для перемещения участников.' });
      }

      const connections = io.sockets.adapter.rooms.get(`user-${userId}`) || new Set();
      console.log(`[VoiceMove] ${socket.userId} -> ${userId} в канал ${channelId}; сокетов у участника: ${connections.size}`);
      let sent = 0;
      for (const sid of connections) {
        const s = io.sockets.sockets.get(sid);
        // Перемещать можно только того, кто уже сидит в голосовом канале этого
        // же сервера, и только в другой канал. Иначе это не перемещение, а
        // насильное подключение человека к разговору.
        if (!s || !s.voiceChannelId) continue;
        if (String(s.voiceChannelId) === String(channelId)) continue;
        const fromChannel = await Channel.findById(s.voiceChannelId).select('server');
        if (!fromChannel || String(fromChannel.server) !== String(targetChannel.server)) continue;
        s.emit('force-join-voice', { channelId });
        sent++;
      }

      if (!sent) {
        console.log(`[VoiceMove] отказ: ${userId} не числится в голосовом канале этого сервера`);
        return reply({ ok: false, error: 'Участник сейчас не в голосовом канале этого сервера.' });
      }
      console.log(`[VoiceMove] отправлено force-join-voice на ${sent} устройств(о)`);

      await logAction({
        serverId: targetChannel.server,
        executorId: socket.userId,
        targetId: userId,
        targetModel: 'User',
        action: 'MEMBER_VOICE_MOVE',
        reason: `Moved to voice channel #${targetChannel.name}`
      });

      reply({ ok: true, sent });
    } catch (e) {
      console.error('Move error', e);
      reply({ ok: false, error: 'Внутренняя ошибка сервера.' });
    }
  });

  socket.on('admin-voice-mute', async (data, ack) => {
    const reply = (payload) => { if (typeof ack === 'function') ack(payload); };
    try {
      const { userId, muted, serverId } = data || {};
      const server = await Server.findById(serverId);
      if (!server) return reply({ ok: false, error: 'Сервер не найден' });
      const perms = computePermissions(socket.userId, server);
      if (!hasPermission(perms, Permissions.MUTE_MEMBERS)) {
        return reply({ ok: false, error: 'Недостаточно прав' });
      }

      const connections = io.sockets.adapter.rooms.get(`user-${userId}`);
      if (connections) {
        for (const sid of connections) {
          const s = io.sockets.sockets.get(sid);
          if (s) {
            s.isServerMuted = !!muted;
            const updatePayload = {
              userId: userId,
              isMuted: !!s.isMuted,
              isDeafened: !!s.isDeafened,
              isScreenSharing: !!s.isScreenSharing,
              isVideoOn: !!s.isVideoOn,
              isServerMuted: s.isServerMuted,
              isServerDeafened: s.isServerDeafened
            };
            if (s.voiceChannelId) {
              io.to(`voice-channel-${s.voiceChannelId}`).emit('voice-user-state-update', updatePayload);
              await notifyVoiceChannelUpdate(s.voiceChannelId);
            }
            if (serverId) {
              io.to(`server-${serverId}`).emit('voice-user-state-update', updatePayload);
            }
            s.emit('voice-server-state-update', { isServerMuted: s.isServerMuted, isServerDeafened: s.isServerDeafened });
          }
        }
        
        await logAction({
          serverId: serverId,
          executorId: socket.userId,
          targetId: userId,
          targetModel: 'User',
          action: 'MEMBER_VOICE_SERVER_MUTE',
          changes: [{ key: 'isServerMuted', newValue: !!muted }]
        });
      }
      reply({ ok: true, isServerMuted: !!muted });
    } catch (e) {
      console.error('admin-voice-mute error:', e);
      reply({ ok: false, error: 'Внутренняя ошибка сервера' });
    }
  });

  socket.on('admin-voice-deafen', async (data, ack) => {
    const reply = (payload) => { if (typeof ack === 'function') ack(payload); };
    try {
      const { userId, deafened, serverId } = data || {};
      const server = await Server.findById(serverId);
      if (!server) return reply({ ok: false, error: 'Сервер не найден' });
      const perms = computePermissions(socket.userId, server);
      if (!hasPermission(perms, Permissions.DEAFEN_MEMBERS)) {
        return reply({ ok: false, error: 'Недостаточно прав' });
      }

      const connections = io.sockets.adapter.rooms.get(`user-${userId}`);
      if (connections) {
        for (const sid of connections) {
          const s = io.sockets.sockets.get(sid);
          if (s) {
            s.isServerDeafened = !!deafened;
            const updatePayload = {
              userId: userId,
              isMuted: !!s.isMuted,
              isDeafened: !!s.isDeafened,
              isScreenSharing: !!s.isScreenSharing,
              isVideoOn: !!s.isVideoOn,
              isServerMuted: s.isServerMuted,
              isServerDeafened: s.isServerDeafened
            };
            if (s.voiceChannelId) {
              io.to(`voice-channel-${s.voiceChannelId}`).emit('voice-user-state-update', updatePayload);
              await notifyVoiceChannelUpdate(s.voiceChannelId);
            }
            if (serverId) {
              io.to(`server-${serverId}`).emit('voice-user-state-update', updatePayload);
            }
            s.emit('voice-server-state-update', { isServerMuted: s.isServerMuted, isServerDeafened: s.isServerDeafened });
          }
        }
        
        await logAction({
          serverId: serverId,
          executorId: socket.userId,
          targetId: userId,
          targetModel: 'User',
          action: 'MEMBER_VOICE_SERVER_DEAFEN',
          changes: [{ key: 'isServerDeafened', newValue: !!deafened }]
        });
      }
      reply({ ok: true, isServerDeafened: !!deafened });
    } catch (e) {
      console.error('admin-voice-deafen error:', e);
      reply({ ok: false, error: 'Внутренняя ошибка сервера' });
    }
  });

  socket.on('disconnect', async () => {
    if (socket.voiceChannelId) {
      const channelId = socket.voiceChannelId;
      const userKey = String(socket.userId);
      const finish = async () => {
        const cur = pendingVoiceLeaves.get(userKey);
        if (cur && cur.finish === finish) pendingVoiceLeaves.delete(userKey);
        // Вернулся в этот же канал другим сокетом — выхода не было.
        if (userSocketInRoom(`voice-channel-${channelId}`, userKey)) return;
        finalizeVoiceSession(socket, channelId);
        cleanupUserPresencesInChannel('channel-' + channelId, socket.userId, io);
        endWatchIfHost(channelId, socket.userId, io);
        io.to(`voice-channel-${channelId}`).emit('voice-user-left', { userId: socket.userId });
        removeRoomPosition(channelId, socket.userId);
        io.to(`voice-channel-${channelId}`).emit('room-position-removed', { channelId, userId: String(socket.userId) });
        await notifyVoiceChannelUpdate(channelId);
      };
      const prev = pendingVoiceLeaves.get(userKey);
      if (prev) { clearTimeout(prev.timer); prev.finish(); }
      pendingVoiceLeaves.set(userKey, { channelId: String(channelId), finish, timer: setTimeout(finish, VOICE_GRACE_MS) });
    }
    if (socket.dmCallId) {
      const dmId = socket.dmCallId;
      const key = `${socket.userId}:${dmId}`;
      const prev = pendingDmLeaves.get(key);
      if (prev) clearTimeout(prev.timer);
      const finish = () => {
        const cur = pendingDmLeaves.get(key);
        if (cur && cur.finish === finish) pendingDmLeaves.delete(key);
        if (userSocketInRoom(`dm-call-${dmId}`, socket.userId)) return;
        finalizeVoiceSession(socket, null, dmId);
        cleanupUserPresencesInChannel('call-' + dmId, socket.userId, io);
        // Не вернулся — для остальных это выход из звонка.
        io.to(`dm-call-${dmId}`).emit('dm-call-user-left', { userId: socket.userId });
        broadcastDmCallState(dmId);
      };
      pendingDmLeaves.set(key, { finish, timer: setTimeout(finish, VOICE_GRACE_MS) });
    }
    cleanupUserPresencesEverywhere(socket.userId, io);
    const connections = io.sockets.adapter.rooms.get(`user-${String(socket.userId)}`);

    // Ушло одно из устройств, а человек ещё в сети: если игру показывало именно
    // оно, активность надо пересчитать по оставшимся, иначе закрытый клиент
    // продолжал «играть» до выхода со всех устройств.
    if (connections && connections.size > 0 && socket.activity) {
      try {
        let remaining = null;
        for (const sid of connections) {
          const s = io.sockets.sockets.get(sid);
          if (s && s.activity) { remaining = s.activity; break; }
        }
        const user = await User.findById(socket.userId);
        if (user && JSON.stringify(user.activity || null) !== JSON.stringify(remaining)) {
          try {
            const { recordGameSession } = require('./utils/gamePlaytime');
            const prevActivity = user.activity && user.activity.toObject ? user.activity.toObject() : user.activity;
            recordGameSession(user, prevActivity, remaining, socket.handshake.auth?.timeZone);
          } catch (e) { console.error('Playtime flush error:', e); }
          user.activity = remaining;
          await user.save();
          io.emit('user-updated', { _id: user._id, activity: remaining });
        }
      } catch (err) { console.error('[Presence] Пересчёт активности при отключении устройства:', err); }
    }

    if (!connections || connections.size === 0) {
      try {
        const user = await User.findById(socket.userId);
        if (user) {
          // Флашим время текущей игровой сессии перед сбросом активности.
          try {
            const { recordGameSession } = require('./utils/gamePlaytime');
            const prevActivity = user.activity && user.activity.toObject ? user.activity.toObject() : user.activity;
            recordGameSession(user, prevActivity, null, socket.handshake.auth?.timeZone);
          } catch (e) { console.error('Playtime flush error:', e); }
          user.status = 'offline'; user.activity = null; await user.save();
          io.emit('user-updated', { _id: user._id, status: 'offline', activity: null });
        }
      } catch (err) { }
    }
  });
});

mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/zvon').then(async () => {
  console.log('Connected to MongoDB');
  /*
   * Статус «в сети» живёт в базе, а снимается он обработчиком disconnect.
   * При перезапуске процесса (деплой, падение, pm2 restart) этот обработчик не
   * отрабатывает ни для кого: все сокеты просто исчезают вместе с процессом.
   * В базе оставались «в сети» и с активностью люди, которых нет, и снять это
   * было нечем — при следующем подключении статус уже не offline, поэтому
   * событие о смене никому не уходило. Отсюда и «обновляется только при
   * перезагрузке»: свежая раскладка приходила лишь тому, кто перезапустил
   * клиент и забрал статусы запросом.
   *
   * На старте живых соединений заведомо нет, поэтому обнуляем всех разом.
   */
  try {
    const reset = await User.updateMany(
      { $or: [{ status: { $ne: 'offline' } }, { activity: { $ne: null } }] },
      { $set: { status: 'offline', activity: null } }
    );
    console.log(`[Presence] Сброшено зависших статусов при старте: ${reset.modifiedCount}`);
  } catch (e) { console.error('[Presence] Не удалось сбросить статусы при старте:', e); }
  try { await require('./bootstrap/userIndexes')(); }
  catch (e) { console.error('[Users] index migration failed:', e.message); }
  try { await require('./bootstrap/systemMiniApps')(); }
  catch (e) { console.error('[MiniApps] bootstrap failed:', e.message); }
  try { await require('./bootstrap/storeProducts')(); }
  catch (e) { console.error('[Store] product seed failed:', e.message); }
  try { await require('./utils/branding').initBrands(); }
  catch (e) { console.error('[Branding] brand init failed:', e.message); }
}).catch(err => { console.error('MongoDB connection error:', err); });
/**
 * Слушаем ТОЛЬКО петлю: снаружи приложение доступно исключительно через nginx.
 *
 * Без указания адреса Node слушает все интерфейсы, и порт 5000 был открыт в
 * интернет напрямую. Это обходило nginx целиком — а вместе с ним ограничения
 * частоты запросов, журналы доступа и TLS.
 *
 * Отдельно важно для trust proxy (см. выше): при прямом подключении клиент сам
 * подставляет X-Forwarded-For, и настройка «доверять одному прокси» начинает
 * доверять злоумышленнику. То есть закрытый порт — не просто «ещё один рубеж»,
 * а условие, без которого определение IP не работает вовсе.
 *
 * BIND_HOST оставлен на случай другой схемы развёртывания (например, nginx на
 * отдельной машине). Менять его стоит, только когда порт закрыт фаерволом.
 */
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';
// Страна по IP для «Устройств»: локальная база DB-IP, обновляется раз в месяц.
require('./utils/geoDb').start();

server.listen(process.env.PORT || 5000, BIND_HOST, () => {
  console.log(`Server running on ${BIND_HOST}:${process.env.PORT || 5000}`);
  // Проверяем почту при старте: через неё идут коды входа и 2FA, и неверные
  // настройки означают, что пользователи не смогут войти вообще. Результат
  // только пишется в лог — падать из-за почты сервер не должен.
  require('./utils/mailNotifications').startMailNotifications(io);
  require('./utils/mail').verifyConnection().catch(() => { });
});
