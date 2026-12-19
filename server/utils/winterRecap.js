const Message = require('../models/Message');
const VoiceSession = require('../models/VoiceSession');
const Server = require('../models/Server');
const MiniApp = require('../models/MiniApp');
const { getTopGames } = require('./gamePlaytime');
const DirectMessage = require('../models/DirectMessage');
const { createStatsCalendar } = require('./statsCalendar');
const User = require('../models/User');
const AnnualGame = require('../models/AnnualGame');
const { voiceWindows, rankCompanions, chatSummary } = require('./recapMetrics');

async function voiceCompanion(userId, sessions, start, end) {
  const windows = voiceWindows(sessions, start, end);
  if (!windows.size) return;
  const cursor = VoiceSession.find({
    channel: { $in: [...windows.keys()] }, user: { $ne: userId },
    joinedAt: { $lt: end }, leftAt: { $gt: start }, dmId: null
  }).select('user channel server joinedAt leftAt durationSeconds').lean().cursor();
  const ranked = await rankCompanions(windows, cursor);
  if (!ranked.length) return;
  const self = await User.findById(userId).select('blockedUsers').lean();
  const blocked = new Set((self?.blockedUsers || []).map(String));
  for (let i = 0; i < ranked.length; i += 25) {
    const batch = ranked.slice(i, i + 25).filter(p => !blocked.has(p.id));
    const people = await User.find({ _id: { $in: batch.map(p => p.id) },
      isBot: { $ne: true }, blockedUsers: { $ne: userId } }).select('username displayName avatar').lean();
    for (const p of batch) {
      const person = people.find(u => String(u._id) === p.id);
      if (person) return { name: person.displayName || person.username, icon: person.avatar, seconds: p.seconds };
    }
  }
}

async function winterRecap(userId, timeZone, gameStats = [], year = 2026) {
  let calendar;
  try {
    calendar = createStatsCalendar(timeZone);
  } catch {
    calendar = createStatsCalendar('UTC');
  }
  const start = calendar.startOfDay(`${year}-01-01`);
  const end = new Date(Math.min(Date.now(), +calendar.startOfDay(`${year + 1}-01-01`)));
  const author = new Message.base.Types.ObjectId(String(userId));
  const [days, sessions, apps, annualGames] = await Promise.all([
    Message.aggregate([
      { $match: { author, type: { $in: ['default', null] }, createdAt: { $gte: start, $lt: end } } },
      { $group: {
        _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: calendar.timeZone } },
        messages: { $sum: 1 },
        directMessages: { $sum: { $cond: ['$directMessage', 1, 0] } },
        replies: { $sum: { $cond: ['$replyTo', 1, 0] } },
        polls: { $sum: { $cond: ['$poll', 1, 0] } },
        attachments: { $sum: { $size: { $ifNull: ['$attachments', []] } } },
        reactionsReceived: { $sum: { $reduce: {
          input: { $ifNull: ['$reactions', []] }, initialValue: 0,
          in: { $add: ['$$value', { $size: { $setDifference: [{ $ifNull: ['$$this.users', []] }, [author]] } }] }
        } } }
      } },
      { $sort: { _id: 1 } }
    ]),
    VoiceSession.find({ user: userId, joinedAt: { $lt: end }, leftAt: { $gt: start } })
      .select('joinedAt leftAt server channel dmId durationSeconds').lean(),
    MiniApp.find({ owner: userId, isPublished: true, createdAt: { $lt: end } })
      .select('name avatar').sort({ createdAt: -1 }).lean(),
    AnnualGame.find({ user: userId, year }).select('name totalSeconds -_id').sort({ totalSeconds: -1 }).lean()
  ]);
  const servers = new Map();
  const calls = new Map();
  let seconds = 0;
  let longest = 0;
  for (const session of sessions) {
    const overlap = Math.min(end, session.leftAt) - Math.max(start, session.joinedAt);
    const duration = Math.min(session.durationSeconds, Math.floor(overlap / 1000));
    if (!(duration > 0)) continue;
    seconds += duration;
    longest = Math.max(longest, duration);
    if (session.server) {
      const id = String(session.server);
      servers.set(id, (servers.get(id) || 0) + duration);
    }
    if (session.dmId) {
      const id = String(session.dmId);
      calls.set(id, (calls.get(id) || 0) + duration);
    }
  }
  const [communities, chats, companion] = await Promise.all([
    Server.find({ _id: { $in: [...servers.keys()] }, 'members.user': userId }).select('name icon').lean(),
    DirectMessage.find({ _id: { $in: [...calls.keys()] }, participants: userId, isGroup: { $ne: true }, isModeration: { $ne: true } })
      .select('participants').populate('participants', 'username displayName avatar').lean(),
    voiceCompanion(userId, sessions, start, end)
  ]);
  const best = communities.sort((a,b) => servers.get(String(b._id)) - servers.get(String(a._id)))[0];
  const roster = best && await Server.findOne({ _id: best._id, 'members.user': userId })
    .select({ members: { $slice: 7 }, name: 1 })
    .populate('members.user', 'avatar username displayName').lean();
  const members = (roster?.members || []).filter(m => m.user && String(m.user._id) !== String(userId))
    .slice(0, 6).map(m => ({ name: m.user.displayName || m.user.username, avatar: m.avatar || m.user.avatar }));
  const chat = chats.filter(item => item.participants.length === 2)
    .sort((a,b) => calls.get(String(b._id)) - calls.get(String(a._id)))[0];
  const friend = chat?.participants.find(person => String(person._id) !== String(userId));
  const played = gameStats.filter(g => g.lastPlayedAt >= start && g.lastPlayedAt < end && g.totalSeconds > 0);
  const [legacyGame] = getTopGames({ gameStats: played }, 1);
  const game = year === 2026 ? legacyGame : annualGames[0] && {
    ...annualGames[0], image: gameStats.find(g => g.name === annualGames[0].name)?.image
  };
  const chatStats = chatSummary(days, calendar);
  return {
    year, apps, game, companion, chatStats,
    gamesPlayed: annualGames.length, gamingSeconds: annualGames.reduce((n, g) => n + g.totalSeconds, 0),
    messages: chatStats.messages, seconds, longest, voiceServers: servers.size,
    server: best && { name: best.name, icon: best.icon, members, seconds: servers.get(String(best._id)) },
    contact: friend && { icon: friend.avatar, name: friend.displayName || friend.username, seconds: calls.get(String(chat._id)) }
  };
}

module.exports = winterRecap;
