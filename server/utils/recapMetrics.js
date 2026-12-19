// Merge overlapping connections before intersecting them, including reconnects
// from multiple devices. All intervals are half-open and clipped to the year.
function merge(ranges) {
  const result = [];
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    if (!(end > start)) continue;
    const last = result.at(-1);
    if (last && last[1] >= start) last[1] = Math.max(last[1], end);
    else result.push([start, end]);
  }
  return result;
}

function voiceWindows(sessions, start, end) {
  const channels = new Map();
  for (const s of sessions) {
    if (!s.channel || !s.server || s.dmId || !(s.durationSeconds > 0)) continue;
    const key = String(s.channel);
    if (!channels.has(key)) channels.set(key, []);
    channels.get(key).push([Math.max(+start, +s.joinedAt), Math.min(+end, +s.leftAt)]);
  }
  for (const [key, ranges] of channels) channels.set(key, merge(ranges));
  return channels;
}

async function rankCompanions(windows, others) {
  const shared = new Map();
  for await (const s of others) {
    const ranges = windows.get(String(s.channel));
    if (!ranges || !s.server || s.dmId || !(s.durationSeconds > 0)) continue;
    let lo = 0, hi = ranges.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ranges[mid][1] <= +s.joinedAt) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < ranges.length && ranges[i][0] < +s.leftAt; i++) {
      const from = Math.max(ranges[i][0], +s.joinedAt);
      const to = Math.min(ranges[i][1], +s.leftAt);
      if (to <= from) continue;
      const id = String(s.user);
      if (!shared.has(id)) shared.set(id, []);
      shared.get(id).push([from, to]);
    }
  }
  return [...shared].map(([id, ranges]) => ({
    id, seconds: Math.floor(merge(ranges).reduce((sum, [a,b]) => sum + b - a, 0) / 1000)
  })).filter(p => p.seconds > 0).sort((a,b) => b.seconds - a.seconds || a.id.localeCompare(b.id));
}

function chatSummary(days, calendar) {
  const result = { activeDays: days.length, longestStreak: 0, busiestDay: null,
    messages: 0, replies: 0, attachments: 0, polls: 0, reactionsReceived: 0, directMessages: 0 };
  let prev, streak = 0;
  for (const day of days) {
    streak = prev && calendar.addDays(prev, 1) === day._id ? streak + 1 : 1;
    prev = day._id;
    result.longestStreak = Math.max(result.longestStreak, streak);
    if (!result.busiestDay || day.messages > result.busiestDay.messages) {
      result.busiestDay = { date: day._id, messages: day.messages };
    }
    for (const key of ['messages','replies','attachments','polls','reactionsReceived','directMessages']) {
      result[key] += day[key] || 0;
    }
  }
  return result;
}

module.exports = { voiceWindows, rankCompanions, chatSummary };
