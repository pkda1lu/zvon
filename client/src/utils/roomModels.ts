// Microsoft Rocketbox and Poly Haven, see public/models/room/credits.txt.
export type RoomAvatar = 'male' | 'female';
export const roomTables = [-6, 6].flatMap(x => [-5, 5].map(z => ({ x, z })));
export const roomSeats = roomTables.flatMap(({ x, z }) => [[0, 1], [1, 0], [0, -1], [-1, 0]].map(([dx, dz]) => ({
    x: x + dx * 1.37, z: z + dz * 1.37, yaw: Math.atan2(-dx, -dz),
})));

export function avoidTables(x: number, z: number) {
    for (const center of roomTables) {
        const dx = x - center.x, dz = z - center.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 1.36) return {
            x: center.x + (distance ? dx / distance : 1) * 1.36,
            z: center.z + (distance ? dz / distance : 0) * 1.36,
        };
    }
    return { x, z };
}

export async function loadRoomModels(THREE: any, loader: any, scene: any, base: string) {
    const load = (name: string) => loader.loadAsync(base + name + '.glb').catch((err: unknown) => {
        console.warn('[Room3D]', name, err);
        return null;
    });
    const [table, chair, male, female, skeleton] = await Promise.all([
        load('table'), load('chair'), load('male'), load('female'),
        // @ts-ignore three examples are untyped in this project
        import('three/examples/jsm/utils/SkeletonUtils.js'),
    ]);
    const avatars = { male, female };
    const chairs: any[] = [];
    function place(asset: any, width: number, x: number, z: number, yaw: number) {
        const model = asset.scene.clone(true);
        model.traverse((obj: any) => { if (obj.isMesh) obj.castShadow = obj.receiveShadow = true; });
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        model.position.set(-center.x, -box.min.y, -center.z);
        const group = new THREE.Group();
        group.add(model);
        group.scale.setScalar(width / Math.max(size.x, size.z));
        group.rotation.y = yaw;
        group.position.set(x, 0, z);
        scene.add(group);
        return group;
    }
    if (table && chair) {
        for (const t of roomTables) place(table, 1.94, t.x, t.z, 0).scale.y = .79;
        roomSeats.forEach((s, index) => {
            const group = place(chair, .58, s.x, s.z, s.yaw);
            group.traverse((obj: any) => { if (obj.isMesh) { obj.userData.seat = index; chairs.push(obj); } });
        });
    }

    function avatar(kind: RoomAvatar, parent: any) {
        const asset = avatars[kind] || male || female;
        if (!asset) return null;
        const root = skeleton.clone(asset.scene);
        root.scale.setScalar(.01);
        root.traverse((obj: any) => {
            if (obj.isSkinnedMesh) obj.frustumCulled = false;
            if (obj.isMesh) obj.castShadow = obj.receiveShadow = true;
        });
        parent.add(root);
        const mixer = new THREE.AnimationMixer(root);
        const actions = new Map<string, any>();
        for (const clip of asset.animations) actions.set(clip.name, mixer.clipAction(clip));
        let current: any;
        let x = parent.position.x, z = parent.position.z, moving = 0;
        function update(dt: number, seat: number | undefined, sprint: boolean) {
            const dx = parent.position.x - x, dz = parent.position.z - z;
            x = parent.position.x;
            z = parent.position.z;
            const seated = seat === undefined ? undefined : roomSeats[seat];
            if (seated) {
                parent.rotation.y = seated.yaw;
                moving = 0;
            } else if (Math.hypot(dx, dz) > .003) {
                parent.rotation.y = Math.atan2(dx, dz);
                moving = .13;
            } else moving = Math.max(0, moving - dt);
            const next = actions.get(seated ? 'sit' : moving ? (sprint ? 'sprint' : 'walk') : 'idle');
            if (next && current !== next) {
                current?.fadeOut(.15);
                next.reset().play();
                if (current) next.fadeIn(.18);
                current = next;
            }
            mixer.update(dt);
        }
        function release() {
            mixer.stopAllAction();
            mixer.uncacheRoot(root);
            parent.remove(root);
            const rigs = new Set<any>();
            root.traverse((o: any) => { if (o.skeleton) rigs.add(o.skeleton); });
            rigs.forEach(rig => rig.dispose());
        }
        return { update, release };
    }

    function preview(canvas: HTMLCanvasElement, kind: RoomAvatar) {
        if (!avatars[kind]) return;
        const stage = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(32, 1, .05, 10);
        camera.position.set(0, 1.46, 2.45);
        camera.lookAt(0, 1.23, 0);
        const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
        renderer.setSize(560, 560, false);
        const key = new THREE.DirectionalLight(0xfff5ec, 2.2);
        key.position.set(2, 4, 3);
        const rim = new THREE.DirectionalLight(0x9bbdff, 3);
        rim.position.set(-2, 2, -2);
        stage.add(new THREE.HemisphereLight(0xfffaff, 0xc1ccff, 1.6), key, rim);
        const pivot = new THREE.Group();
        stage.add(pivot);
        const actor = avatar(kind, pivot)!;
        let frame = 0, last = performance.now();
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const draw = (now: number) => {
            pivot.rotation.y = -.22 + .18 * Math.sin(now / 1700);
            actor.update(Math.min(.1, (now - last) / 1000), undefined, false);
            last = now;
            renderer.render(stage, camera);
            if (!reduced) frame = requestAnimationFrame(draw);
        };
        draw(last);
        return () => { cancelAnimationFrame(frame); actor.release(); renderer.dispose(); };
    }

    function pickSeat(ray: any) {
        const hit = ray.intersectObjects(chairs, false)[0];
        if (!hit) return;
        const index = hit.object.userData.seat;
        return { index, ...roomSeats[index], distance: hit.distance };
    }
    function dispose() {
        for (const asset of [table, chair, male, female]) asset?.scene.traverse((obj: any) => {
            if (!obj.isMesh) return;
            obj.geometry.dispose();
            obj.material.map?.dispose();
            obj.material.dispose();
        });
    }
    return { avatar, pickSeat, preview, dispose, available: { male: !!male, female: !!female } };
}
