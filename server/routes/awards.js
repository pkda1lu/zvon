const router = require('express').Router();
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const User = require('../models/User');
const Award = require('../models/Award');
const Grant = require('../models/AwardGrant');
const Visit = require('../models/AwardVisit');
const { syncAwards, insertGrants } = require('../utils/awards');
const { logGlobalAction } = require('../utils/globalAuditLogger');
const { getBlockState, asList, areFriends } = require('../utils/privacy');
const Server = require('../models/Server');
const { validAppearance, createCollectible, editionNumber } = require('../utils/awardCollectibles');

router.use(auth);
const run = fn => async (req, res, next) => { try { await fn(req, res); } catch (e) { next(e); } };
const moderator = (req, res, next) => ['admin', 'moderator'].includes(req.user.role) ? next() : res.status(403).json({ message: 'Требуются права модератора' });
const validId = id => mongoose.isValidObjectId(id);
const audit = (req, details) => logGlobalAction({ executorId: req.user._id, action: 'AWARD_MANAGE', details, req });

const rewindId = '202600000000000000000026';
router.post('/rewind/open-shortcut', run(async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $set: { 'rewind2026.shortcutOpened': true } });
  res.sendStatus(204);
}));

router.post('/rewind/prepare', run(async (req, res) => {
  const id = req.user._id;
  const updated = await User.findOneAndUpdate(
    { _id: id, 'rewind2026.variant': null },
    { $set: { 'rewind2026.variant': require('crypto').randomInt(2) } },
    { new: true }
  ).select('rewind2026');
  const account = updated || await User.findById(id).select('rewind2026');
  const stats = await require('../utils/winterRecap')(id, req.body?.timeZone, req.user.gameStats);
  res.json({ variant: account.rewind2026.variant, stats });
}));

router.post('/rewind/start', run(async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $set: { 'rewind2026.startedAt': new Date() } });
  res.sendStatus(204);
}));

router.post('/rewind/finish', run(async (req, res) => {
  const key = String(req.user._id);
  const started = req.user.rewind2026?.startedAt;
  if (req.user.isBot || req.user.isDeleted) return res.sendStatus(403);
  const filter = { user: req.user._id, award: rewindId };
  const previous = await Grant.findOne(filter).lean();
  if (previous) return res.json({ granted: !previous.revoked });
  const duration = req.user.rewind2026?.variant === 1 ? 97686 : 115009;
  if (!started || Date.now() - started.getTime() < duration - 3000) return res.sendStatus(409);
  const award = await Award.findByIdAndUpdate(rewindId, { $setOnInsert: {
    name: 'Полярная звезда · 2026', description: 'За просмотр итогов 2026 года в Звоне',
    model: 'snowflake', color: '#91eaff', rule: 'manual',
    appearance: { palette: 'ice', background: 'glacier', pattern: 'stars', finish: 'polished' }
  } }, { upsert: true, new: true });
  if (!award.enabled) return res.json({ granted: false });
  const result = await insertGrants([{ updateOne: { filter, upsert: true, update: {
    $setOnInsert: { source: 'rule', revoked: false, collectible: createCollectible(award), noticeAt: new Date() }
  } } }]);
  if (result.upsertedCount) req.app.get('io')?.to('user-' + key).emit('award-granted');
  res.json({ granted: true });
}));

router.get('/notifications', run(async (req, res) => {
  await syncAwards(req.user);
  const grants = await Grant.find({ user: req.user._id, revoked: false, noticeAt: { $ne: null }, noticeDismissedAt: null })
    .populate('award').sort({ noticeAt: -1 }).limit(50).lean();
  res.json(grants.filter(g => g.award).map(g => ({
    id: `award-${g._id}-${new Date(g.noticeAt).getTime()}`, grantId: g._id, noticeAt: g.noticeAt,
    read: !!g.noticeReadAt, award: { _id: g.award._id, name: g.award.name, description: g.award.description, model: g.award.model, color: g.award.color },
    collectible: g.collectible || createCollectible(g.award, String(g._id)), edition: editionNumber(g._id)
  })));
}));
router.patch('/notifications/:id', run(async (req, res) => {
  const { action, noticeAt } = req.body;
  const date = typeof noticeAt === 'string' ? new Date(noticeAt) : new Date(NaN);
  if (!validId(req.params.id) || !['read', 'dismiss'].includes(action) || !Number.isFinite(+date)) return res.sendStatus(400);
  await Grant.updateOne({ _id: req.params.id, user: req.user._id, noticeAt: date }, { $set: action === 'read' ? { noticeReadAt: new Date() } : { noticeDismissedAt: new Date() } });
  res.sendStatus(204);
}));

router.get('/user/:id', run(async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ message: 'Неверный ID' });
  const user = await User.findById(req.params.id);
  if (!user || user.isDeleted) return res.status(404).json({ message: 'Пользователь не найден' });
  if (String(user._id) !== String(req.user._id)) {
    const { blockedMe } = await getBlockState(req.user._id, user._id);
    if (blockedMe) return res.json([]);
    const rule = asList(user.settings?.whoCanSeeFullProfile, 'everyone');
    let visible = rule.includes('everyone');
    if (!visible && rule.includes('friends')) visible = await areFriends(req.user._id, user._id);
    if (!visible && rule.includes('small_servers')) {
      const servers = await Server.find({ 'members.user': { $all: [req.user._id, user._id] } }).select('members').lean();
      visible = servers.some(s => s.members.length <= (user.settings?.smallServerLimit || 50));
    }
    if (!visible || rule.includes('nobody')) return res.json([]);
  }
  await syncAwards(user);
  const grants = await Grant.find({ user: user._id, revoked: false }).populate('award').sort({ createdAt: -1 }).lean();
  const visible = grants.filter(g => g.award);
  const upgrades = [];
  for (const grant of visible) {
    if (!grant.collectible) {
      grant.collectible = createCollectible(grant.award, String(grant._id));
      upgrades.push({ updateOne: { filter: { _id: grant._id, collectible: null }, update: { $set: { collectible: grant.collectible } } } });
    }
    grant.edition = editionNumber(grant._id);
  }
  if (upgrades.length) await Grant.bulkWrite(upgrades, { ordered: false });
  res.json(visible);
}));
router.use(moderator);
router.get('/recipients', run(async (req, res) => {
  if (req.query.q !== undefined && (typeof req.query.q !== 'string' || req.query.q.length > 80)) return res.status(400).json({ message: 'Слишком длинный поисковый запрос' });
  const query = (req.query.q || '').trim().replace(/^@/, '');
  const filter = { isBot: { $ne: true }, isDeleted: { $ne: true } };
  if (query) {
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ username: new RegExp(escaped, 'i') }, { displayName: new RegExp(escaped, 'i') }];
    if (validId(query)) filter.$or.push({ _id: query });
  }
  const users = await User.find(filter).select('_id username displayName avatar').sort({ username: 1 }).limit(20).lean();
  res.json(users);
}));
router.get('/', run(async (req, res) => res.json(await Award.find().sort({ createdAt: -1 }).lean())));
router.post('/', run(async (req, res) => {
  const { name, description = '', model, color, rule, date, appearance } = req.body;
  const cutoff = rule === 'manual' ? null : new Date(`${date}T00:00:00+03:00`);
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || typeof description !== 'string' || description.length > 500 ||
      !['trophy', 'medal', 'crystal', 'rose', 'star', 'bell', 'bug'].includes(model) || !/^#[0-9a-f]{6}$/i.test(color || '') ||
      !['manual', 'registered_before', 'visited_before'].includes(rule) || !validAppearance(appearance) ||
      (rule !== 'manual' && (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(+cutoff) || new Date(+cutoff + 3 * 3600000).toISOString().slice(0, 10) !== date))) {
    return res.status(400).json({ message: 'Проверьте название, модель и дату условия' });
  }
  const award = await Award.create({ name: name.trim(), description, model, color, rule, cutoff, appearance, creator: req.user._id });
  await audit(req, { operation: 'create', awardId: award._id, name: award.name, rule, cutoff, appearance: award.appearance });
  res.status(201).json(award);
}));
// Apply to existing accounts in bounded batches. Unique grants make retries safe.
router.post('/:id/apply', run(async (req, res) => {
  if (!validId(req.params.id)) return res.sendStatus(400);
  const award = await Award.findById(req.params.id);
  if (!award || !award.enabled || award.rule === 'manual') return res.status(400).json({ message: 'Нет активного условия' });
  let count = 0;
  const cursor = (award.rule === 'registered_before'
    ? User.find({ createdAt: { $lt: award.cutoff }, isBot: { $ne: true }, isDeleted: { $ne: true } }).select('_id')
    : Visit.find({ firstVisitedAt: { $lt: award.cutoff } }).select('user')).lean().cursor();
  let ops = [];
  const flush = async () => { if (ops.length) { const result = await insertGrants(ops); count += result?.upsertedCount || 0; ops = []; } };
  for await (const item of cursor) {
    if (award.rule === 'visited_before' && !await User.exists({ _id: item.user, isBot: { $ne: true }, isDeleted: { $ne: true } })) continue;
    ops.push({ updateOne: { filter: { user: item.user || item._id, award: award._id }, update: { $setOnInsert: { source: 'rule', revoked: false, collectible: createCollectible(award), noticeAt: new Date() } }, upsert: true } });
    if (ops.length >= 200) await flush();
  }
  await flush();
  await audit(req, { operation: 'apply', awardId: award._id, count });
  res.json({ count });
}));
router.patch('/:id', run(async (req, res) => {
  if (!validId(req.params.id) || typeof req.body.enabled !== 'boolean') return res.sendStatus(400);
  const award = await Award.findByIdAndUpdate(req.params.id, { $set: { enabled: req.body.enabled } }, { new: true });
  if (!award) return res.sendStatus(404);
  await audit(req, { operation: 'toggle', awardId: award._id, enabled: award.enabled });
  res.json(award);
}));
router.post('/:id/grant', run(async (req, res) => {
  const { userId, username, revoke } = req.body;
  if (!validId(req.params.id) || (userId !== undefined ? typeof userId !== 'string' || !validId(userId) : typeof username !== 'string' || !username.trim() || username.length > 80) || (revoke !== undefined && typeof revoke !== 'boolean')) return res.status(400).json({ message: 'Выберите получателя из списка пользователей' });
  const award = await Award.findById(req.params.id);
  if (!award) return res.status(404).json({ message: 'Награда не найдена. Обновите список наград.' });
  const escaped = typeof username === 'string' ? username.trim().replace(/^@/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
  const user = await User.findOne({ ...(userId ? { _id: userId } : { username: new RegExp(`^${escaped}$`, 'i') }), isBot: { $ne: true }, isDeleted: { $ne: true } });
  if (!user) return res.status(404).json({ message: 'Пользователь не найден. Выберите получателя заново.' });
  const now = new Date();
  const previous = await Grant.findOneAndUpdate({ user: user._id, award: award._id }, { $set: { source: 'manual', grantedBy: req.user._id, revoked: revoke === true }, $setOnInsert: { collectible: createCollectible(award), noticeAt: revoke ? null : now } }, { upsert: true, new: false });
  if (!revoke && previous?.revoked) {
    const restoredAt = new Date(Math.max(+now, +(previous.noticeAt || 0) + 1));
    await Grant.updateOne({ _id: previous._id }, { $set: { noticeAt: restoredAt, noticeReadAt: null, noticeDismissedAt: null } });
  }
  if (revoke) {
    const cleared = await User.updateOne({ _id: user._id, 'displayedTag.type': 'award', 'displayedTag.award.id': award._id }, { $set: { displayedTag: { type: 'badge', server: null } } });
    if (cleared.modifiedCount) req.app.get('io')?.emit('user-updated', { _id: user._id, displayedTag: { type: 'badge', server: null } });
  }
  if (revoke || !previous || previous.revoked) req.app.get('io')?.to(`user-${user._id}`).emit('award-granted');
  await audit(req, { operation: req.body.revoke ? 'revoke' : 'grant', awardId: award._id, userId: user._id });
  res.json({ message: req.body.revoke ? 'Награда отозвана' : 'Награда выдана' });
}));
module.exports = router;
