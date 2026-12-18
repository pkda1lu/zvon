import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AwardModel from './AwardModel';
import { scenes, paintWinter } from './winterMotion';
import './WinterRecap.css';

const scores = [
    { file: 'rewards1.mp3', title: 'Северное сияние', cuts: [0, 10.66, 21.33, 42.66, 53.33, 69.33, 90.66], beat: 2 / 3 },
    { file: 'rewards2.m4a', title: 'Неоновая метель', cuts: [0, 10.8, 20.4, 33.6, 53.6, 73.6, 81.6], beat: 0.4 },
];

export default function WinterRecap() {
    const { user } = useAuth();
    const [variant, setVariant] = useState<number | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        axios.post('/api/awards/rewind/prepare', {}, { signal: controller.signal })
            .then(({ data }) => setVariant(data.variant))
            .catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [user?._id]);
    if (failed) return <p>Не удалось загрузить итоги. Откройте раздел ещё раз.</p>;
    if (variant === null) return <p>Загружаем итоги…</p>;
    return <WinterPlayer variant={variant} />;
}

function WinterPlayer({ variant }: { variant: number }) {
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
        <header>Звон / 2026 · Демо</header>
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
