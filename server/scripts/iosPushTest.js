// Standalone test. No network, Apple credentials or MongoDB required.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const http2 = require('node:http2');
const deliveries = [], removed = [];
const user = { settings: { notifications: {} } };
const sessions = [{ _id: 'one', appleAlert: 'alert1', appleVoip: 'call1' },
  { _id: 'two', appleAlert: 'alert2', appleVoip: 'call2' }];
function stub(path, value) {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports: value };
}
function query(data) { return { select: () => data }; }
stub('../models/User', { findById: () => query(user) });
stub('../models/Channel', { findById: () => query({ server: 's' }) });
stub('../models/Session', {
  find: () => query({ lean: () => sessions }),
  findOne: () => query({ lean: () => sessions[0] }),
  updateOne: (filter) => removed.push(filter)
});
stub('../models/DirectMessage', { exists: ({ _id }) => _id === 'valid' });
stub('../models/PushSubscription', {});
stub('jsonwebtoken', { sign: () => 'mock' });
delete process.env.VAPID_PUBLIC_KEY;
Object.assign(process.env, { APNS_KEY_PATH: __filename, APNS_KEY_ID: 'test', APNS_TEAM_ID: 'test' });
let status = 200;
http2.connect = () => ({
  on() {}, setTimeout() {}, unref() {},
  request(headers) {
    const req = new EventEmitter();
    req.setTimeout = () => {};
    req.end = raw => {
      deliveries.push({ headers, body: JSON.parse(raw) });
      req.emit('response', { ':status': status });
      req.emit('end');
    };
    return req;
  }
});
const { pushIfOffline } = require('../utils/webPush');
const { testApple } = require('../utils/applePush');
const io = { sockets: { adapter: { rooms: new Map([['user-u', new Set(['desktop', 'ios'])]]) },
  sockets: new Map([['ios', { iosActive: true, iosSession: 'one' }]]) } };

async function run() {
  const send = (category, data) => pushIfOffline(io, 'u', { title: 'Title', body: 'private', data }, category);
  const dm = { dmId: 'valid' };
  user.mutedDMs = ['valid'];
  await send('directMessages', dm);
  user.mutedDMs = [];
  user.mutedServers = ['s'];
  await send('channelMentions', { channelId: 'c' });
  user.mutedServers = [];
  user.mutedChannels = ['c'];
  await send('channelMentions', { channelId: 'c' });
  user.settings.notifications.friendRequests = false;
  await send('friendRequests', {});
  await send('voiceCalls', { dmId: 'notMember', caller: 'friend' });
  assert.equal(deliveries.length, 0);
  user.settings.notifications.showPreview = false;
  await send('directMessages', dm);
  assert.equal(deliveries.length, 1);
  const { headers, body } = deliveries.pop();
  assert.equal(headers[':path'], '/3/device/alert2');
  assert.equal(body.chatId, 'valid');
  assert.equal(body.account, 'u');
  assert.equal(body.aps.alert.body, 'Новое сообщение');
  await send('voiceCalls', { ...dm, caller: 'friend', isGroup: true });
  const call = deliveries.pop();
  assert.equal(call.headers['apns-push-type'], 'voip');
  assert.equal(call.headers['apns-expiration'], '0');
  assert.equal(call.body.caller, 'friend');
  assert.equal(call.body.group, true);
  assert.equal(call.body.name, 'Входящий звонок');
  status = 410;
  await send('directMessages', dm);
  assert.deepEqual(removed, [{ _id: 'two', appleAlert: 'alert2' }]);
  status = 200;
  assert.equal(await testApple('u', 'one'), true);
  assert.equal(deliveries.pop().headers[':path'], '/3/device/alert1');
  console.log('iOS push policy and routing tests passed');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
