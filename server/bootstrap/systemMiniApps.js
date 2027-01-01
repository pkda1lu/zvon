const MiniApp = require('../models/MiniApp');
const User = require('../models/User');

const SYSTEM_APPS = [
  {
    name: 'Radio Medved',
    path: '/miniapps/radio-medved/',
    description: 'Прямой эфир radiomedved.ru. Слушайте Medved и Zoomer Radio самостоятельно или вместе в голосовом канале.',
    activityType: 'listening',
    avatar: 'https://radiomedved.ru/img/medved.png',
  },
  {
    name: 'Яндекс Музыка',
    path: '/miniapps/yandex-music/',
    description: 'Слушайте Яндекс Музыку вместе в голосовом канале. Эта мини-аппка — пример использования Zvon Mini-App SDK: любой может написать свою такую же.',
  },
  {
    name: 'Совместный просмотр',
    path: '/miniapps/youtube-watch/',
    description: 'Смотрите YouTube вместе в голосовом канале: видео синхронно открывается у всех участников и управляется ведущим. Пример коллаборативной мини-аппки на Zvon SDK.',
  },
  {
    name: 'TikTok',
    path: '/miniapps/tiktok/',
    description: 'Лента TikTok прямо в Zvon. Трафик окна идёт через узел Vlyne в Европе, поэтому сервис отдаёт ленту как зарубежному зрителю. Работает только в настольном клиенте.',
  },
  {
    name: 'VPN Магазин',
    path: '/miniapps/vpn-store/',
    description: 'Магазин Vlyne в Zvon: VPN-подписка общая с Telegram-аккаунтом (ключ, трафик, рефералы, состояние серверов), пакеты трафика с оплатой картой/криптой, витрина мерча с доставкой и админка. Построен на Zvon Mini-App SDK.',
  },
];

module.exports = async function registerSystemMiniApps() {
  const publicUrl = (process.env.PUBLIC_URL || process.env.CLIENT_URL || 'https://zvonserver.ru').replace(/\/$/, '');
  let owner = await User.findOne({ role: 'admin' });
  if (!owner) owner = await User.findOne();
  if (!owner) { console.warn('[MiniApps] No user found yet — system apps will register on next boot.'); return; }

  for (const def of SYSTEM_APPS) {
    const targetUrl = publicUrl + def.path;
    let existing = await MiniApp.findOne({ isSystem: true, name: def.name });
    if (!existing) {
      await MiniApp.create({
        name: def.name,
        url: targetUrl,
        owner: owner._id,
        isPublished: true,
        isSystem: true,
        description: def.description,
        activityType: def.activityType,
        avatar: def.avatar,
      });
      console.log('[MiniApps] Registered system mini-app:', def.name);
    } else {
      let changed = false;
      if (existing.url !== targetUrl) { existing.url = targetUrl; changed = true; }
      if (!existing.isPublished) { existing.isPublished = true; changed = true; }
      if (existing.description !== def.description) { existing.description = def.description; changed = true; }
      if (def.activityType && existing.activityType !== def.activityType) { existing.activityType = def.activityType; changed = true; }
      if (def.avatar && !existing.avatar) { existing.avatar = def.avatar; changed = true; }
      if (changed) { await existing.save(); console.log('[MiniApps] Updated system mini-app:', def.name); }
    }
  }
};
