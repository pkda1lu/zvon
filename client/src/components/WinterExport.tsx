import React, { useEffect, useRef, useState } from 'react';
import { saveBlob } from '../utils/transfers';

type Props = {
    orbit: { id: string; color: string; name: string };
    track: string;
    offset: number;
    rows: string[][];
    onClose: () => void;
};

const lengthSeconds = 12;
const W = 1080, H = 1920;
const asset = (path: string) => import.meta.env.BASE_URL + 'rewind/' + path;

async function poster({ orbit, rows }: Props) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const c = canvas.getContext('2d')!;
    const sky = c.createRadialGradient(550, 690, 20, 550, 690, 850);
    sky.addColorStop(0, orbit.color);
    sky.addColorStop(.56, '#182345');
    sky.addColorStop(1, '#060a1b');
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);
    for (let i = 1; i < 260; i++) {
        c.fillStyle = i % 3 ? '#ffffff66' : '#ffffffcc';
        c.beginPath();
        c.arc(i * 337 % W, i * i * 139 % 1210, 1 + i % 3, 0, 2 * Math.PI);
        c.fill();
    }
    function text(value: string, y: number, size: number, color = 'white', x = 540, width = 930) {
        c.fillStyle = color;
        c.font = 'bold ' + size + 'px Arial, sans-serif';
        c.fillText(value, x, y, width);
    }
    c.textAlign = 'center';
    const logo = new Image();
    logo.src = import.meta.env.BASE_URL + 'zvonlogonew.png';
    await logo.decode();
    c.font = 'bold 36px Arial, sans-serif';
    const title = 'ЗВОН    /    ИТОГИ 2026';
    const left = (W - c.measureText(title).width - 116) / 2;
    c.drawImage(logo, left, 62, 96, 96);
    text(title, 124, 36, orbit.color, W/2 + 58);
    text('Мой год на орбите', 231, 66);
    text(orbit.name, 345, 117, orbit.color);

    const image = new Image();
    image.src = asset('planets/' + orbit.id + '.jpg');
    await image.decode();
    c.save();
    c.translate(540, 715);
    c.rotate(-.29);
    const saturn = orbit.id === 'saturn';
    const radius = saturn ? 235 : 287;
    function rings(start: number) {
        if (!saturn) return;
        for (let r = 306; r <= 466; r += 5) {
            if (r > 395 && r < 410) continue;
            c.beginPath();
            c.ellipse(0, 0, r, r * .26, 0, start, start + Math.PI);
            c.strokeStyle = r % 3 ? '#ffeac5cd' : '#d09c7099';
            c.lineWidth = 4;
            c.stroke();
        }
    }
    rings(Math.PI);
    c.save();
    c.beginPath();
    c.arc(0, 0, radius, 0, Math.PI * 2);
    c.clip();
    // Inverse orthographic projection of the planet's equirectangular map.
    const map = document.createElement('canvas');
    map.width = image.width;
    map.height = image.height;
    const m = map.getContext('2d')!;
    m.drawImage(image, 0, 0);
    const pixels = m.getImageData(0, 0, map.width, map.height).data;
    const d = radius * 2;
    const sphere = m.createImageData(d, d);
    for (let j = 0; j < d; j++) {
        const y = (j - radius) / radius;
        const v = Math.floor((.5 + Math.asin(y) / Math.PI) * map.height);
        for (let i = 0; i < d; i++) {
            const x = (i - radius) / radius;
            const z = Math.sqrt(1 - x*x - y*y);
            if (!(z > 0)) continue;
            const u = Math.floor((.5 + Math.atan2(x, z) / (2 * Math.PI)) * map.width);
            const light = .12 + 1.17 * Math.max(0, .66*x - .5*y + .55*z);
            const dest = 4 * (j*d+i);
            for (let k = 0; k < 3; k++) sphere.data[dest+k] = pixels[4*(v*map.width+u)+k]*light + 86*(1-z)**5;
            sphere.data[dest+3] = 255;
        }
    }
    m.putImageData(sphere, 0, 0);
    c.drawImage(map, 0, 0, d, d, -radius, -radius, d, d);
    c.restore();
    rings(0);
    c.restore();

    c.fillStyle = '#0c142bea';
    c.beginPath();
    c.roundRect(60, 1090, 960, 640, 52);
    c.fill();
    c.strokeStyle = orbit.color + '55';
    c.lineWidth = 2;
    c.stroke();
    const step = 580 / rows.length;
    rows.forEach(([label, value], i) => {
        const y = 1120 + step * (i + .5);
        c.textAlign = 'left';
        text(label, y+13, 35, '#c2cfea', 110, 380);
        c.textAlign = 'right';
        text(value, y+16, 51, 'white', 970, 455);
        if (i) {
            c.fillStyle = '#ffffff22';
            c.fillRect(110, y-step/2, 860, 2);
        }
    });
    c.textAlign = 'center';
    text('До встречи в 2027-м!', 1840, 44, orbit.color);
    return canvas;
}

function paint(canvas: HTMLCanvasElement, base: HTMLCanvasElement, t: number) {
    const c = canvas.getContext('2d')!;
    const zoom = 12 * (1 - Math.cos(t * Math.PI / 6));
    c.drawImage(base, -zoom, -zoom*H/W, W+2*zoom, H+2*zoom*H/W);
    for (let i = 0; i < 88; i++) {
        const x = (i * 197 + 20*Math.sin(t+i) + W) % W;
        const y = 365 + (i*i*31 + t*(15+i%28)) % 700;
        c.fillStyle = 'rgba(255,255,255,' + (.55 + .4*Math.sin(i+t*2)) + ')';
        c.beginPath();
        c.arc(x, y, 1+i%4, 0, 2*Math.PI);
        c.fill();
    }
    c.save();
    c.translate(540+410*Math.cos(t*.45-1), 715+284*Math.sin(t*.45-1));
    c.shadowBlur = 24;
    c.shadowColor = '#b3efff';
    c.fillStyle = 'white';
    for (let i=0; i<4; i++) {
        c.rotate(Math.PI/2);
        c.beginPath();
        c.moveTo(-9,0);
        c.lineTo(0, 50+12*Math.sin(t*3));
        c.lineTo(9,0);
        c.fill();
    }
    c.restore();
}

const mime = typeof MediaRecorder !== 'undefined' && ['video/mp4;codecs=avc1.420028,mp4a.40.2', 'video/mp4']
    .find(type => MediaRecorder.isTypeSupported(type));

async function movie(base: HTMLCanvasElement, props: Props, signal: AbortSignal, progress: (n:number) => void) {
    if (!mime) throw new Error();
    const audio = new AudioContext();
    const canvas = base.cloneNode() as HTMLCanvasElement;
    const stream = canvas.captureStream(30);
    let frame = 0;
    try {
        await audio.resume();
        const response = await fetch(asset(props.track), { signal });
        const buffer = await audio.decodeAudioData(await response.arrayBuffer());
        signal.throwIfAborted();
        const source = audio.createBufferSource();
        source.buffer = buffer;
        const gain = audio.createGain();
        const dest = audio.createMediaStreamDestination();
        source.connect(gain).connect(dest);
        stream.addTrack(dest.stream.getAudioTracks()[0]);
        const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6500000 });
        const chunks: Blob[] = [];
        await new Promise<void>((resolve, reject) => {
            recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
            recorder.onerror = reject;
            recorder.onstop = () => resolve();
            signal.addEventListener('abort', () => {
                if (recorder.state !== 'inactive') recorder.stop();
                reject(signal.reason);
            }, { once: true });
            recorder.start();
            const start = audio.currentTime;
            gain.gain.setValueAtTime(0, start).linearRampToValueAtTime(.9, start+.3)
                .setValueAtTime(.9, start+lengthSeconds-.75).linearRampToValueAtTime(0, start+lengthSeconds);
            source.onended = () => { if (recorder.state !== 'inactive') recorder.stop(); };
            source.start(start, props.offset, lengthSeconds);
            function tick() {
                const t = audio.currentTime - start;
                paint(canvas, base, t);
                progress(Math.min(99, Math.floor(100*t/lengthSeconds)));
                frame = requestAnimationFrame(tick);
            }
            tick();
        });
        if (!chunks.length) throw new Error();
        return new Blob(chunks, { type: 'video/mp4' });
    } finally {
        cancelAnimationFrame(frame);
        stream.getTracks().forEach(track => track.stop());
        void audio.close();
    }
}

export default function WinterExport(props: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const preview = useRef<HTMLCanvasElement>(null);
    const job = useRef<AbortController | null>(null);
    const [base, setBase] = useState<HTMLCanvasElement>();
    const [percent, setPercent] = useState<number | null>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        const view = dialog.current!;
        view.showModal();
        let live = true;
        poster(props).then(card => {
            if (!live) return;
            paint(preview.current!, card, 0);
            setBase(card);
        }).catch(() => { if (live) setError('Не удалось загрузить карту планеты.'); });
        return () => { live = false; job.current?.abort(); view.close(); };
    }, []);

    async function download(video: boolean) {
        if (!base || job.current) return;
        const controller = new AbortController();
        job.current = controller;
        setError('');
        try {
            if (video) setPercent(0);
            const blob = video ? await movie(base, props, controller.signal, setPercent)
                : await new Promise<Blob | null>(resolve => preview.current!.toBlob(resolve, 'image/png'));
            if (!blob) throw new Error();
            if (!controller.signal.aborted) saveBlob(blob, 'Zvon-2026.' + (video ? 'mp4' : 'png'));
        } catch {
            if (!controller.signal.aborted) setError('Не удалось сохранить файл. Попробуй ещё раз.');
        } finally {
            job.current = null;
            if (!controller.signal.aborted) setPercent(null);
        }
    }

    return <dialog className="winter-export" ref={dialog} aria-labelledby="winter-export-title"
        onCancel={e => { e.stopPropagation(); props.onClose(); }}>
        <canvas width={W} height={H} ref={preview} aria-label="Предпросмотр итогов года" />
        <div>
            <small>ЗВОН　 /　 2026</small>
            <h2 id="winter-export-title">Скачать итоги года</h2>
            <p>Вертикальная история · 1080 × 1920</p>
            <button disabled={!base || percent !== null} onClick={() => download(false)}>Скачать PNG</button>
            <button disabled={!base || !mime || percent !== null} onClick={() => download(true)}>
                {percent === null ? 'Скачать MP4 · 12 с' : 'Создаём видео · ' + percent + '%'}
            </button>
            <p role="status">{error || (!mime ? 'В этом браузере доступна только картинка.' :
                percent !== null ? 'Оставь окно открытым до завершения записи.' : 'В видео прозвучит музыка из твоих итогов.')}</p>
            <button onClick={props.onClose}>{percent === null ? 'Назад' : 'Отменить запись'}</button>
        </div>
    </dialog>;
}
