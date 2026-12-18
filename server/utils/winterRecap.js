const Message = require('../models/Message');
const VoiceSession = require('../models/VoiceSession');
const Server = require('../models/Server');
const MiniApp = require('../models/MiniApp');
const { getTopGames } = require('./gamePlaytime');
const DirectMessage = require('../models/DirectMessage');
const { createStatsCalendar } = require('./statsCalendar');

async function winterRecap(userId, timeZone, gameStats = []) {
  let calendar;
  try {
    calendar = createStatsCalendar(timeZone);
  } catch {
    calendar = createStatsCalendar('UTC');
  }
  const start = calendar.startOfDay('2026-01-01');
  const end = new Date(Math.min(Date.now(), +calendar.startOfDay('2027-01-01')));
  const [messages, sessions, apps] = await Promise.all([
    Message.countDocuments({ author: userId, type: { $in: ['default', null] }, createdAt: { $gte: start, $lt: end } }),
    VoiceSession.find({ user: userId, joinedAt: { $lt: end }, leftAt: { $gt: start } })
      .select('joinedAt leftAt server dmId durationSeconds').lean(),
    MiniApp.find({ owner: userId, isPublished: true, createdAt: { $lt: end } })
      .select('name avatar').sort({ createdAt: -1 }).lean()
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
  const [communities, chats] = await Promise.all([
    Server.find({ _id: { $in: [...servers.keys()] }, 'members.user': userId }).select('name icon').lean(),
    DirectMessage.find({ _id: { $in: [...calls.keys()] }, participants: userId, isGroup: { $ne: true }, isModeration: { $ne: true } })
      .select('participants').populate('participants', 'username displayName avatar').lean()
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
  const [game] = getTopGames({ gameStats: played }, 1);
  return {
    apps, game,
    messages, seconds, longest,
    server: best && { name: best.name, icon: best.icon, members, seconds: servers.get(String(best._id)) },
    contact: friend && { icon: friend.avatar, name: friend.displayName || friend.username, seconds: calls.get(String(chat._id)) }
  };
}

module.exports = winterRecap;
