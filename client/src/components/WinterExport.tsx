import { musicLevel } from './winterAudio';
import React, { useEffect, useRef, useState } from 'react';
import { glassPanel } from './winterGlass';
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

function panelTop(count: number) {
    return 1184 + Math.max(0, 5-count)*90;
}

async function poster({ orbit, rows }: Props) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const c = canvas.getContext('2d')!;
    const family = 'RecapManrope';
    if (![...document.fonts].some(font => font.family === family)) {
        const font = new FontFace(family, `url("${asset('Manrope.ttf')}")`, { weight: '200 800' });
        await font.load().then(face => document.fonts.add(face)).catch(() => undefined);
    }
    const logo = new Image();
    const image = new Image();
    logo.src = import.meta.env.BASE_URL + 'zvonlogonew.png';
    image.src = asset('planets/' + orbit.id + '.jpg');
    await Promise.all([logo.decode(), image.decode()]);

    const sky = c.createRadialGradient(780, 981, 220, 780, 981, 1010);
    sky.addColorStop(0, orbit.color);
    sky.addColorStop(.31, orbit.color + '66');
    sky.addColorStop(.85, '#08090d');
    c.fillStyle = '#07080b';
    c.fillRect(0, 0, W, H);
    c.fillStyle = sky;
    c.fillRect(0, 0, W, H);
    for (let i=1; i<680; i++) {
        c.fillStyle = i % 7 ? '#ffffff65' : '#ffffffe5';
        c.beginPath();
        c.arc(i*337 % W, (i*i*139 + i*17) % H, .5 + i%5*.38, 0, 2*Math.PI);
        c.fill();
    }
    function text(value: string, x: number, y: number, size: number, weight: number, width: number, color = '#fff') {
        c.fillStyle = color;
        c.font = `${weight} ${size}px ${family}, Arial, sans-serif`;
        c.letterSpacing = -size*.035 + 'px';
        while (value.length > 2 && c.measureText(value).width > width*1.25) {
            value = value.slice(0, -2) + '…';
        }
        c.fillText(value, x, y, width);
    }
    c.drawImage(logo, 66, 64, 88, 88);
    text('Звон', 169, 131, 61, 800, 230);
    c.textAlign = 'right';
    text('Итоги 2026', 1010, 127, 43, 600, 390);
    c.textAlign = 'left';
    text('Мой год на орбите', 72, 295, 57, 500, 930, orbit.color);
    text(orbit.name, 60, 485, 197, 800, 952);

    c.save();
    c.translate(668, 1050);
    c.rotate(-.43);
    const saturn = orbit.id === 'saturn';
    const radius = saturn ? 420 : 495;
    function rings(start: number) {
        if (!saturn) return;
        for (let r = 495; r <= 886; r += 2) {
            if (r > 719 && r < 752) continue;
            c.beginPath();
            c.ellipse(0, 0, r, r * .26, 0, start, start + Math.PI);
            c.strokeStyle = r < 570 ? '#f5e3c677' : r < 720 ? '#f5e3c6' : '#cbb89c';
            c.globalAlpha = .45 + .22*Math.sin(r*.34) + .21*Math.cos(r*1.42);
            c.lineWidth = 2.5;
            c.stroke();
        }
    }
    rings(Math.PI);
    c.globalAlpha = 1;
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
            const light = .065 + 1.1 * Math.max(0, .54*x - .78*y + .27*z);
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

    const top = panelTop(rows.length);
    glassPanel(c, 54, top, 972, 1850-top);
    const [voice, messages, session, ...extras] = rows;
    text(voice[0], 115, top+109, 39, 550, 470);
    text(voice[1], 111, top+216, 86, 800, 490);
    text(messages[0], 657, top+109, 39, 550, 310);
    text(messages[1], 653, top+216, 86, 800, 315);
    c.fillStyle = '#ffffff52';
    c.fillRect(115, top+274, 850, 2);
    const details = [session, ...extras];
    details.forEach(([label, value], i) => {
        const y = top + 300 + (i+.5) * (1501-top) / details.length + 15;
        text(label, 115, y, 37, 500, 380, '#f2f3f6');
        c.textAlign = 'right';
        text(value, 965, y, 46, 750, 440);
        c.textAlign = 'left';
    });
    return canvas;
}

function paint(canvas: HTMLCanvasElement, base: HTMLCanvasElement, t: number, count: number) {
    const c = canvas.getContext('2d')!;
    c.drawImage(base, 0, 0);
    c.save();
    c.globalCompositeOperation = 'screen';
    const shine = c.createLinearGradient(0, 1450, 1080, 1780);
    const sweep = Math.min(1, t / lengthSeconds);
    shine.addColorStop(Math.max(0, sweep-.24), 'transparent');
    shine.addColorStop(sweep, 'rgba(255,255,255,' + .105*Math.sin(Math.PI*sweep) + ')');
    shine.addColorStop(Math.min(1, sweep+.24), 'transparent');
    c.fillStyle = shine;
    c.beginPath();
    c.roundRect(54, panelTop(count), 972, 1850-panelTop(count), 72);
    c.fill();
    for (let i=0; i<100; i++) {
        const x = (i*197 + 24*Math.sin(t+i) + W) % W;
        const y = (i*i*31 + t*(15+i%28)) % 1190;
        const alpha = Math.min(1, y/100, (1190-y)/100);
        c.fillStyle = 'rgba(255,255,255,' + alpha*(.45+.4*Math.sin(i+t*2)) + ')';
        c.beginPath();
        c.arc(x, y, 1+i%3, 0, 2*Math.PI);
        c.fill();
    }
    c.translate(668, 1050);
    c.rotate(-.43);
    c.translate(626*Math.cos(3.92+t*.156), 252*Math.sin(3.92+t*.156));
    c.shadowBlur = 28;
    c.shadowColor = '#fff';
    c.fillStyle = 'white';
    c.rotate(.43);
    for (let i=0; i<4; i++) {
        c.rotate(Math.PI/2);
        c.beginPath();
        c.moveTo(-6,0);
        c.lineTo(0, 40+10*Math.sin(t*3));
        c.lineTo(6,0);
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
            const volume = .9 * musicLevel;
            gain.gain.setValueAtTime(0, start).linearRampToValueAtTime(volume, start+.3)
                .setValueAtTime(volume, start+lengthSeconds-.75).linearRampToValueAtTime(0, start+lengthSeconds);
            source.onended = () => { if (recorder.state !== 'inactive') recorder.stop(); };
            source.start(start, props.offset, lengthSeconds);
            function tick() {
                const t = audio.currentTime - start;
                paint(canvas, base, t, props.rows.length);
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
            paint(preview.current!, card, 0, props.rows.length);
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
