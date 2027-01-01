(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const sdk = window.zvon;
  const site = 'https://radiomedved.ru';
  const logo = site + '/img/medved.png';
  const stations = {
    medved: { name: 'Radio Medved', genre: 'EDM', stream: 'rm320_main', color: '#ffba72' },
    zoomer: { name: 'Zoomer Radio', genre: 'Hip-Hop / Rap', stream: 'mzr320_main', color: '#b7acf9' },
  };
  let station = 'medved', channel = null, presence = null, joining = false;
  let audio, context, source, gain, output;
  let attempts = 0, retry, watchdog, poll, request = 0, voiceRevision = 0;
  let ready = false, listening = false, previousVolume = 65;
  const volume = $('volume');
  const cover = $('cover');

  function setVolume(value) {
    volume.value = value;
    document.querySelector('output').textContent = volume.value + '%';
    const level = Number(volume.value) / 100;
    if (gain) gain.gain.setTargetAtTime(level, context.currentTime, .02);
    else if (audio) audio.volume = level;
    $('waves').setAttribute('d', level ? 'M16 8q4 4 0 8M19 5q7 7 0 14' : 'M16 9l6 6m-6 0 6-6');
    $('mute').ariaLabel = level ? 'Выключить звук у себя' : 'Включить звук у себя';
    try { localStorage.setItem('medved-volume', volume.value); } catch {}
  }
  volume.oninput = () => setVolume(volume.value);
  $('mute').onclick = () => {
    if (+volume.value) { previousVolume = +volume.value; setVolume(0); }
    else setVolume(previousVolume);
  };
  try { setVolume(localStorage.getItem('medved-volume') ?? 65); } catch { setVolume(65); }

  function voiceUI() {
    $('share').disabled = joining || !channel;
    $('share').textContent = joining ? 'Подключение…' : presence ? 'Завершить эфир' : 'Выйти в эфир';
    $('audience').textContent = presence ? 'В голосовом канале' : 'Личное прослушивание';
    $('hint').textContent = presence ? 'Громкость меняется только у вас. Станция — у всех.'
      : channel ? 'В канале появится плеер с управлением.' : 'Войдите в голосовой канал, чтобы слушать вместе.';
  }

  function controls() {
    return [
      { id: 'play-pause', kind: 'button', label: listening ? '⏸' : '▶',
        tooltip: listening ? 'Остановить радио' : 'Слушать прямой эфир', style: 'primary' },
      { id: 'next', kind: 'button', label: '⏭', tooltip: 'Сменить станцию' },
    ];
  }
  function status(text, live = false) {
    document.body.classList.toggle('playing', live);
    $('status').textContent = text;
    $('play').ariaLabel = listening ? 'Остановить радио' : 'Слушать';
    $('play').querySelector('path').setAttribute('d', listening
      ? 'M5 5h14v14H5Z' : 'M6 3.8Q6 2 7.7 3L21 11Q22.5 12 21 13L7.7 21Q6 22 6 20Z');
    if (presence) presence.setControls(controls()).catch(() => {});
  }

  function updateTile() {
    if (!presence) return;
    const current = stations[station];
    const subtitle = [$('artist').textContent, $('title').textContent].join(' — ');
    Promise.all([
      presence.setDisplayName(current.name), presence.setAccentColor(current.color),
      presence.setSubtitle(subtitle), presence.setBackground({ type: 'image', url: cover.src || logo }),
    ]).catch(() => {});
  }
  function artwork(url) {
    if (cover.src === url) return;
    if (url) { cover.src = url; $('wash').src = url; }
    else { cover.removeAttribute('src'); $('wash').removeAttribute('src'); }
  }
  cover.onerror = () => { artwork(cover.src === logo ? '' : logo); updateTile(); };

  function showTrack(data) {
    const current = stations[station];
    const usable = data && !data.hidden && !data.cardBlocked && data.title;
    const title = usable ? data.title : current.name;
    const artist = usable && data.artist ? data.artist : 'Прямой эфир';
    let url = logo;
    if (usable && data.cover) {
      try {
        const image = new URL(data.cover, site);
        if (image.protocol === 'https:') url = image.href;
      } catch {}
    }
    if ($('title').textContent === title && $('artist').textContent === artist && cover.src === url) return;
    $('title').textContent = title;
    $('artist').textContent = artist;
    artwork(url);
    updateTile();
  }
  async function nowPlaying() {
    clearTimeout(poll);
    const id = ++request;
    if (!ready) return;
    try {
      const result = await sdk.fetch(site + '/api/now-playing?channel=' + station, { timeout: 7000 });
      if (id !== request) return;
      if (result.status !== 200 || result.data?.channelId !== station) throw new Error();
      showTrack(result.data);
    } catch {
      if (id === request) showTrack(null);
    } finally {
      if (id === request && listening) poll = setTimeout(nowPlaying, 15000);
    }
  }

  // Local volume never changes the track sent to the voice channel.
  function graph() {
    if (context || !(window.AudioContext || window.webkitAudioContext)) return;
    context = new (window.AudioContext || window.webkitAudioContext)();
    output = context.createMediaStreamDestination();
    gain = context.createGain();
    gain.gain.value = +volume.value / 100;
    gain.connect(context.destination);
  }
  function disconnect() {
    clearTimeout(watchdog);
    clearTimeout(retry);
    source?.disconnect();
    source = null;
    if (!audio) return;
    audio.onplaying = audio.onwaiting = audio.onerror = audio.onended = null;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    audio = null;
  }
  function stop() {
    listening = false;
    ++request;
    clearTimeout(poll);
    disconnect();
    $('error').textContent = '';
    status('Остановлено');
    showTrack(null);
  }
  function failed(player) {
    if (player !== audio) return;
    disconnect();
    if (++attempts <= 3) {
      status('Переподключение');
      retry = setTimeout(connect, attempts * 2000);
    } else {
      stop();
      $('error').textContent = 'Не удалось подключиться к радио. Попробуйте ещё раз или смените станцию.';
      leave();
    }
  }
  function connect() {
    disconnect();
    listening = true;
    $('error').textContent = '';
    status('Подключение');
    const player = audio = new Audio();
    player.crossOrigin = 'anonymous';
    try {
      graph();
      if (context) {
        context.resume().catch(() => failed(player));
        source = context.createMediaElementSource(player);
        source.connect(gain);
        source.connect(output);
      } else player.volume = +volume.value / 100;
      player.onplaying = () => {
        if (audio !== player) return;
        clearTimeout(watchdog);
        attempts = 0;
        status('В эфире', true);
      };
      player.onerror = player.onended = () => failed(player);
      player.onwaiting = () => {
        clearTimeout(watchdog);
        status('Загрузка');
        watchdog = setTimeout(() => failed(player), 15000);
      };
      watchdog = setTimeout(() => failed(player), 15000);
      player.src = 'https://air.radiomedved.ru/' + stations[station].stream;
      player.play().catch(() => failed(player));
    } catch { failed(player); }
  }
  function start() {
    attempts = 0;
    nowPlaying();
    connect();
  }
  function toggle() { if (listening) stop(); else start(); }
  function select(id) {
    if (!Object.hasOwn(stations, id)) return;
    const changed = station !== id;
    station = id;
    document.documentElement.style.setProperty('--accent', stations[id].color);
    $('frequency').textContent = stations[id].genre + ' · AAC 320';
    for (const tab of document.querySelectorAll('[data-station]')) {
      tab.setAttribute('aria-pressed', String(tab.dataset.station === id));
    }
    if (changed || !cover.src) {
      showTrack(null);
      if (listening) start();
      else nowPlaying();
    }
  }
  $('play').onclick = toggle;
  for (const tab of document.querySelectorAll('[data-station]')) tab.onclick = () => select(tab.dataset.station);

  async function leave() {
    ++voiceRevision;
    const old = presence;
    presence = null;
    voiceUI();
    if (old) await old.destroy().catch(() => {});
  }
  async function join() {
    if (joining || !channel) return;
    if (presence) return leave();
    joining = true;
    $('error').textContent = '';
    voiceUI();
    const revision = ++voiceRevision;
    let session;
    try {
      if (!listening) start();
      if (!output) throw new Error();
      session = await sdk.voicePresence.create({ displayName: stations[station].name, avatar: logo });
      if (revision !== voiceRevision) return;
      await session.publishAudio(output.stream.getAudioTracks()[0]);
      if (revision !== voiceRevision) return;
      presence = session;
      session.on('control', ({ controlId }) => {
        if (presence !== session) return;
        if (controlId === 'play-pause') toggle();
        if (controlId === 'next') select(station === 'medved' ? 'zoomer' : 'medved');
      });
      updateTile();
      await session.setControls(controls());
    } catch {
      if (revision === voiceRevision) {
        presence = null;
        $('error').textContent = 'Не удалось запустить эфир в канале. Проверьте подключение к звонку.';
      }
    } finally {
      if (session && session !== presence) await session.destroy().catch(() => {});
      joining = false;
      voiceUI();
    }
  }
  $('share').onclick = join;
  select(station);
  if (sdk && window.parent !== window) {
    sdk.on('voiceChannelChanged', ({ channelId }) => {
      if (channelId === channel) return;
      channel = channelId;
      leave();
    });
    sdk.init().then(init => {
      ready = true;
      channel = init.voiceChannelId;
      voiceUI();
      nowPlaying();
    }).catch(() => { $('error').textContent = 'Связь со Звоном недоступна. Можно слушать радио у себя.'; });
  }
  window.addEventListener('pagehide', () => {
    stop();
    leave();
    output?.stream.getTracks().forEach(track => track.stop());
    context?.close();
  });
})();
