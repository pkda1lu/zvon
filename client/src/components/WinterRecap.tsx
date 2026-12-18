import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AwardModel from './AwardModel';
import { createPortal } from 'react-dom';
import { paintWinter } from './winterMotion';
import './WinterRecap.css';

const scores = [
    { file: 'rewards1.mp3', title: 'Северное сияние', cuts: [0, 10.66, 21.33, 42.66, 53.33, 69.33, 90.66], beat: 2 / 3 },
    { file: 'rewards2.m4a', title: 'Неоновая метель', cuts: [0, 10.8, 20.4, 33.6, 53.6, 73.6, 81.6], beat: 0.4 },
];

type Favorite = { name: string; seconds: number };
type Recap = { variant: number; stats: { messages: number; seconds: number; longest: number; server?: Favorite; contact?: Favorite } };

function duration(seconds: number) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    if (hours) return [hours + ' ч', minutes + ' мин'].join(' ');
    return minutes ? minutes + ' мин' : seconds + ' с';
}

function buildScenes({ messages, seconds, longest, server, contact }: Recap['stats']) {
    const count = messages.toLocaleString('ru-RU');
    return [
        ['Твой год', 'на связи', 'Вот как звучал твой 2026-й.'],
        [duration(seconds), 'в голосе', 'Время в голосовых каналах и звонках за год.'],
        [count, 'в чатах', 'Столько сообщений ты отправил в личные чаты, группы и каналы.'],
        [duration(longest), 'за один раз', longest ? 'Самая длинная голосовая сессия года.' : 'Первый разговор ещё впереди.'],
        server ? [server.name, 'твой сервер', duration(server.seconds) + ' в голосовых каналах. Здесь ты провёл больше всего времени.']
            : ['Твой сервер', 'ещё впереди', 'За этот год нет голосовых сессий на доступных серверах.'],
        contact ? [contact.name, 'на связи', duration(contact.seconds) + ' в личных звонках. С этим человеком ты говорил дольше всего.']
            : ['Личные звонки', 'в Звоне', 'За этот год нет записей о звонках один на один.'],
        ['Твой 2026', 'в Звоне', [duration(seconds) + ' в голосе', 'Сообщений — ' + count].join(' · ')],
    ];
}

export default function WinterRecap({ onClose }: { onClose: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const view = dialog.current!;
        view.showModal();
        return () => view.close();
    }, []);
    return createPortal(<dialog className="winter-screen" ref={dialog} onCancel={onClose} aria-label="Итоги 2026">
        <button className="winter-close" aria-label="Закрыть итоги" onClick={onClose}>×</button>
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
    const scenes = buildScenes(stats);
    const score = scores[variant];
    const sound = useRef<HTMLAudioElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const progress = useRef<HTMLProgressElement>(null);
    const [scene, setScene] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [started, setStarted] = useState(false);
    const [ending, setEnding] = useState(false);
    const [granted, setGranted] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const audio = sound.current!;
        const surface = canvas.current!;
        const ctx = surface.getContext('2d')!;
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        let frame = 0;
        let current = -1;
        function paint() {
            const time = audio.currentTime;
            const index = score.cuts.filter(cut => time >= cut).length - 1;
            if (index !== current) {
                current = index;
                setScene(index);
            }
            const local = (time - score.cuts[index]) / score.beat;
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
                paintWinter(ctx, width, height, index, reduced ? 1 : local, variant, pulse);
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
    }, [playing, score, variant]);

    async function toggle() {
        const audio = sound.current!;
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
        } catch {
            setError('Не удалось сохранить просмотр.');
        } finally { setBusy(false); }
    }

    return <section className="winter-recap" data-variant={variant}>
        <audio ref={sound} src={import.meta.env.BASE_URL + 'rewind/' + score.file} preload="metadata"
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={finish} />
        <canvas ref={canvas} aria-hidden="true" />
        <progress ref={progress} max="1" value={0} aria-label="Просмотр итогов" />
        <header>Звон / 2026</header>
        {ending ? <div className="winter-prize">
            <AwardModel model="snowflake" color="#91eaff" palette="ice" />
            <h2>Полярная звезда · 2026</h2>
            <p>{granted ? 'Награда в твоей коллекции' : busy ? 'Сохраняем просмотр…' : 'Спасибо за этот год!'}</p>
        </div> : <div className="winter-copy" key={scene} aria-live="polite">
            <strong>{scenes[scene][0]}</strong><em>{scenes[scene][1]}</em>
            <p>{scenes[scene][2]}</p>
        </div>}
        <footer>
            <span>{error || score.title}</span>
            <button type="button" className="settings-btn" disabled={busy} onClick={ending && error ? finish : toggle}>
                {ending ? error ? 'Повторить' : 'Сначала' : playing ? 'Пауза' : started ? 'Продолжить' : 'Смотреть со звуком'}
            </button>
        </footer>
    </section>;
}
