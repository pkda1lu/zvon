import React, { useEffect, useRef } from 'react';

type Props = { planet: string; color: string; audio: React.RefObject<HTMLAudioElement | null>; start: number };

export default function Orbit({ planet, color, audio, start }: Props) {
    const host = useRef<HTMLDivElement>(null);
    const star = useRef<HTMLDivElement>(null);
    const url = import.meta.env.BASE_URL + 'rewind/planets/' + planet + '.jpg';
    useEffect(() => {
        const box = host.current!;
        const spark = star.current!;
        const track = audio.current!;
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        let disposed = false;
        let frame = 0;
        let release = () => {};
        const clamp = (x: number) => Math.min(1, Math.max(0, x));
        let render = (_t: number) => {};
        function draw() {
            cancelAnimationFrame(frame);
            const time = track.currentTime;
            const t = reduced ? .55 : clamp((time - start) / (track.duration - start || 1));
            const flight = clamp((time - track.duration + 2.6) / 2.6);
            const ease = flight * flight * (3 - 2 * flight);
            spark.style.opacity = reduced ? '0' : String(clamp(flight * 6));
            const mobile = matchMedia('(max-width: 509px) and (min-height: 600px)').matches;
            spark.style.left = (50 + (mobile ? 0 : 26) * (1 - ease)) + '%';
            spark.style.top = (50 - (mobile ? 22 : 3) * (1 - ease) - (mobile ? 10 : 21) * Math.sin(ease * Math.PI)) + '%';
            spark.style.transform = 'translate(-50%,-50%) rotate(' + (180 * ease) + 'deg) scale(' + (.15 + 3 * ease ** 4) + ')';
            box.style.opacity = String(1 - ease);
            render(t);
            if (!track.paused && !reduced) frame = requestAnimationFrame(draw);
        }
        async function create() {
            // @ts-ignore Project uses three without type declarations.
            const T = await import('three');
            if (disposed) return;
            const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
            renderer.setSize(Math.min(1024, Math.ceil(box.clientWidth * devicePixelRatio)), Math.min(1024, Math.ceil(box.clientWidth * devicePixelRatio)), false);
            const scene = new T.Scene();
            const camera = new T.PerspectiveCamera(40, 1, .1, 20);
            const sun = new T.DirectionalLight(0xfff4e3, 3.3);
            scene.add(sun, new T.AmbientLight(0xcddfff, .23));
            const globe = new T.Group();
            globe.rotation.z = planet === 'saturn' ? .42 : -.19;
            scene.add(globe);
            const texture = new T.TextureLoader().load(url, () => {
                if (disposed) return;
                box.appendChild(renderer.domElement);
                box.classList.add('ready');
                draw();
            });
            texture.colorSpace = T.SRGBColorSpace;
            const body = new T.Mesh(new T.SphereGeometry(1, 96, 64), new T.MeshStandardMaterial({ map: texture, roughness: .95 }));
            globe.add(body);
            if (planet === 'saturn') {
                for (const [inner, outer, opacity] of [[1.14,1.3,.32],[1.31,1.56,.86],[1.61,1.77,.62],[1.79,1.82,.38]]) {
                    const ring = new T.Mesh(new T.RingGeometry(inner, outer, 160),
                        new T.MeshBasicMaterial({ color, transparent: true, opacity, side: T.DoubleSide }));
                    ring.rotation.x = Math.PI / 2;
                    globe.add(ring);
                }
            }
            render = t => {
                const angle = -.65 + t * 1.15;
                const distance = (planet === 'saturn' ? 5.45 : 3.55) + .75 * (1 - t);
                camera.position.set(distance * Math.sin(angle), 1.35, distance * Math.cos(angle));
                camera.lookAt(0, 0, 0);
                body.rotation.y = -1.65 * t;
                sun.position.set(3, 1.4, -3 + 5.5 * Math.min(1, t * 3));
                renderer.render(scene, camera);
            };
            release = () => {
                globe.children.forEach((mesh: any) => { mesh.geometry.dispose(); mesh.material.dispose(); });
                texture.dispose();
                renderer.domElement.remove();
                renderer.dispose();
                box.classList.remove('ready');
            };
        }
        create().catch(() => { /* Keep the shaded CSS globe without WebGL. */ });
        track.addEventListener('play', draw);
        track.addEventListener('seeked', draw);
        draw();
        return () => {
            disposed = true;
            track.removeEventListener('play', draw);
            track.removeEventListener('seeked', draw);
            cancelAnimationFrame(frame);
            release();
        };
    }, [audio, color, start, url]);
    return <>
        <div ref={host} aria-hidden="true" className="winter-orbit" style={{ color, backgroundImage: 'url(' + url + ')' }} />
        <div ref={star} aria-hidden="true" className="winter-orbit-star" />
    </>;
}
