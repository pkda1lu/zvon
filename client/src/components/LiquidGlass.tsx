import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { attachGlassHover } from '../utils/glassHover';
import { bendTable } from '../vendor/liquid-glass/optics';
import '../styles/liquid-glass.css';

const Enabled = createContext(false);

// Reuse the library's edge profile across repeated controls. No observers,
// extra children or per-message filter allocations in virtualized lists.
function displacement(width: number, height: number, radius: number) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const c = canvas.getContext('2d');
    if (!c) return null;
    const pixels = c.createImageData(width, height);
    const lens = bendTable({ bezel: radius, depth: radius, gap: radius / 2, ior: 1.5, profile: 'soft' });
    for (let y = 0; y < height; y++) {
        const dy = y - Math.max(radius, Math.min(height - 1 - radius, y));
        for (let x = 0; x < width; x++) {
            const dx = x - Math.max(radius, Math.min(width - 1 - radius, x));
            const length = Math.hypot(dx, dy);
            const shift = length ? 127 * lens.at(radius - length) / (length * lens.max) : 0;
            const i = 4 * (y * width + x);
            pixels.data[i] = 128 - dx * shift;
            pixels.data[i + 1] = 128 - dy * shift;
            pixels.data[i + 3] = 255;
        }
    }
    c.putImageData(pixels, 0, 0);
    return canvas.toDataURL();
}

function Lenses() {
    const [maps] = useState(() => [
        { id: 'zv-pane', image: displacement(384, 384, 23), scale: 21 },
        { id: 'zv-bar', image: displacement(512, 88, 14), scale: 12 },
        { id: 'zv-key', image: displacement(144, 48, 10), scale: 7 },
    ]);
    return <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute', pointerEvents: 'none' }}>
        <defs>{maps.map(({ id, image, scale }) => image && (
            <filter key={id} id={id} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
                <feImage href={image} x="0%" y="0%" width="100%" height="100%" preserveAspectRatio="none" result="lens" />
                <feDisplacementMap in="SourceGraphic" in2="lens" scale={scale} xChannelSelector="R" yChannelSelector="G" />
            </filter>
        ))}</defs>
    </svg>;
}

export function LiquidGlassRoot({ enabled, reduceMotion, children }: React.PropsWithChildren<{ enabled: boolean; reduceMotion: boolean }>) {
    useEffect(() => {
        if (!enabled || reduceMotion) return;
        const disabled = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
        let remove: (() => void) | undefined;
        function sync() {
            remove?.();
            remove = disabled.matches ? undefined : attachGlassHover();
        }
        sync();
        disabled.addEventListener('change', sync);
        return () => { disabled.removeEventListener('change', sync); remove?.(); };
    }, [enabled, reduceMotion]);

    useLayoutEffect(() => {
        const root = document.documentElement;
        root.classList.toggle('zv-liquid', enabled);
        return () => root.classList.remove('zv-liquid');
    }, [enabled]);
    return <Enabled.Provider value={enabled}>
        {enabled && <Lenses />}
        {children}
    </Enabled.Provider>;
}

// Keep library-owned nodes on a decorative layer, never on a scroll host,
// editable field or container that React reconciles.
export function GlassSurface({ recap = false }: { recap?: boolean }) {
    const enabled = useContext(Enabled);
    const layer = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const node = layer.current;
        if (!enabled || !node) return;
        let disposed = false;
        let cleanup: (() => void) | undefined;
        import('../vendor/liquid-glass/liquid-glass.mjs').then(({ glass }) => {
            if (disposed) return;
            const pane = glass(node, {
                type: 'panel', profile: 'soft', bezel: recap ? 12 : 18, depth: 22, gap: 7,
                tint: recap ? 'rgba(25,35,59,.34)' : 'transparent',
                blur: recap ? 3 : 1, shine: recap ? .75 : .46, side: .16,
                source: recap ? node.closest('.winter-screen')?.querySelector('.winter-recap > canvas') : null
            });
            cleanup = () => pane.destroy();
        }).catch(error => console.warn('Liquid Glass unavailable', error));
        return () => { disposed = true; cleanup?.(); };
    }, [enabled, recap]);
    if (!enabled) return null;
    return <span aria-hidden="true" className={recap ? 'winter-glass' : 'panel-hero-bg'} ref={layer} />;
}
