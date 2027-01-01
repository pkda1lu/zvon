const http2 = require('node:http2');
const fs = require('node:fs');
const jwt = require('jsonwebtoken');

const { APNS_KEY_PATH, APNS_TEAM_ID, APNS_KEY_ID, APNS_BUNDLE_ID = 'ru.zvonserver.zvon' } = process.env;
const enabled = Boolean(APNS_KEY_PATH && APNS_TEAM_ID && APNS_KEY_ID && fs.existsSync(APNS_KEY_PATH));
const production = process.env.APNS_PRODUCTION === 'true';
const endpoint = production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
let cached, connection;

function authorization() {
  const now = Math.floor(Date.now() / 1000);
  if (!cached || now - cached.time > 2700) {
    const key = fs.readFileSync(APNS_KEY_PATH);
    cached = { time: now, value: jwt.sign({ iss: APNS_TEAM_ID, iat: now }, key,
      { algorithm: 'ES256', keyid: APNS_KEY_ID }) };
  }
  return 'bearer ' + cached.value;
}

function envelope(userId, payload, category, voip) {
  const data = payload.data || {};
  const chatId = data.dmId || data.channelId || (category === 'friendRequests' ? 'friends' : 'inbox');
  const account = String(userId);
  if (voip) {
    return { aps: { 'content-available': 1 }, account, chatId, caller: data.caller,
      group: !!data.isGroup, name: String(payload.body || 'Звон').slice(0, 100) };
  }
  return { aps: { alert: { title: String(payload.title || 'Звон').slice(0, 128),
      body: String(payload.body || 'Новое уведомление').slice(0, 400) },
    sound: 'default', 'thread-id': String(chatId) }, account, chatId, category, messageId: data.messageId };
}

function deliver(token, body, voip) {
  return new Promise((resolve, reject) => {
    const auth = authorization();
    if (!connection || connection.closed || connection.destroyed) {
      const client = http2.connect(endpoint);
      connection = client;
      client.on('error', () => client.destroy());
      client.setTimeout(60000, () => client.close());
      client.unref();
    }
    const request = connection.request({
      ':method': 'POST', ':path': '/3/device/' + token, authorization: auth,
      'apns-topic': APNS_BUNDLE_ID + (voip ? '.voip' : ''),
      'apns-push-type': voip ? 'voip' : 'alert',
      'apns-priority': '10',
      'apns-expiration': voip ? '0' : String(Math.floor(Date.now() / 1000) + 3600)
    });
    let status, response = '';
    request.setTimeout(10000, () => request.destroy(new Error('APNs timeout')));
    request.on('response', headers => { status = headers[':status']; });
    request.on('data', chunk => { response += chunk; });
    request.on('error', reject);
    request.on('end', () => {
      if (status === 200) return resolve(true);
      if (status === 410 || (status === 400 && response.includes('BadDeviceToken'))) return resolve(false);
      reject(new Error('APNs status ' + status));
    });
    request.end(JSON.stringify(body));
  });
}

async function sendApple(io, userId, payload, category) {
  if (!enabled) return;
  const Session = require('../models/Session');
  const sessions = await Session.find({ user: userId, expiresAt: { $gt: new Date() },
    $or: [{ appleAlert: { $exists: true } }, { appleVoip: { $exists: true } }]
  }).select('+appleAlert +appleVoip').lean();
  if (!sessions.length) return;
  const active = new Set();
  for (const id of io?.sockets?.adapter.rooms.get('user-' + userId) || []) {
    const socket = io.sockets.sockets.get(id);
    if (socket?.iosActive && socket.iosSession) active.add(socket.iosSession);
  }
  const call = category === 'voiceCalls';
  if (call) {
    const { dmId, caller } = payload.data || {};
    if (!dmId || !caller || !await require('../models/DirectMessage').exists({
      _id: dmId, participants: { $all: [caller, userId] }
    })) return;
  }
  await Promise.all(sessions.map(async session => {
    if (active.has(String(session._id))) return;
    const voip = call && !!session.appleVoip;
    const field = voip ? 'appleVoip' : 'appleAlert';
    const token = session[field];
    if (!token) return;
    const valid = await deliver(token, envelope(userId, payload, category, voip), voip);
    if (!valid) await Session.updateOne({ _id: session._id, [field]: token }, { $unset: { [field]: 1 } });
  }));
}

async function testApple(userId, sessionId) {
  const Session = require('../models/Session');
  const session = await Session.findOne({ _id: sessionId, user: userId, expiresAt: { $gt: new Date() } })
    .select('+appleAlert').lean();
  if (!session?.appleAlert) return false;
  return deliver(session.appleAlert, envelope(userId,
    { title: 'Звон', body: 'Тестовое уведомление получено на iPhone.' }, 'test', false), false);
}

module.exports = { enabled, sendApple, envelope, testApple };
