import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import WinterExport from './WinterExport';
import Orbit from './WinterOrbit';
import AwardModel from './AwardModel';
import { createPortal } from 'react-dom';
import { getFullUrl } from '../utils/avatar';
import { paintWinter } from './winterMotion';
import { glass } from '../vendor/liquid-glass/liquid-glass.mjs';
import { musicLevel } from './winterAudio';
import './WinterRecap.css';

// Keep the library's DOM separate from the text React updates during playback.
function GlassSurface() {
    const layer = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const node = layer.current!;
        const pane = glass(node, {
            type: 'panel', profile: 'soft', bezel: 12, depth: 22, gap: 7,
            tint: 'rgba(25,35,59,.34)', blur: 3, shine: .75, side: .16,
            source: node.closest('.winter-screen')?.querySelector('.winter-recap > canvas')
        });
        return () => pane.destroy();
    }, []);
    return <span aria-hidden="true" className="winter-glass" ref={layer} />;
}


const scores = [
    { file: 'rewards1.mp3', cuts: [0, 10.66, 21.33, 42.66, 53.33, 69.33, 90.66], beat: 2 / 3 },
    { file: 'rewards2.m4a', cuts: [0, 10.8, 20.4, 33.6, 53.6, 73.6, 81.6], beat: 0.4 },
];

type Portrait = { name: string; avatar?: string };
type Favorite = { members?: Portrait[]; icon?: string; name: string; seconds: number };
type Recap = { variant: number; stats: { apps?: { name: string; avatar?: string }[]; game?: { name: string; image?: string; totalSeconds: number }; messages: number; seconds: number; longest: number; server?: Favorite; contact?: Favorite } };

function gameMovie(name = '') {
    const key = name.toLowerCase().replace(/[^a-z0-9а-я]/g, '');
    if (/^(dota2|дота2)$/.test(key)) return 'Dota2.web.mp4';
    if (/^(minecraft|майнкрафт)/.test(key)) return 'Minecraft.web.mp4';
    if (/^(roblox|robloxplayer|роблокс)$/.test(key)) return 'Roblox.web.mp4';
    if (/^(rust|rustclient|раст)$/.test(key)) return 'rust.web.mp4';
    if (/^(warthunder|вартандер)$/.test(key)) return 'WarThunder.web.mp4';
}

function duration(seconds: number) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    if (hours) return [hours + ' ч', minutes + ' мин'].join(' ');
    return minutes ? minutes + ' мин' : seconds + ' с';
}

function yearOrbit({ apps, messages, seconds, longest, server }: Recap['stats']) {
    if (apps?.length) return {
        id: 'saturn', name: 'Сатурна', color: '#ffda94',
        story: `У Сатурна кольца, а у тебя — свои миры внутри Звона. Твоих опубликованных мини-приложений уже ${apps.length}. Первое в списке — «${apps[0].name}».`
    };
    if (messages >= 50 && messages >= seconds / 180) return {
        id: 'mercury', name: 'Меркурия', color: '#d1e4ff',
        story: `Твоя стихия — переписка. За год ты отправил ${messages.toLocaleString('ru-RU')} сообщений. Интересно, сколько приключений началось с одного твоего «го?»`
    };
    if (server && seconds >= 3600 && server.seconds > seconds / 2) return {
        id: 'jupiter', name: 'Юпитера', color: '#ffbd91',
        story: `У твоего года был свой центр притяжения — «${server.name}». На этом сервере ты провёл больше половины времени в голосе — ${duration(server.seconds)} из ${duration(seconds)}.`
    };
    if (longest >= 7200) return {
        id: 'mars', name: 'Марса', color: '#ff9575',
        story: `Твой рекорд в голосе — ${duration(longest)} без перерыва. С таким запасом историй можно отправляться в долгую экспедицию. Кого возьмёшь в экипаж?`
    };
    return {
        id: 'earth_daymap', name: 'Земли', color: '#8de8ff',
        story: seconds ? `В этом году ты был на связи ${duration(seconds)}. Как бы далеко ни были друзья, иногда до встречи с ними — всего один звонок.`
            : messages ? `За этот год от тебя в чатах Звона осталось сообщений — ${messages}. С какого слова начнётся твой 2027-й?`
            : 'Земля — точка старта. Первые сообщения и звонки ещё впереди. С кем захочется встретиться в новом году?'
    };
}

function buildScenes({ messages, seconds, longest, server, contact, game, apps = [] }: Recap['stats'], orbit: ReturnType<typeof yearOrbit>) {
    const count = messages.toLocaleString('ru-RU');
    const pick = (...options: string[]) => options[Math.floor(Math.random() * options.length)];
    const list = [
        ['6 января', 'Звону год', 'Мы в VLyne очень рады, что в этом году ты с нами. Спасибо, что зовёшь сюда друзей и наполняешь Звон голосами. Давай вспомним твой 2026-й!'],
        [duration(seconds), 'в голосе', seconds ? pick(
            'Иногда всё начинается с «я на пять минут», а заканчивается, когда за окном уже светает. Вот сколько времени ты провёл в звонках и голосовых каналах.',
            'Здесь и короткие созвоны с друзьями, и целые вечера в голосовых каналах. А сколько раз после «ну всё, пока» вы оставались ещё на одну катку?'
        ) : 'В этом году микрофон отдыхал. А первый разговор может начаться с простого «Привет, есть минутка?»'],
        [count, 'в чатах', messages ? pick(
            'Бывает, одного «го?» хватает, чтобы собрать всю команду. Мы посчитали каждое твоё сообщение в личке, группах и каналах за этот год.',
            'От короткого «я тут» до подробного плана на следующую игру. Вот сколько раз в этом году ты нажал «Отправить» в чатах Звона.'
        ) : 'В этом году ты ничего не отправлял в чаты. Интересно, с чего начнётся твоя первая переписка?'],
        [duration(longest), 'за один раз', longest ? pick('Твой самый долгий разговор года.', 'Рекорд этого года по времени в голосе без перерыва.', 'Вот сколько длилась твоя самая длинная голосовая сессия.') : pick('Первый разговор ещё впереди.', 'В этом году без голосовых рекордов.')],
        server ? [server.name, 'твой сервер', duration(server.seconds) + pick(' в голосе. Здесь ты задерживался дольше всего.', ' в голосовых каналах. Похоже, здесь свои.', ' на связи. Первое место среди твоих серверов.')]
            : ['Твой сервер', 'ещё впереди', pick('Пока нет записей о времени в голосовых каналах.', 'В этом году без встреч в голосовых каналах доступных серверов.')],
        contact ? [contact.name, 'на связи', duration(contact.seconds) + pick(' в личных звонках. Больше, чем с кем-либо ещё.', ' разговоров один на один. Вот она, твоя команда на двоих.', ' в личных звонках. У вас точно было что обсудить.')]
            : ['Личные звонки', 'в Звоне', pick('В этом году без звонков один на один.', 'Личных звонков в истории за год пока нет.')],
    ];
    if (game) list.push([game.name, pick('твой фаворит', 'игра № 1', 'ещё катку?'),
        duration(game.totalSeconds) + ' за всё время. Лидер среди игр с последней активностью в 2026 году.']);
    if (apps.length) list.push([pick('Ты создаёшь', 'Твои идеи', 'Дело твоих рук'), 'мини-приложения', 'Опубликовано в Звоне · ' + apps.length]);
    list.push(['Твой 2026-й', 'на орбите ' + orbit.name, orbit.story]);
    return list;
}

export default function WinterRecap({ onClose }: { onClose: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const view = dialog.current!;
        view.showModal();
        return () => view.close();
    }, []);
    return createPortal(<dialog className="winter-screen" ref={dialog} onCancel={onClose} aria-label="Итоги 2026">
        <button className="winter-close" aria-label="Закрыть итоги" onClick={onClose}><GlassSurface />×</button>
        <RecapLoader />
    </dialog>, document.body);
}

function RecapLoader() {
    const { user } = useAuth();
    const [recap, setRecap] = useState<Recap | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        axios.post('/api/awards/rewind/prepare', { timeZone }, { signal: controller.signal })
            .then(({ data }) => setRecap(data))
            .catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [user?._id]);
    if (failed) return <p>Не удалось загрузить итоги. Откройте раздел ещё раз.</p>;
    if (!recap) return <p>Загружаем итоги…</p>;
    return <WinterPlayer {...recap} />;
}

function WinterPlayer({ variant, stats }: Recap) {
    const { user, updateUser } = useAuth();
    const art = React.useMemo(() => {
        function portrait({ name, avatar }: Portrait) {
            const image = new Image();
            const url = getFullUrl(avatar || '');
            if (url) image.src = url;
            return { image, label: Array.from(name || '?')[0] };
        }
        return {
            members: stats.server?.members?.map(portrait) || [],
            pair: stats.contact ? [
                portrait({ name: user?.username || 'Я', avatar: user?.avatar || undefined }),
                portrait({ name: stats.contact.name, avatar: stats.contact.icon })
            ] : [],
            apps: stats.apps?.slice(0, 12).map(portrait) || []
        };
    }, [stats, user?.username, user?.avatar]);
    const orbit = React.useMemo(() => yearOrbit(stats), [stats]);
    const scenes = React.useMemo(() => buildScenes(stats, orbit), [stats, orbit]);
    const score = scores[variant];
    const cuts = React.useMemo(() => {
        const times = [...score.cuts];
        if (stats.game) times.push(variant ? 26.8 : 32);
        if (stats.apps?.length) times.push(variant ? 63.2 : 80);
        return times.sort((a, b) => a - b);
    }, [score, stats, variant]);
    const sound = useRef<HTMLAudioElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const progress = useRef<HTMLProgressElement>(null);
    const [scene, setScene] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [started, setStarted] = useState(false);
    const [sharing, setSharing] = useState(false);
    const [ending, setEnding] = useState(false);
    const [granted, setGranted] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const movie = gameMovie(stats.game?.name);
    const video = useRef<HTMLVideoElement>(null);
    const [inMovie, setInMovie] = useState(false);
    const active = useRef(false);
    const consumed = useRef(false);
    const restoreAt = useRef(-1);

    function leaveMovie() {
        if (!active.current) return;
        active.current = false;
        setInMovie(false);
        const clip = video.current!;
        clip.pause();
        const audio = sound.current!;
        restoreAt.current = audio.currentTime;
        audio.volume = 0;
        audio.muted = false;
        if (playing) audio.play().catch(() => setPlaying(false));
    }

    useEffect(() => {
        const audio = sound.current!;
        if (!video.current) { audio.volume = musicLevel; return; }
        const clip = video.current;
        const start = cuts[6];
        const fadeOutSeconds = 1.5;
        const hold = cuts[7] - 1.5;
        let frame = 0;
        function sync() {
            cancelAnimationFrame(frame);
            const t = audio.currentTime;
            if (t < start - fadeOutSeconds) {
                consumed.current = false;
                restoreAt.current = -1;
                audio.volume = musicLevel;
            } else if (!consumed.current && !clip.error && !audio.paused) {
                audio.volume = musicLevel * Math.min(1, Math.max(0, (start - t) / fadeOutSeconds));
                if (t >= start && t < hold) {
                    consumed.current = true;
                    active.current = true;
                    setInMovie(true);
                    audio.muted = true;
                    clip.currentTime = 0;
                    clip.volume = 0;
                    clip.play().catch(() => {
                        if (!audio.paused || audio.currentTime >= hold) leaveMovie();
                    });
                } else if (t >= hold) audio.volume = musicLevel;
            } else if (restoreAt.current >= 0) {
                audio.volume = musicLevel * Math.min(1, Math.max(0, t - restoreAt.current));
            } else if (clip.error && !active.current) audio.volume = musicLevel;
            if (active.current) {
                if (t >= hold) audio.pause();
                const remaining = Number.isFinite(clip.duration) ? clip.duration - clip.currentTime : 1;
                clip.style.opacity = String(Math.max(0, Math.min(1, remaining / .55)));
                clip.volume = Math.max(0, Math.min(1, clip.currentTime / .45, remaining / .75));
            }
            if (!audio.paused || (active.current && !clip.paused)) frame = requestAnimationFrame(sync);
        }
        audio.addEventListener('timeupdate', sync);
        audio.addEventListener('play', sync);
        clip.addEventListener('play', sync);
        sync();
        return () => {
            cancelAnimationFrame(frame);
            audio.removeEventListener('timeupdate', sync);
            audio.removeEventListener('play', sync);
            clip.removeEventListener('play', sync);
        };
    }, [cuts, playing]);

    useEffect(() => {
        const audio = sound.current!;
        const surface = canvas.current!;
        const ctx = surface.getContext('2d')!;
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        let frame = 0;
        let current = -1;
        function paint() {
            const time = audio.currentTime;
            const index = cuts.filter(cut => time >= cut).length - 1;
            if (index !== current) {
                current = index;
                setScene(index);
            }
            const local = (time - cuts[index]) / score.beat;
            const pulse = reduced ? 0 : Math.exp(-5 * (local % 1));
            const width = surface.clientWidth;
            const height = surface.clientHeight;
            if (width && height) {
                const scale = Math.min(2, devicePixelRatio);
                if (surface.width !== Math.round(width * scale) || surface.height !== Math.round(height * scale)) {
                    surface.width = Math.round(width * scale);
                    surface.height = Math.round(height * scale);
                    ctx.setTransform(scale, 0, 0, scale, 0, 0);
                }
                const artwork = index === 6 && movie && (inMovie || consumed.current) ? -1 : index === cuts.length - 1 ? 6 : index >= 6 ? (stats.game && index === 6 ? 7 : 8) : index;
                const remaining = ((cuts[index + 1] ?? audio.duration) - time) / score.beat;
                const fade = reduced || !Number.isFinite(remaining) ? 1 : Math.max(0, Math.min(1, remaining));
                surface.parentElement?.style.setProperty('--winter-fade', String(fade));
                paintWinter(ctx, width, height, artwork, reduced ? 1 : local, variant, pulse, art);
                if (!reduced && (fade < 1 || (index > 0 && local < 1))) {
                    const phase = fade < 1 ? 1 - fade : 1 + local;
                    const x = width * (phase * 1.5 - 1);
                    const sweep = ctx.createLinearGradient(x - width, 0, x + width, height * .35);
                    sweep.addColorStop(0, 'transparent');
                    sweep.addColorStop(.5, variant ? '#db92ffa8' : '#9afaffac');
                    sweep.addColorStop(1, 'transparent');
                    ctx.fillStyle = sweep;
                    ctx.fillRect(0, 0, width, height);
                }
            }
            if (progress.current) progress.current.value = time / (audio.duration || 1);
        }
        function tick() {
            paint();
            if (!audio.paused) frame = requestAnimationFrame(tick);
        }
        const observer = new ResizeObserver(paint);
        observer.observe(surface);
        tick();
        return () => { observer.disconnect(); cancelAnimationFrame(frame); };
    }, [playing, score, variant, cuts, stats.game, art, inMovie, movie]);

    async function toggle() {
        const audio = sound.current!;
        if (active.current) {
            const clip = video.current!;
            if (!clip.paused) {
                clip.pause();
                audio.pause();
                setPlaying(false);
            } else {
                setPlaying(true);
                try {
                    await clip.play();
                    if (active.current && audio.currentTime < cuts[7] - 1.5) await audio.play();
                } catch { leaveMovie(); }
            }
            return;
        }
        if (!audio.paused) return audio.pause();
        setBusy(true);
        setError('');
        try {
            if (!started || ending) {
                setEnding(false);
                audio.currentTime = 0;
                await Promise.all([audio.play(), axios.post('/api/awards/rewind/start')]);
                setStarted(true);
            } else await audio.play();
        } catch {
            audio.pause();
            setError('Не удалось запустить итоги. Попробуйте ещё раз.');
        } finally { setBusy(false); }
    }

    async function finish() {
        setEnding(true);
        setBusy(true);
        setError('');
        try {
            const { data } = await axios.post('/api/awards/rewind/finish');
            setGranted(data.granted);
            if (!user?.rewind2026?.shortcutOpened) {
                await axios.post('/api/awards/rewind/open-shortcut');
                updateUser({ rewind2026: { ...user?.rewind2026, shortcutOpened: true } });
            }
        } catch {
            setError('Не удалось сохранить просмотр.');
        } finally { setBusy(false); }
    }

    return <section data-ending={ending} className="winter-recap" data-variant={variant}>
        <audio ref={sound} src={import.meta.env.BASE_URL + 'rewind/' + score.file} preload="metadata"
            onPlay={() => setPlaying(true)} onPause={() => { if (!active.current) setPlaying(false); }} onEnded={finish} />
        <canvas ref={canvas} aria-hidden="true" />
        {!ending && scene === scenes.length - 1 && <Orbit planet={orbit.id} color={orbit.color} audio={sound} start={cuts[cuts.length - 1]} />}
        {movie && <video ref={video} className="winter-game-video" hidden={!inMovie}
            src={import.meta.env.BASE_URL + 'videos_awwards/' + movie} preload="auto" playsInline
            onEnded={leaveMovie} onError={leaveMovie} />}
        <progress ref={progress} max="1" value={0} aria-label="Просмотр итогов" />
        <header><GlassSurface />Звон / 2026</header>
        {ending ? <div className="winter-prize">
            <div className="winter-burst" aria-hidden="true" />
            <AwardModel model="snowflake" color="#91eaff" palette="ice" />
            <h2><GlassSurface />Полярная звезда · 2026</h2>
            <p>{granted ? 'Награда в твоей коллекции' : busy ? 'Сохраняем просмотр…' : 'Спасибо за этот год!'}</p>
        </div> : <div className="winter-copy" key={scene} aria-live="polite">
            {scene === 4 && stats.server?.icon && <img className="winter-icon" src={getFullUrl(stats.server.icon) || undefined} alt="" onError={e => e.currentTarget.hidden = true} />}
            {scene === 6 && stats.game?.image && <img className="winter-icon" src={getFullUrl(stats.game.image) || undefined} alt="" onError={e => e.currentTarget.hidden = true} />}
            <strong>{scenes[scene][0]}</strong><em style={scene === scenes.length - 1 ? { color: orbit.color, fontSize: 'clamp(24px, 6cqw, 70px)' } : undefined}>{scenes[scene][1]}</em>
            <p><GlassSurface />{scenes[scene][2]}</p>
            {scene === scenes.length - 2 && !!stats.apps?.length && <div className="winter-apps">
                {stats.apps.map((app, index) => <span key={index}>
                    {app.avatar && <img src={getFullUrl(app.avatar) || undefined} alt="" onError={e => e.currentTarget.hidden = true} />}
                    {app.name}
                </span>)}
            </div>}
        </div>}
        {sharing && <WinterExport orbit={orbit} track={score.file} offset={score.cuts[1]}
            rows={[
                ['В голосе', duration(stats.seconds)],
                ['Сообщений', stats.messages.toLocaleString('ru-RU')],
                ['Самая долгая сессия', duration(stats.longest)],
                ...(stats.game ? [['Игра № 1', stats.game.name]] : []),
                ...(stats.apps?.length ? [['Мини-приложений', String(stats.apps.length)]] : [])
            ]} onClose={() => setSharing(false)} />}
        <footer>
            {ending && <button className="winter-action" onClick={() => setSharing(true)}><GlassSurface />Скачать итоги года</button>}
            {inMovie && <button type="button" className="winter-action" onClick={leaveMovie}><GlassSurface />Пропустить видео</button>}
            <span role="status">{error}</span>
            <button type="button" className="winter-action" disabled={busy} onClick={ending && error ? finish : toggle}>
                <GlassSurface />
                {ending ? error ? 'Повторить' : 'Сначала' : playing ? 'Пауза' : started ? 'Продолжить' : 'Смотреть со звуком'}
            </button>
        </footer>
    </section>;
}
