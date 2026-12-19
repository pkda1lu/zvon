import { createInterior, ROOM_HEIGHT } from '../utils/roomInterior';
import { avoidTables, loadRoomModels, RoomAvatar } from '../utils/roomModels';
import { GlassSurface } from './LiquidGlass';
import React, { useEffect, useRef, useCallback, useState, useMemo } from 'react';
import { useVoice, useVoiceLevels } from '../contexts/VoiceContext';
import { useSocket } from '../contexts/SocketContext';
import { useAuth } from '../contexts/AuthContext';
import { setSourcePosition, setListenerPose, removeSource, resetSpatialAudio, setRoomActive, resumePlayback, ROOM_HALF } from '../utils/spatialAudio';
import { Channel, Server, User } from '../types';
import PresenceTile from './PresenceTile';
import { isYouTubeUrl } from '../utils/mediaProxy';
import { CARD_W, CARD_H } from '../utils/presenceCard';
import { createRoomWalls, WallItem } from '../utils/roomWalls';
import { CubeIcon, ChatIcon } from './Icons';
import './panel-hero.css';
import './VoiceChannelView.css';
import './Room3DView.css';

interface Room3DViewProps {
    channel: Channel;
    server: Server;
    onUserClick: (userId: string, event?: React.MouseEvent) => void;
    isMobile?: boolean;
    onToggleChat?: () => void;
}

// Стабильный цвет аватарки по userId — чтобы у каждого участника был свой
// узнаваемый оттенок капсулы без обращения к серверу за «профильным» цветом.
const colorForUser = (userId: string): number => {
    let hash = 0;
    for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
    const hue = hash % 360;
    // HSL -> приблизительный hex через встроенную конверсию three на этапе создания материала не нужен —
    // считаем вручную простую HSL->RGB, чтобы не тянуть THREE.Color на этапе модуля.
    const h = hue / 360, s = 0.65, l = 0.55;
    const hue2rgb = (p: number, q: number, t: number) => {
        if (t < 0) t += 1; if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const r = Math.round(hue2rgb(p, q, h + 1 / 3) * 255);
    const g = Math.round(hue2rgb(p, q, h) * 255);
    const b = Math.round(hue2rgb(p, q, h - 1 / 3) * 255);
    return (r << 16) | (g << 8) | b;
};

type RoomPosition = { x: number; z: number; seat?: number; sprint?: boolean; avatar?: RoomAvatar };

function savedAvatar(id: string): RoomAvatar {
    try { return localStorage.getItem('room-avatar:' + id) === 'female' ? 'female' : 'male'; }
    catch { return 'male'; }
}
const AVATAR_TARGET_HEIGHT = 1.7;

const Room3DView: React.FC<Room3DViewProps> = ({ channel, server, onUserClick, onToggleChat }) => {
    const { user: currentUser } = useAuth();
    const { socket } = useSocket();

    /**
     * Пока открыта комната — аудиослой пропускает голос через панорамирование.
     * Вне комнаты узел из цепочки убирается: HRTF стоит дорого, а без координат
     * бесполезен (см. utils/spatialAudio).
     *
     * Отдельным эффектом, а не внутри инициализации сцены: там инициализация
     * асинхронная и может оборваться, а флаг обязан выключаться всегда.
     */
    useEffect(() => {
        setRoomActive(true);
        return () => { setRoomActive(false); };
    }, []);
    const {
        isConnected, activeChannelId, joinChannel, connectedUsers,
        screenStream, isScreenSharing, remoteScreenStreams, screenVolumes, setScreenVolume,
        voicePresences, presenceVideoStreams, sendPresenceControl, presenceVolumes, setPresenceVolume,
    } = useVoice();

    const [seatBusy, setSeatBusy] = useState(false);
    const [outfit, setOutfit] = useState<RoomAvatar | null>(null);
    const previewCanvas = useRef<HTMLCanvasElement>(null);
    const fittingRoom = useRef<HTMLDialogElement>(null);
    const volumeChange = useRef(setScreenVolume);
    volumeChange.current = setScreenVolume;
    const [expanded, setExpanded] = useState<string | null>(null);
    const isConnectedToThisRoom = isConnected && activeChannelId === channel._id;
    const broadcasts = useMemo(() => Array.from(voicePresences.values()).filter(
        p => isConnectedToThisRoom && p.channelId === 'channel-' + channel._id
    ), [voicePresences, channel._id, isConnectedToThisRoom]);
    const selected = broadcasts.find(p => p.sessionId === expanded);
    useEffect(() => {
        if (!selected) setExpanded(null);
    }, [selected]);
    useEffect(() => {
        if (!expanded) return;
        const close = () => setExpanded(null);
        const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
        window.addEventListener('keydown', escape);
        window.addEventListener('zvon-open-miniapp', close);
        return () => {
            window.removeEventListener('keydown', escape);
            window.removeEventListener('zvon-open-miniapp', close);
        };
    }, [expanded]);

    const wallContent = useMemo(() => {
        const items: WallItem[] = [];
        const live = (track: MediaStreamTrack) => track.readyState === 'live';
        const addScreen = (id: string, stream: MediaStream, own: boolean) => {
            const video = stream.getVideoTracks().find(live);
            if (video) items.push({ key: 'screen:' + id, userId: id, video, audio: own ? undefined : stream.getAudioTracks().find(live) });
        };
        remoteScreenStreams.forEach((stream, id) => {
            if (id !== currentUser?._id) addScreen(id, stream, false);
        });
        if (isScreenSharing && screenStream && currentUser) addScreen(currentUser._id, screenStream, true);
        for (const presence of broadcasts) items.push({ key: 'card:' + presence.sessionId, presence });
        for (const p of broadcasts) {
            const track = presenceVideoStreams.get(p.sessionId)?.getVideoTracks().find(live);
            const url = p.background?.type === 'video' ? p.background.url : null;
            const video = track || (url && !isYouTubeUrl(url) ? url : null);
            if (video) items.push({ key: 'clip:' + p.sessionId, video });
        }
        return items;
    }, [remoteScreenStreams, isScreenSharing, screenStream, currentUser?._id, broadcasts, presenceVideoStreams]);

    const { speakingUsers } = useVoiceLevels();

    const mountRef = useRef<HTMLDivElement>(null);


    // Всё изменяемое трёхмерное состояние держим в рефах — сцена живёт вне
    // React-рендеров, обновляется через requestAnimationFrame.
    const sceneRef = useRef<any>(null);

    // Куда слать нажатия с кнопок эфира и чем их слать.
    //
    // Через ref, а не через замыкание сцены: сцена собирается один раз при
    // входе в комнату, а presence и колбэк из контекста меняются. Замыкание
    // застряло бы на первом значении, и кнопки перестали бы работать после
    // первой же смены мини-аппки.

    const onPresenceControlRef = useRef<typeof sendPresenceControl | null>(null);
    onPresenceControlRef.current = sendPresenceControl;
    // three.js (и GLB-модель) грузится и инициализируется асинхронно. Пока флаг
    // не взведён, sceneRef.current === null, и эффект синхронизации участников
    // не может ничего добавить. Флаг заставляет этот эффект перезапуститься ровно
    // тогда, когда сцена готова, — иначе уже присутствующие в комнате участники
    // (загруженные в connectedUsers ДО инициализации сцены) не отрисуются.
    const [sceneReady, setSceneReady] = useState(false);

    // onUserClick меняет identity почти на каждый рендер Main — держим актуальную
    // ссылку в рефе, чтобы не пересоздавать всю 3D-сцену из-за этого.
    const onUserClickRef = useRef(onUserClick);
    useEffect(() => { onUserClickRef.current = onUserClick; }, [onUserClick]);

    const getDisplayName = useCallback((u: User) => {
        const member = server.members.find(m => {
            const mId = typeof m.user === 'string' ? m.user : m.user?._id;
            return String(mId) === String(u._id);
        });
        return member?.nickname || u.username;
    }, [server.members]);

    // --- Инициализация three.js-сцены (один раз на подключение к комнате) ---
    useEffect(() => {
        if (!isConnectedToThisRoom || !mountRef.current || !currentUser) return;
        let disposed = false;
        let cleanupFn = () => {};

        (async () => {
            // @ts-ignore — типов three в проекте нет (см. Landing3D), импортируем как any
            const THREE: any = await import('three');
            // @ts-ignore — тот же повод: подмодули three/examples не типизированы
            const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
            // @ts-ignore — тот же повод: подмодули three/examples не типизированы
            const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
            const el = mountRef.current;
            if (disposed || !el) return;

            const W = el.clientWidth || 800;
            const H = el.clientHeight || 600;

            const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
            renderer.setSize(W, H);
            renderer.setClearColor(0x0a0a12, 1);
            el.appendChild(renderer.domElement);

            const scene = new THREE.Scene();

            const camera = new THREE.PerspectiveCamera(55, W / H, 0.1, 100);
            camera.position.set(0, 3.35, 8.5);

            const controls = new OrbitControls(camera, renderer.domElement);
            controls.enableDamping = true;
            controls.dampingFactor = 0.08;
            controls.maxPolarAngle = Math.PI / 2.05;
            controls.minDistance = 3;
            controls.maxDistance = 20;
            controls.target.set(0, 1.15, 0);

            const interior = createInterior(THREE, scene, renderer, import.meta.env.BASE_URL + 'models/room/materials/');
            const { floor } = interior;
            const walls = createRoomWalls(THREE, scene, ROOM_HEIGHT, (id, value) => volumeChange.current(id, value));

            const models = await loadRoomModels(THREE, new GLTFLoader(), scene, import.meta.env.BASE_URL + 'models/room/');
            if (disposed) { interior.dispose(); models.dispose(); renderer.dispose(); renderer.domElement.remove(); controls.dispose(); return; }

            const avatarGroups = new Map<string, { group: any; hitBox: any; ring: any; target: RoomPosition;
                animate: ReturnType<typeof models.avatar> }>();
            // Снимок комнаты может прийти до создания аватарки.
            const pendingPositions = new Map<string, RoomPosition>();
            const choices = new Map<string, RoomAvatar>();
            const selfId = String(currentUser._id);
            choices.set(selfId, savedAvatar(selfId));
            const choose = (userId: string, avatar: RoomAvatar) => {
                if (choices.get(userId) === avatar) return;
                choices.set(userId, avatar);
                const entry = avatarGroups.get(userId);
                if (!entry) return;
                entry.animate?.release();
                entry.animate = models.avatar(avatar, entry.group);
            };
            const publishChoice = () => socket?.emit('room-avatar-change', {
                channelId: channel._id, avatar: choices.get(selfId),
            });
            const saveChoice = (avatar: RoomAvatar) => {
                choose(selfId, avatar);
                try { localStorage.setItem('room-avatar:' + selfId, avatar); } catch { /* session only */ }
                publishChoice();
            };

            const makeNameSprite = (text: string, yPos: number) => {
                const canvas = document.createElement('canvas');
                const W = 384, H = 80;
                canvas.width = W; canvas.height = H;
                const ctx = canvas.getContext('2d')!;
                const maxTextWidth = W - 32; // отступы по 16px с каждой стороны

                // Подбираем размер шрифта так, чтобы длинный ник не вылезал
                // за пределы холста (раньше он просто обрезался краем canvas).
                let fontSize = 34;
                const minFontSize = 16;
                let displayText = text;
                while (fontSize > minFontSize) {
                    ctx.font = `600 ${fontSize}px sans-serif`;
                    if (ctx.measureText(displayText).width <= maxTextWidth) break;
                    fontSize -= 2;
                }
                ctx.font = `600 ${fontSize}px sans-serif`;
                // Если даже на минимальном шрифте не влезает — обрезаем с многоточием.
                if (ctx.measureText(displayText).width > maxTextWidth) {
                    while (displayText.length > 1 && ctx.measureText(displayText + '…').width > maxTextWidth) {
                        displayText = displayText.slice(0, -1);
                    }
                    displayText += '…';
                }

                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = 'rgba(0,0,0,0.55)';
                const bgWidth = Math.min(W - 8, ctx.measureText(displayText).width + 32);
                ctx.beginPath();
                const bgX = (W - bgWidth) / 2;
                (ctx as any).roundRect ? (ctx as any).roundRect(bgX, H / 2 - 24, bgWidth, 48, 16) : ctx.rect(bgX, H / 2 - 24, bgWidth, 48);
                ctx.fill();
                ctx.fillStyle = '#ffffff';
                ctx.fillText(displayText, W / 2, H / 2);
                const tex = new THREE.CanvasTexture(canvas);
                const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
                const sprite = new THREE.Sprite(mat);
                sprite.scale.set(1.6 * (W / 256), 0.4 * (H / 64), 1);
                sprite.position.set(0, yPos, 0);
                return sprite;
            };

            const addAvatar = (userId: string, name: string, isMe: boolean, startX: number, startZ: number) => {
                if (avatarGroups.has(userId)) return;
                const group = new THREE.Group();

                group.position.set(startX, 0, startZ);
                const animate = models.avatar(choices.get(userId) ?? 'male', group);
                if (!animate) {
                    // Фолбэк, если модель не загрузилась — старая капсула-заглушка.
                    const bodyGeo = new THREE.CapsuleGeometry(0.4, 0.7, 4, 12);
                    const bodyMat = new THREE.MeshStandardMaterial({ color: colorForUser(userId), roughness: 0.45, metalness: 0.15 });
                    const body = new THREE.Mesh(bodyGeo, bodyMat);
                    body.position.y = 0.75;
                    group.add(body);
                }

                // Невидимый хитбокс на весь рост — по нему кликаем/тащим, вместо
                // раскастинга по сложной геометрии модели (быстрее и надёжнее).
                const hitGeo = new THREE.CylinderGeometry(0.45, 0.45, AVATAR_TARGET_HEIGHT, 8);
                const hitMat = new THREE.MeshBasicMaterial({ visible: false });
                const hitBox = new THREE.Mesh(hitGeo, hitMat);
                hitBox.position.y = AVATAR_TARGET_HEIGHT / 2;
                hitBox.userData.userId = userId;
                group.add(hitBox);

                // Цветное кольцо у ног — единственный «идентификатор» пользователя,
                // раз визуально модель у всех одна и та же; заодно светится при разговоре.
                const ringGeo = new THREE.RingGeometry(0.42, 0.55, 32);
                const ringMat = new THREE.MeshStandardMaterial({
                    color: colorForUser(userId),
                    emissive: 0x000000,
                    transparent: true,
                    opacity: 0.9,
                    side: THREE.DoubleSide,
                });
                const ring = new THREE.Mesh(ringGeo, ringMat);
                ring.rotation.x = -Math.PI / 2;
                ring.position.y = 0.02;
                group.add(ring);

                group.add(makeNameSprite(name + (isMe ? ' (вы)' : ''), AVATAR_TARGET_HEIGHT + 0.64));
                scene.add(group);
                avatarGroups.set(userId, { group, hitBox, ring, animate, target: { x: startX, z: startZ } });
                // Если для этого пользователя уже пришла позиция с сервера — ставим его туда.
                const pend = pendingPositions.get(String(userId));
                if (pend) {
                    const a = avatarGroups.get(userId)!;
                    a.target = pend;
                    a.group.position.set(pend.x, 0, pend.z);
                    pendingPositions.delete(String(userId));
                }
            };
            const removeAvatar = (userId: string) => {
                const a = avatarGroups.get(userId);
                if (!a) return;
                a.animate?.release();
                scene.remove(a.group);
                avatarGroups.delete(userId);
                // Иначе координаты ушедшего останутся в хранилище и применятся
                // к следующему, кто получит тот же узел панорамирования.
                removeSource(userId);
            };
            const setAvatarTarget = (userId: string, position: RoomPosition) => {
                const a = avatarGroups.get(userId);
                if (a) a.target = position;
                else pendingPositions.set(String(userId), position);
            };

            // Своя аватарка — сразу в центре (реальную позицию подтвердит сервер
            // почти мгновенно через 'room-position-update').
            addAvatar(String(currentUser._id), getDisplayName(currentUser as any), true, 0, 0);

            // --- Драг своей аватарки мышью по полу ---
            const raycaster = new THREE.Raycaster();
            const pointerNdc = new THREE.Vector2();
            let dragging = false;
            let lastEmit = 0;

            const toNdc = (clientX: number, clientY: number) => {
                const rect = renderer.domElement.getBoundingClientRect();
                pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
                pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
            };

            let sprint = false;
            const emitPosition = (x: number, z: number, force = false, seat?: number) => {
                const now = performance.now();
                if (!force && now - lastEmit < 80) return;
                lastEmit = now;
                socket?.emit('room-position-update', { channelId: channel._id, x, z, seat, sprint });
            };

            let volumeTimer = 0;
            let seatTimer = 0;
            let cardPress: { x: number; y: number; id?: string } | null = null;
            const onPointerDown = (e: PointerEvent) => {
                cardPress = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
                toNdc(e.clientX, e.clientY);
                raycaster.setFromCamera(pointerNdc, camera);
                const avatarHit = raycaster.intersectObjects(Array.from(avatarGroups.values(), a => a.hitBox), false)[0];
                if (avatarHit || models.pickSeat(raycaster)) {
                    cardPress = null;
                    if (avatarHit?.object.userData.userId === String(currentUser._id)) startDrag(e);
                    return;
                }
                const panel = walls.pick(raycaster);
                if (panel && e.button === 0) {
                    cardPress = { x: e.clientX, y: e.clientY, id: panel.presence.sessionId };
                    return;
                }
                startDrag(e);
            };
            const onCardClick = (e: MouseEvent) => {
                const press = cardPress;
                cardPress = null;
                if (!press || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5) return;
                toNdc(e.clientX, e.clientY);
                raycaster.setFromCamera(pointerNdc, camera);

                if (!press.id) {
                    const ray = new THREE.Raycaster();
                    ray.setFromCamera(pointerNdc, camera);
                    window.clearTimeout(volumeTimer);
                    volumeTimer = window.setTimeout(() => walls.showVolume(ray, e.clientX, e.clientY), 280);
                    return;
                }
                const card = walls.pick(raycaster);
                if (card && card.presence.sessionId === press.id) {
                    const cx = card.uv.x * CARD_W;
                    const cy = (1 - card.uv.y) * CARD_H;
                    const hit = card.hits.find(h => cx >= h.x && cx <= h.x + h.w && cy >= h.y && cy <= h.y + h.h);
                    const { channelId, sessionId } = card.presence;
                    if (hit) {
                        const value = hit.kind === 'slider'
                            ? (hit.min ?? 0) + ((cx - hit.x) / hit.w) * ((hit.max ?? 100) - (hit.min ?? 0))
                            : undefined;
                        onPresenceControlRef.current?.(channelId, sessionId, hit.id, value);
                    } else setExpanded(sessionId);
                }
            };
            const startDrag = (e: PointerEvent) => {
                const mine = avatarGroups.get(String(currentUser._id));
                if (!mine) return;
                const hits = raycaster.intersectObject(mine.hitBox, false);
                if (hits.length > 0) {
                    dragging = true;
                    controls.enabled = false;
                }
            };
            const onPointerMove = (e: PointerEvent) => {
                if (!dragging) return;
                toNdc(e.clientX, e.clientY);
                raycaster.setFromCamera(pointerNdc, camera);
                const hits = raycaster.intersectObject(floor, false);
                if (hits.length === 0) return;
                const p = hits[0].point;
                const { x, z } = avoidTables(Math.max(-BOUND, Math.min(BOUND, p.x)), Math.max(-BOUND, Math.min(BOUND, p.z)));
                setAvatarTarget(String(currentUser._id), { x, z });
                const mine = avatarGroups.get(String(currentUser._id));
                if (mine) mine.group.position.set(x, 0, z);
                emitPosition(x, z);
            };
            const onPointerUp = () => {
                if (!dragging) return;
                dragging = false;
                controls.enabled = true;
                const mine = avatarGroups.get(String(currentUser._id));
                if (mine && mine.target.seat === undefined) emitPosition(mine.group.position.x, mine.group.position.z, true);
            };

            // ===== Ходьба на WASD / стрелках =====
            // Перетаскивание мышью оставлено: им удобно быстро переставить себя
            // в дальний угол. Клавиатура нужна для другого — идти неспеша и
            // слышать, как меняется звук. Ради этого всё и затевалось.
            const pressed = new Set<string>();
            const MOVE_SPEED = 4.2;          // единиц комнаты в секунду
            const BOUND = ROOM_HALF - 0.5;   // не даём выйти сквозь стены

            // Игнорируем клавиши, когда человек печатает в чате рядом с комнатой.
            const typingInInput = () => {
                const el = document.activeElement as HTMLElement | null;
                if (!el) return false;
                const tag = el.tagName;
                return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
            };

            const MOVE_KEYS: Record<string, [number, number]> = {
                KeyW: [0, 1], ArrowUp: [0, 1],
                KeyS: [0, -1], ArrowDown: [0, -1],
                KeyA: [-1, 0], ArrowLeft: [-1, 0],
                KeyD: [1, 0], ArrowRight: [1, 0],
            };

            const onKeyDown = (e: KeyboardEvent) => {
                if (fittingRoom.current?.open) return;
                if (e.key === 'Shift') sprint = true;
                if (!MOVE_KEYS[e.code] || typingInInput()) return;
                // Стрелки иначе прокручивают страницу под сценой.
                e.preventDefault();
                pressed.add(e.code);
            };
            const onKeyUp = (e: KeyboardEvent) => {
                if (e.key === 'Shift') sprint = false;
                if (pressed.delete(e.code) && !pressed.size) {
                    const mine = avatarGroups.get(String(currentUser._id));
                    if (mine && mine.target.seat === undefined) emitPosition(mine.target.x, mine.target.z, true);
                }
            };
            const onBlurKeys = () => { pressed.clear(); sprint = false; };

            window.addEventListener('keydown', onKeyDown);
            window.addEventListener('keyup', onKeyUp);
            window.addEventListener('blur', onBlurKeys);

            const moveDir = new THREE.Vector3();
            const camFlat = new THREE.Vector3();
            const rightFlat = new THREE.Vector3();
            const UP = new THREE.Vector3(0, 1, 0);

            /** Шаг ходьбы за кадр. dt — секунды, чтобы скорость не зависела от fps. */
            const stepMovement = (dt: number) => {
                if (dragging || pressed.size === 0) return false;
                const mine = avatarGroups.get(String(currentUser._id));
                if (!mine) return false;

                let fwd = 0, side = 0;
                pressed.forEach(code => {
                    const d = MOVE_KEYS[code];
                    if (d) { side += d[0]; fwd += d[1]; }
                });
                if (fwd === 0 && side === 0) return false;

                // Направление — относительно камеры: "вперёд" это туда, куда
                // смотрит игрок, а не фиксированная сторона комнаты.
                camera.getWorldDirection(camFlat);
                camFlat.y = 0;
                if (camFlat.lengthSq() < 1e-6) return false;
                camFlat.normalize();
                rightFlat.copy(camFlat).cross(UP).normalize();

                moveDir.set(0, 0, 0)
                    .addScaledVector(camFlat, fwd)
                    .addScaledVector(rightFlat, side);
                if (moveDir.lengthSq() < 1e-6) return false;
                // Нормализуем, иначе по диагонали шли бы в 1.4 раза быстрее.
                moveDir.normalize();

                const step = MOVE_SPEED * dt * (sprint ? 1.65 : 1);
                const { x: nx, z: nz } = avoidTables(
                    Math.max(-BOUND, Math.min(BOUND, mine.group.position.x + moveDir.x * step)),
                    Math.max(-BOUND, Math.min(BOUND, mine.group.position.z + moveDir.z * step)));

                mine.group.position.x = nx;
                mine.group.position.z = nz;
                const stoodUp = mine.target.seat !== undefined;
                mine.target = { x: nx, z: nz, sprint };

                // Разворачиваем фигуру по направлению шага — так видно, куда идёт.
                mine.group.rotation.y = Math.atan2(moveDir.x, moveDir.z);

                emitPosition(nx, nz, stoodUp);
                return true;
            };

            // Двойной клик по чужой аватарке — открыть профиль пользователя.
            const onDblClick = (e: MouseEvent) => {
                toNdc(e.clientX, e.clientY);
                raycaster.setFromCamera(pointerNdc, camera);
                const hitBoxes = Array.from(avatarGroups.values()).map(a => a.hitBox);
                const hits = raycaster.intersectObjects(hitBoxes, false);
                window.clearTimeout(volumeTimer);
                const chair = models.pickSeat(raycaster);
                const distance = hits[0]?.distance ?? Infinity;
                if (chair && chair.distance < distance) {
                    emitPosition(chair.x, chair.z, true, chair.index);
                    return;
                }
                if (walls.expandScreen(raycaster, distance)) return;
                if (hits.length === 0) return;
                const userId = hits[0].object.userData.userId;
                if (userId && userId !== String(currentUser._id)) onUserClickRef.current(userId);
            };

            renderer.domElement.addEventListener('pointerdown', onPointerDown);
            renderer.domElement.addEventListener('click', onCardClick);
            renderer.domElement.addEventListener('dblclick', onDblClick);
            window.addEventListener('pointermove', onPointerMove);
            window.addEventListener('pointerup', onPointerUp);

            // --- Сокет-синхронизация позиций и состава участников ---
            const busy = () => {
                setSeatBusy(true);
                window.clearTimeout(seatTimer);
                seatTimer = window.setTimeout(() => setSeatBusy(false), 2200);
            };
            socket?.on('room-seat-busy', busy);
            const onSnapshot = (data: { channelId: string; positions: Array<RoomPosition & { userId: string }> }) => {
                if (data.channelId !== channel._id) return;
                // setAvatarTarget сам буферизует позицию, если аватарка ещё не создана.
                data.positions.forEach(p => {
                    if (p.avatar && p.userId !== selfId) choose(p.userId, p.avatar);
                    setAvatarTarget(p.userId, p);
                });
                publishChoice();
            };
            const avatarChanged = (data: {channelId: string; userId: string; avatar: RoomAvatar}) => {
                if (data.channelId === channel._id) choose(data.userId, data.avatar);
            };
            socket?.on('room-avatar-change', avatarChanged);
            const onPosUpdate = (data: RoomPosition & { channelId: string; userId: string }) => {
                if (data.channelId !== channel._id) return;
                setAvatarTarget(data.userId, data);
            };
            const onPosRemoved = (data: { channelId: string; userId: string }) => {
                if (data.channelId !== channel._id) return;
                choices.delete(data.userId);
                pendingPositions.delete(data.userId);
                removeAvatar(data.userId);
            };
            socket?.on('room-positions-snapshot', onSnapshot);
            socket?.on('room-position-update', onPosUpdate);
            socket?.on('room-position-removed', onPosRemoved);
            // Запрашиваем снапшот СЕЙЧАС: снапшот при входе в voice-канал почти всегда
            // приходит раньше, чем эта сцена (three.js + GLB грузятся асинхронно) успевает
            // подписаться на событие. Без этого запроса мы не видим уже присутствующих.
            socket?.emit('room-request-snapshot', { channelId: channel._id });

            // --- Ресайз под контейнер ---
            const onResize = () => {
                if (!el) return;
                const w = el.clientWidth, h = el.clientHeight;
                camera.aspect = w / h;
                camera.updateProjectionMatrix();
                renderer.setSize(w, h);
            };
            const resizeObserver = new ResizeObserver(onResize);
            resizeObserver.observe(el);

            let raf = 0;
            const myId = String(currentUser._id);

            // Координаты в звук отдаём не каждый кадр: узлы WebAudio и так
            // сглаживают переходы, а 60 обновлений в секунду на каждого
            // участника — лишняя работа без слышимой разницы.
            const SPATIAL_UPDATE_MS = 100;
            let lastSpatialAt = 0;
            const camForward = new THREE.Vector3();

            const publishSpatial = () => {
                avatarGroups.forEach((a, userId) => {
                    if (userId === myId) return;
                    setSourcePosition(userId, a.group.position.x, a.group.position.z);
                });

                const mine = avatarGroups.get(myId);
                if (mine) {
                    // Направление взгляда берём от камеры: именно оно решает,
                    // слева или справа прозвучит собеседник. Проецируем на
                    // плоскость пола — наклон камеры на звук влиять не должен.
                    camera.getWorldDirection(camForward);
                    const len = Math.hypot(camForward.x, camForward.z) || 1;
                    setListenerPose(
                        mine.group.position.x,
                        mine.group.position.z,
                        camForward.x / len,
                        camForward.z / len
                    );
                }
            };

            let lastFrameAt = performance.now();

            const animate = () => {
                raf = requestAnimationFrame(animate);

                const frameNow = performance.now();
                // Ограничиваем шаг: после сворачивания окна dt может оказаться
                // огромным, и аватар "телепортировался" бы через всю комнату.
                const dt = Math.min((frameNow - lastFrameAt) / 1000, 0.1);
                lastFrameAt = frameNow;

                const walked = stepMovement(dt);

                avatarGroups.forEach((a) => {
                    a.group.position.x += (a.target.x - a.group.position.x) * 0.18;
                    a.group.position.z += (a.target.z - a.group.position.z) * 0.18;
                    a.animate?.update(dt, a.target.seat, !!a.target.sprint);
                });

                // Камера следует за игроком: цель орбиты держится на аватаре,
                // поэтому вращение мышью крутится вокруг вас, а не вокруг центра
                // комнаты. Смещение камеры сохраняем, иначе шаг "выдёргивал" бы
                // обзор.
                if (walked || avatarGroups.get(String(currentUser._id))?.target.seat !== undefined) {
                    const mine = avatarGroups.get(String(currentUser._id));
                    if (mine) {
                        const dx = mine.group.position.x - controls.target.x;
                        const dz = mine.group.position.z - controls.target.z;
                        controls.target.x += dx;
                        controls.target.z += dz;
                        camera.position.x += dx;
                        camera.position.z += dz;
                    }
                }

                const now = performance.now();
                if (now - lastSpatialAt >= SPATIAL_UPDATE_MS) {
                    lastSpatialAt = now;
                    publishSpatial();
                }

                controls.update();
                renderer.render(scene, camera);
            };
            animate();

            // Не рисуем комнату, пока окно свёрнуто или не в фокусе — иначе
            // сцена продолжает считаться в 60 fps, хотя на неё никто не смотрит.
            let running = true;
            const syncRunning = () => {
                if (disposed) return;
                const idle = document.hidden || !document.hasFocus();
                if (idle && running) {
                    running = false;
                    cancelAnimationFrame(raf);
                } else if (!idle && !running) {
                    running = true;
                    animate();
                }
            };
            document.addEventListener('visibilitychange', syncRunning);
            window.addEventListener('focus', syncRunning);
            window.addEventListener('blur', syncRunning);

            const setWall = walls.sync;
            sceneRef.current = { avatarGroups, addAvatar, removeAvatar, getDisplayName, setWall, syncVolumes: walls.syncVolumes,
                models, saveChoice, currentChoice: () => choices.get(selfId), stopMoving: onBlurKeys };
            setSceneReady(true);

            cleanupFn = () => {
                socket?.off('room-avatar-change', avatarChanged);
                avatarGroups.forEach(a => a.animate?.release());
                socket?.off('room-seat-busy', busy);
                window.clearTimeout(volumeTimer);
                window.clearTimeout(seatTimer);
                models.dispose();
                interior.dispose();
                walls.sync([]);
                cancelAnimationFrame(raf);
                window.removeEventListener('keydown', onKeyDown);
                window.removeEventListener('keyup', onKeyUp);
                window.removeEventListener('blur', onBlurKeys);
                // Выходим из комнаты — позиции не должны пережить её.
                resetSpatialAudio();
                document.removeEventListener('visibilitychange', syncRunning);
                window.removeEventListener('focus', syncRunning);
                window.removeEventListener('blur', syncRunning);
                resizeObserver.disconnect();
                renderer.domElement.removeEventListener('pointerdown', onPointerDown);
                renderer.domElement.removeEventListener('click', onCardClick);
                renderer.domElement.removeEventListener('dblclick', onDblClick);
                window.removeEventListener('pointermove', onPointerMove);
                window.removeEventListener('pointerup', onPointerUp);
                socket?.off('room-positions-snapshot', onSnapshot);
                socket?.off('room-position-update', onPosUpdate);
                socket?.off('room-position-removed', onPosRemoved);
                controls.dispose();
                renderer.dispose();
                if (renderer.domElement.parentElement === el) el.removeChild(renderer.domElement);
                sceneRef.current = null;
                setSceneReady(false);
            };
        })();

        return () => { disposed = true; cleanupFn(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isConnectedToThisRoom, channel._id, currentUser?._id]);

    // --- Эфир на экране комнаты ---
    // Отдельным эффектом от синхронизации участников: смена эфира не должна
    // трогать аватары, и наоборот.
    useEffect(() => {
        const s = sceneRef.current;
        if (!sceneReady || !s?.setWall) return;
        s.setWall(wallContent);
    }, [sceneReady, wallContent]);
    useEffect(() => {
        if (sceneReady) sceneRef.current?.syncVolumes(screenVolumes);
    }, [sceneReady, screenVolumes]);

    useEffect(() => {
        if (!sceneReady || !isConnectedToThisRoom) { setOutfit(null); return; }
        if (!outfit || !previewCanvas.current || !fittingRoom.current) return;
        if (!fittingRoom.current.open) fittingRoom.current.showModal();
        return sceneRef.current?.models.preview(previewCanvas.current, outfit);
    }, [outfit, sceneReady, isConnectedToThisRoom]);

    // --- Синхронизация состава участников (кто в комнате сейчас) со сценой ---
    useEffect(() => {
        const s = sceneRef.current;
        if (!s || !currentUser) return;
        const liveIds = new Set<string>([String(currentUser._id), ...connectedUsers.map(u => String(u._id))]);
        // Добавить недостающих
        connectedUsers.forEach(u => {
            const id = String(u._id);
            if (!s.avatarGroups.has(id)) {
                const angle = Math.random() * Math.PI * 2;
                const r = 2 + Math.random() * 3;
                s.addAvatar(id, s.getDisplayName(u), false, Math.cos(angle) * r, Math.sin(angle) * r);
            }
        });
        // Убрать тех, кто вышел
        (Array.from(s.avatarGroups.keys()) as string[]).forEach((id) => {
            if (!liveIds.has(id)) s.removeAvatar(id);
        });
    }, [connectedUsers, currentUser, sceneReady]);

    // --- Подсветка говорящих ---
    useEffect(() => {
        const s = sceneRef.current;
        if (!s) return;
        s.avatarGroups.forEach((a: any, userId: string) => {
            const talking = speakingUsers.has(userId);
            a.ring.material.emissive.setHex(talking ? 0x00e5ff : 0x000000);
            a.ring.material.emissiveIntensity = talking ? 1.2 : 0;
        });
    }, [speakingUsers, connectedUsers]);

    if (!isConnectedToThisRoom) {
        return (
            <div className="voice-channel-view panel-hero room3d-view">
                <GlassSurface />
                <div className="room3d-join-screen">
                    <div className="room3d-join-icon"><CubeIcon size={48} /></div>
                    <h2>{channel.name}</h2>
                    <p>3D-комната — голосовой канал с пространством, где аватарки участников можно перетаскивать мышью.</p>
                    <button className="room3d-join-btn" onClick={() => joinChannel(channel._id)}>Войти в комнату</button>
                </div>
            </div>
        );
    }

    return (
        <div className="voice-channel-view panel-hero room3d-view">
            <GlassSurface />
            <header className="voice-hdr">
                <div className="hdr-left">
                    <div className="voice-status-indicator inline">
                        <div className="pulse-ring"></div>
                        <div className="status-dot"></div>
                    </div>
                    <h1><CubeIcon size={20} className="room3d-title-icon" /> {channel.name}</h1>
                </div>
                <div className="hdr-right">
                    <div className="channel-topic-tag">WASD · Shift — бег · Двойной клик по стулу — сесть · Клик по экрану — звук</div>
                    <button className="room3d-wardrobe-open" disabled={!sceneReady} onClick={() => {
                        sceneRef.current?.stopMoving();
                        setOutfit(sceneRef.current?.currentChoice() ?? 'male');
                    }}>Раздевалка</button>
                    <div className="channel-status-badge" role="status">{seatBusy ? 'Место занято' : 'Подключено'}</div>
                    {onToggleChat && (
                        <button className="voice-chat-toggle-btn" onClick={onToggleChat} title="Открыть чат">
                            <ChatIcon size={18} />
                        </button>
                    )}
                </div>
            </header>
            <div className="room3d-canvas" ref={mountRef} />
            {outfit && (
                <dialog className="room3d-wardrobe" ref={fittingRoom} aria-label="Раздевалка" onCancel={() => setOutfit(null)}>
                    <header><h2>Раздевалка</h2><button aria-label="Закрыть" onClick={() => setOutfit(null)}>×</button></header>
                    <div className="room3d-fitting">
                        <canvas ref={previewCanvas} aria-label="Предпросмотр персонажа" />
                    </div>
                    <div className="room3d-options">
                        {(['male', 'female'] as const).map(kind => (
                            <button key={kind} aria-pressed={outfit === kind} disabled={!sceneRef.current?.models.available[kind]}
                                onClick={() => setOutfit(kind)}>{kind === 'male' ? 'Мужской' : 'Женский'}</button>
                        ))}
                    </div>
                    <button className="room3d-apply" disabled={!sceneRef.current?.models.available[outfit]}
                        onClick={() => { sceneRef.current?.saveChoice(outfit); setOutfit(null); }}>Выбрать персонажа</button>
                </dialog>
            )}
            {selected && (
                <div className="room3d-broadcast" onClick={() => setExpanded(null)}>
                    <div role="dialog" aria-label="Эфир мини-приложения" onClick={e => e.stopPropagation()}>
                        <button type="button" autoFocus onClick={() => setExpanded(null)}>Закрыть</button>
                        <PresenceTile key={selected.sessionId} presence={selected}
                            videoStream={presenceVideoStreams.get(selected.sessionId)}
                            volume={presenceVolumes.get(selected.sessionId) ?? 1}
                            onVolumeChange={v => setPresenceVolume(selected.sessionId, v)}
                            onControl={(id, value) => sendPresenceControl(selected.channelId, selected.sessionId, id, value)} />
                    </div>
                </div>
            )}
        </div>
    );
};

export default Room3DView;
