import type { VoicePresenceInfo } from '../contexts/VoiceContext';
import { getFullUrl } from './avatar';
import { toProxiedMedia } from './mediaProxy';
import { drawPresenceCard, presenceCardSignature, PresenceCardHit } from './presenceCard';
import { ROOM_HALF, getPlaybackContext, registerPanner, unregisterPanner, removeSource, setSourcePosition } from './spatialAudio';

export type WallItem =
    | { key: string; presence: VoicePresenceInfo }
    | { key: string; video: MediaStreamTrack | string; audio?: MediaStreamTrack; userId?: string };

// Keep occupied walls stable. Only move a tile if another wall has become free.
export function arrangeWalls(keys: string[], previous: Map<string, number>) {
    const walls: string[][] = [[], [], [], []];
    const shortest = () => walls.reduce((a, b) => a.length <= b.length ? a : b);
    for (const key of keys) {
        const index = previous.get(key);
        if (index !== undefined) walls[index].push(key);
    }
    for (const key of keys) if (!previous.has(key)) shortest().push(key);
    for (;;) {
        const from = walls.reduce((a, b) => a.length >= b.length ? a : b);
        const to = shortest();
        if (from.length - to.length <= 1) break;
        to.push(from.pop()!);
    }
    return walls;
}

export function createRoomWalls(THREE: any, scene: any, height: number, changeVolume: (id: string, value: number) => void) {
    let volumes = new Map<string, number>();
    let hideVolume: (() => void) | undefined;
    function createPanel(item: WallItem) {
        const group = new THREE.Group();
        const material = new THREE.MeshBasicMaterial();
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 9 / 16), material);
        const frame = new THREE.Mesh(new THREE.PlaneGeometry(1.028, 9 / 16 + .028),
            new THREE.MeshBasicMaterial({ color: 0x191c2e }));
        frame.position.z = -.003;
        group.add(frame, mesh);
        scene.add(group);

        const presence = 'presence' in item ? item.presence : null;
        const source = presence?.sessionId ?? '__wall__' + item.key;
        let hits: PresenceCardHit[] = [];
        let signature = '';
        let latest = presence;
        const images: Record<string, HTMLImageElement> = {};
        const pending = new Map<string, HTMLImageElement>();
        const urls = new Map<string, string>();
        let video: HTMLVideoElement | undefined;
        const nodes: AudioNode[] = [];
        let gain: GainNode | undefined;
        const owner = 'video' in item ? item.userId : undefined;
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = '0';
        slider.max = '1';
        slider.step = '0.01';
        slider.setAttribute('aria-label', 'Громкость демонстрации');
        const volume = document.createElement('label');
        volume.className = 'room3d-volume';
        const percent = document.createElement('span');
        volume.append('Звук', slider, percent);
        function setVolume(value: number) {
            if (!gain) return;
            gain.gain.setTargetAtTime(value, gain.context.currentTime, .015);
            slider.value = String(value);
            percent.textContent = Math.round(value * 100) + '%';
        }
        slider.oninput = () => {
            setVolume(slider.valueAsNumber);
            if (owner) changeVolume(owner, slider.valueAsNumber);
        };
        function showVolume(x: number, y: number) {
            if (!gain) return;
            hideVolume?.();
            document.body.append(volume);
            volume.style.left = Math.max(4, Math.min(x, innerWidth - volume.offsetWidth - 8)) + 'px';
            volume.style.top = Math.max(4, Math.min(y, innerHeight - volume.offsetHeight - 8)) + 'px';
            const outside = (e: PointerEvent) => { if (!volume.contains(e.target as Node)) hideVolume?.(); };
            const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') hideVolume?.(); };
            document.addEventListener('pointerdown', outside, true);
            window.addEventListener('keydown', escape);
            hideVolume = () => {
                document.removeEventListener('pointerdown', outside, true);
                window.removeEventListener('keydown', escape);
                volume.remove();
                volume.removeAttribute('style');
                hideVolume = undefined;
            };
        }

        function draw() {
            if (!latest) return;
            const card = drawPresenceCard(latest, images);
            if (!card) return;
            hits = card.hits;
            if (material.map) {
                material.map.image = card.canvas;
                material.map.needsUpdate = true;
            } else {
                material.map = new THREE.CanvasTexture(card.canvas);
                material.map.colorSpace = THREE.SRGBColorSpace;
                material.needsUpdate = true;
            }
        }

        function update(p: VoicePresenceInfo) {
            latest = p;
            const sig = presenceCardSignature(p);
            if (sig === signature) return;
            signature = sig;
            const bg = p.background?.type === 'image' ? getFullUrl(p.background.url) : null;
            for (const [key, url] of Object.entries({ bg, avatar: getFullUrl(p.avatar) })) {
                if (urls.get(key) === (url || '')) continue;
                urls.set(key, url || '');
                delete images[key];
                pending.delete(key);
                if (!url) continue;
                const image = new Image();
                pending.set(key, image);
                image.crossOrigin = 'anonymous';
                image.onload = () => {
                    if (pending.get(key) !== image) return;
                    pending.delete(key);
                    images[key] = image;
                    draw();
                };
                image.src = toProxiedMedia(url);
            }
            draw();
        }

        if ('video' in item) {
            video = document.createElement('video');
            video.muted = true;
            video.playsInline = true;
            if (typeof item.video === 'string') {
                video.crossOrigin = 'anonymous';
                video.loop = true;
                video.src = item.video;
            } else video.srcObject = new MediaStream([item.video]);
            video.play().catch(() => {});
            material.map = new THREE.VideoTexture(video);
            material.map.colorSpace = THREE.SRGBColorSpace;
            if (item.audio) {
                try {
                    const ctx = getPlaybackContext();
                    const src = ctx.createMediaStreamSource(new MediaStream([item.audio]));
                    const panner = ctx.createPanner();
                    gain = ctx.createGain();
                    gain.gain.value = volumes.get(owner!) ?? 1;
                    setVolume(gain.gain.value);
                    nodes.push(src, panner, gain);
                    src.connect(panner);
                    panner.connect(gain);
                    gain.connect(ctx.destination);
                    registerPanner(source, panner);
                } catch (error) { console.warn('Room screen audio', error); }
            }
        }

        function place(wall: number, index: number, count: number) {
            const columns = Math.ceil(Math.sqrt(count * 2));
            const rows = Math.ceil(count / columns);
            const width = Math.min(9, (ROOM_HALF * 2 - 1) / Math.min(columns, count), (height - .8) * 16 / 9 / rows) * .94;
            const row = Math.floor(index / columns);
            const length = Math.min(columns, count - row * columns);
            const offset = (index % columns - (length - 1) / 2) * width * 1.06;
            const angle = -wall * Math.PI / 2;
            group.rotation.y = angle;
            group.scale.setScalar(width);
            group.position.set(offset, height / 2 + ((rows - 1) / 2 - row) * width * .62, .12 - ROOM_HALF);
            group.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
            if (presence || nodes.length) setSourcePosition(source, group.position.x, group.position.z);
        }

        let closeViewer: (() => void) | undefined;
        function expand() {
            if (!video || !item.key.startsWith('screen:') || closeViewer) return;
            hideVolume?.();
            // Reuse the muted texture element. Spatial audio stays in the room.
            const player = video;
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            dialog.className = 'room3d-screen-viewer';
            dialog.setAttribute('aria-label', 'Демонстрация экрана');
            const back = document.createElement('button');
            back.type = 'button';
            back.textContent = 'В комнату · Esc';
            const close = () => {
                if (!closeViewer) return;
                closeViewer = undefined;
                document.removeEventListener('fullscreenchange', onFullscreen);
                window.removeEventListener('keydown', onKey, true);
                player.removeEventListener('dblclick', close);
                if (document.fullscreenElement === dialog) document.exitFullscreen().catch(() => {});
                player.remove();
                dialog.remove();
            };
            const onKey = (event: KeyboardEvent) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                close();
            };
            const onFullscreen = () => {
                if (document.fullscreenElement !== dialog) close();
            };
            closeViewer = close;
            back.onclick = close;
            player.addEventListener('dblclick', close);
            window.addEventListener('keydown', onKey, true);
            document.body.append(dialog);
            dialog.append(player, back);
            if (gain) dialog.append(volume);
            back.focus();
            // Embedded clients without fullscreen support keep the viewport overlay.
            if (dialog.requestFullscreen && document.fullscreenEnabled) {
                document.addEventListener('fullscreenchange', onFullscreen);
                dialog.requestFullscreen().catch(() => document.removeEventListener('fullscreenchange', onFullscreen));
            }
        }

        function dispose() {
            if (volume.parentElement === document.body) hideVolume?.();
            closeViewer?.();
            pending.clear();
            if (nodes.length) unregisterPanner(source);
            if (presence || nodes.length) removeSource(source);
            nodes.forEach(node => node.disconnect());
            material.map?.dispose();
            if (video) {
                video.pause();
                video.srcObject = null;
                video.removeAttribute('src');
                video.load();
            }
            scene.remove(group);
            for (const plane of [mesh, frame]) {
                plane.geometry.dispose();
                plane.material.dispose();
            }
        }
        return { item, mesh, update, place, dispose, expand, showVolume, setVolume, owner, get presence() { return latest; }, get hits() { return hits; } };
    }

    const panels = new Map<string, ReturnType<typeof createPanel>>();
    const previous = new Map<string, number>();
    function sync(items: WallItem[]) {
        const next = new Map(items.map(item => [item.key, item]));
        for (const [key, panel] of panels) {
            const item = next.get(key);
            if (!item || ('video' in item && ('presence' in panel.item ||
                item.video !== panel.item.video || item.audio !== panel.item.audio))) {
                panel.dispose();
                panels.delete(key);
            }
        }
        for (const item of items) {
            if (!panels.has(item.key)) panels.set(item.key, createPanel(item));
            if ('presence' in item) panels.get(item.key)!.update(item.presence);
        }
        const walls = arrangeWalls([...next.keys()], previous);
        previous.clear();
        walls.forEach((keys, wall) => keys.forEach((key, index) => {
            previous.set(key, wall);
            panels.get(key)!.place(wall, index, keys.length);
        }));
    }
    function intersect(ray: any) {
        const list = [...panels.values()];
        const hit = ray.intersectObjects(list.map(p => p.mesh), false)[0];
        if (!hit?.uv) return;
        const panel = list.find(p => p.mesh === hit.object);
        if (panel) return { panel, hit };
    }
    function pick(ray: any) {
        const result = intersect(ray);
        if (!result?.panel.presence) return;
        return { presence: result.panel.presence, hits: result.panel.hits, uv: result.hit.uv };
    }
    function expandScreen(ray: any, avatarDistance: number) {
        const result = intersect(ray);
        if (!result || result.hit.distance >= avatarDistance || !result.panel.item.key.startsWith('screen:')) return false;
        result.panel.expand();
        return true;
    }
    function syncVolumes(next: Map<string, number>) {
        volumes = next;
        panels.forEach(panel => {
            if (panel.owner) panel.setVolume(next.get(panel.owner) ?? 1);
        });
    }
    return { sync, pick, expandScreen, syncVolumes,
        showVolume: (ray: any, x: number, y: number) => intersect(ray)?.panel.showVolume(x, y) };
}
