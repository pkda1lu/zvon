import { ROOM_HALF } from './spatialAudio';
import { roomTables, roomSeats } from './roomModels';

export const ROOM_HEIGHT = 7;

export function createInterior(T: any, scene: any, renderer: any, base: string) {
    const half = ROOM_HALF, span = half * 2, h = ROOM_HEIGHT;
    const root = new T.Group();
    scene.add(root);
    const textures = new Set<any>();
    const loading = new T.LoadingManager();
    const loader = new T.TextureLoader(loading);
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    function texture(name: string, repeatX: number, repeatY: number) {
        const map = loader.load(base + name + '_1k.jpg');
        map.wrapS = map.wrapT = T.RepeatWrapping;
        map.repeat.set(repeatX, repeatY);
        map.anisotropy = anisotropy;
        if (name.endsWith('_diff')) map.colorSpace = T.SRGBColorSpace;
        textures.add(map);
        return map;
    }

    // Indirect light from recessed strips and sconces in a separate, untiled UV set.
    function bounce(ceiling: boolean) {
        const canvas = document.createElement('canvas');
        const w = canvas.width = 1024, height = canvas.height = ceiling ? w : 256;
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, height);
        ctx.globalCompositeOperation = 'lighter';
        function wash(x: number, y: number, rx: number, ry: number) {
            ctx.save();
            ctx.translate(x, y);
            ctx.scale(rx, ry);
            const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
            glow.addColorStop(0, '#ffb767');
            glow.addColorStop(.24, '#8a5329');
            glow.addColorStop(1, '#000');
            ctx.fillStyle = glow;
            ctx.fillRect(-1, -1, 2, 2);
            ctx.restore();
        }
        for (let side = 0; side < (ceiling ? 4 : 1); side++) {
            ctx.save();
            ctx.translate(w / 2, height / 2);
            ctx.rotate(side * Math.PI / 2);
            const gradient = ctx.createLinearGradient(0, -height / 2, 0, -height / 2 + 57);
            gradient.addColorStop(0, '#ffd090');
            gradient.addColorStop(.25, '#6d4223');
            gradient.addColorStop(1, '#000');
            ctx.fillStyle = gradient;
            ctx.fillRect(-w / 2, -height / 2, w, 57);
            ctx.restore();
        }
        if (!ceiling) for (const x of [-10.4, -6.4, 6.4, 10.4]) {
            for (const y of [2.05, 3.35]) wash((half + x) * w / span, (h - y) * height / h, 46, 83);
        }
        const map = new T.CanvasTexture(canvas);
        map.channel = 1;
        textures.add(map);
        return map;
    }

    function surface(name: string, x: number, y: number, color: number, relief: number, roughness: number) {
        const arm = texture(name + '_arm', x, y);
        return new T.MeshStandardMaterial({
            color, map: texture(name + '_diff', x, y), normalMap: texture(name + '_nor_gl', x, y),
            normalScale: new T.Vector2(relief, relief), roughness, roughnessMap: arm, aoMap: arm,
        });
    }
    function plane(width: number, height: number, mat: any) {
        const geometry = new T.PlaneGeometry(width, height);
        geometry.setAttribute('uv1', geometry.attributes.uv);
        const mesh = new T.Mesh(geometry, mat);
        mesh.receiveShadow = true;
        root.add(mesh);
        return mesh;
    }
    const floor = plane(span, span, surface('herringbone_parquet', 6, 6, 0x918b88, .34, .94));
    floor.material.envMapIntensity = .32;
    floor.rotation.x = -Math.PI / 2;
    // Bake static contact shadows once. The floor is symmetrical about Z.
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(1024 / span, 1024 / span);
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, span, span);
    function contact(x: number, z: number, radius: number, alpha: number) {
        const shade = ctx.createRadialGradient(x, z, 0, x, z, radius);
        shade.addColorStop(0, 'rgba(0,0,0,' + alpha + ')');
        shade.addColorStop(.45, 'rgba(0,0,0,' + alpha * .65 + ')');
        shade.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = shade;
        ctx.fillRect(x - radius, z - radius, radius * 2, radius * 2);
    }
    for (let side = 0; side < 4; side++) {
        const shade = ctx.createLinearGradient(0, 0, 0, 2.8);
        shade.addColorStop(0, '#161616');
        shade.addColorStop(.15, '#888');
        shade.addColorStop(1, '#0000');
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, span, 2.8);
        ctx.translate(span, 0);
        ctx.rotate(Math.PI / 2);
    }
    for (const t of roomTables) contact(half + t.x, half + t.z, 1.8, .83);
    for (const s of roomSeats) contact(half + s.x, half + s.z, .63, .78);
    const contactMap = new T.CanvasTexture(canvas);
    textures.add(contactMap);
    const shadows = plane(span, span, new T.MeshBasicMaterial({
        map: contactMap, blending: T.MultiplyBlending, transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    }));
    shadows.rotation.x = -Math.PI / 2;
    shadows.receiveShadow = false;
    const plaster = surface('white_plaster_02', 8, 2, 0x929095, .42, .97);
    plaster.lightMap = bounce(false);
    plaster.lightMapIntensity = 9;
    const acoustic = surface('ceiling_interior', 6, 6, 0xbbb9b6, .55, 1);
    acoustic.lightMap = bounce(true);
    acoustic.lightMapIntensity = 3;
    const ceiling = plane(span, span, acoustic);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = h;

    const metal = new T.MeshStandardMaterial({ color: 0x302a26, metalness: .32, roughness: .42 });
    const brass = new T.MeshStandardMaterial({ color: 0xc29255, metalness: .38, roughness: .34 });
    const warm = new T.MeshBasicMaterial({ color: 0xffe2b4 });
    const bulb = new T.MeshBasicMaterial({ color: 0xffebc6 });
    const wood = new T.MeshStandardMaterial({ map: texture('mocha_oak_veneer_diff', 1, 2), color: 0x785339, roughness: .64 });
    // Batch the repeated woodwork and lights by material.
    const batches = new Map<any, any[]>();
    const box = new T.BoxGeometry();
    function trim(mat: any, x: number, y: number, z: number, width: number, height: number, depth: number, angle: number) {
        const matrix = new T.Matrix4().makeRotationY(angle);
        const position = new T.Vector3(x, y, z).applyMatrix4(matrix);
        matrix.scale(new T.Vector3(width, height, depth)).setPosition(position);
        if (!batches.has(mat)) batches.set(mat, []);
        batches.get(mat)!.push(matrix);
    }
    for (let i = 0; i < 4; i++) {
        const angle = i * Math.PI / 2;
        const wall = plane(span, h, plaster);
        wall.rotation.y = angle;
        wall.position.set(-Math.sin(angle) * half, h / 2, -Math.cos(angle) * half);
        const band = (mat: any, y: number, depth: number, height: number) =>
            trim(mat, 0, y, -half + depth / 2, span, height, depth, angle);
        band(metal, .1, .14, .2);
        band(brass, .205, .145, .013);
        band(metal, h - .37, .25, .18);
        band(warm, h - .268, .245, .025);
        for (const sign of [-1, 1]) {
            trim(metal, sign * 8.4, h / 2, -half + .015, 2.8, h, .03, angle);
            for (let k = 0; k < 20; k++) {
                trim(wood, sign * (7.07 + k * .14), h / 2, -half + .067, .108, h, .1, angle);
            }
            for (const x of [6.4, 10.4]) {
                trim(brass, sign * x, 2.7, -half + .065, .18, 1.48, .12, angle);
                trim(warm, sign * x, 2.7, -half + .13, .074, 1.36, .04, angle);
            }
        }
        trim(metal, 0, h - .06, -half + 1.5, span - 3, .12, .18, angle);
        trim(warm, 0, h - .126, -half + 1.5, span - 3, .01, .065, angle);
    }

    const shade = new T.CylinderGeometry(.41, .67, .32, 40, 1, true);
    const diffuser = new T.CylinderGeometry(.658, .658, .044, 40);
    const rim = new T.TorusGeometry(.67, .022, 6, 40);
    for (const { x, z } of roomTables) {
        const y = 3.62;
        trim(metal, x, (h + y) / 2, z, .022, h - y, .022, 0);
        for (const [geometry, mat, offset] of [[shade, metal, 0], [diffuser, bulb, -.155], [rim, brass, -.16]]) {
            const mesh = new T.Mesh(geometry, mat);
            mesh.position.set(x, y + offset, z);
            if (geometry === rim) mesh.rotation.x = Math.PI / 2;
            root.add(mesh);
        }
        const lamp = new T.PointLight(0xffdfb2, 39, 7.5, 2);
        lamp.position.set(x, y - .26, z);
        root.add(lamp);
    }
    for (const [mat, matrices] of batches) {
        const mesh = new T.InstancedMesh(box, mat, matrices.length);
        matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
        root.add(mesh);
    }

    root.add(new T.HemisphereLight(0xd9e7ff, 0xb29b88, 1.05));
    // Only the key light needs a dynamic shadow map, including animated rigs.
    const key = new T.DirectionalLight(0xfff5ec, 1.68);
    key.position.set(6, 14, 4);
    key.castShadow = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    const mobile = matchMedia('(pointer: coarse)').matches;
    const size = Math.min(renderer.capabilities.maxTextureSize, mobile ? 1024 : 2048);
    key.shadow.mapSize.set(size, size);
    const extent = Math.ceil(half * Math.SQRT2);
    Object.assign(key.shadow.camera, { left: -extent, right: extent, bottom: -extent, top: extent, near: .1, far: 40 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = .018;
    key.shadow.bias = -.00012;
    root.add(key);

    // Capture only the architecture once, never other users or live video.
    let reflection: any;
    if (!mobile && renderer.extensions.has('EXT_color_buffer_float')) {
        loading.onLoad = () => {
            const studio = new T.Scene();
            const target = new T.WebGLCubeRenderTarget(128, { type: T.HalfFloatType });
            const probe = new T.CubeCamera(.1, 45, target);
            probe.position.y = 1.5;
            const shadowsEnabled = renderer.shadowMap.enabled;
            try {
                renderer.shadowMap.enabled = false;
                studio.add(root);
                warm.color.multiplyScalar(1.5);
                bulb.color.multiplyScalar(12);
                probe.update(renderer, studio);
                reflection = target;
                scene.environment = target.texture;
            } finally {
                if (!reflection) target.dispose();
                warm.color.multiplyScalar(1 / 1.5);
                bulb.color.multiplyScalar(1 / 12);
                scene.add(root);
                renderer.shadowMap.enabled = shadowsEnabled;
            }
        };
    }

    function dispose() {
        loading.onLoad = undefined;
        scene.environment = null;
        reflection?.dispose();
        scene.remove(root);
        key.shadow.dispose();
        textures.forEach(map => map.dispose());
        const resources = new Set<any>();
        root.traverse((node: any) => {
            if (node.isInstancedMesh) node.dispose();
            if (node.isMesh) { resources.add(node.geometry); resources.add(node.material); }
        });
        resources.forEach(item => item.dispose());
    }
    return { floor, dispose };
}
