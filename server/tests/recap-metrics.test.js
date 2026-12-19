const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStatsCalendar } = require('../utils/statsCalendar');
const { splitYears } = require('../utils/gamePlaytime');
const { voiceWindows, rankCompanions, chatSummary } = require('../utils/recapMetrics');

const voice = (user, channel, a, b, server = 'one') => ({
  user, channel, joinedAt: new Date(a * 1000), leftAt: new Date(b * 1000), durationSeconds: b-a, server
});

test('shared channel time merges reconnects and sums across servers within the year', async () => {
  const windows = voiceWindows([
    voice('me', 'a', 0, 60), voice('me', 'a', 40, 90), voice('me', 'b', 110, 200, 'two'),
    voice('me', 'a', 210, 230), voice('me', null, 0, 300, null)
  ], 10000, 220000);
  const result = await rankCompanions(windows, [
    voice('alex', 'a', 0, 70), voice('alex', 'a', 40, 240), voice('alex', 'b', 150, 210, 'two'),
    voice('bob', 'b', 110, 200, 'two'), voice('other', 'c', 0, 500),
    voice('later', 'a', 90, 210), { ...voice('dm', 'a', 0, 300), dmId: 'private' }
  ]);
  assert.deepEqual(result, [{ id: 'alex', seconds: 140 }, { id: 'bob', seconds: 90 }]);
});

test('message streak uses calendar days, including leap day, and handles empty years', () => {
  const calendar = createStatsCalendar('Europe/Moscow');
  const stats = chatSummary([
    { _id: '2028-02-28', messages: 2, replies: 1 }, { _id: '2028-02-29', messages: 8, attachments: 3 },
    { _id: '2028-03-01', messages: 1, polls: 1 }, { _id: '2028-03-03', messages: 7, reactionsReceived: 4 }
  ], calendar);
  assert.equal(stats.longestStreak, 3);
  assert.equal(stats.activeDays, 4);
  assert.equal(stats.messages, 18);
  assert.equal(stats.busiestDay.date, '2028-02-29');
  assert.equal(stats.reactionsReceived, 4);
  assert.equal(chatSummary([], calendar).longestStreak, 0);
});

test('local new year splits game totals without duplicating time', () => {
  const start = Date.parse('2027-12-31T20:59:30Z');
  assert.deepEqual(splitYears(start, start + 90000, 'Europe/Moscow'), [[2027, 30], [2028, 60]]);
  assert.deepEqual(splitYears(start, start + 90000, 'invalid'), [[2027, 90]]);
});
