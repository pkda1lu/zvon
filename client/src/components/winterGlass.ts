import { bendTable } from '../vendor/liquid-glass/optics';

// Canvas export cannot capture CSS backdrop filters. Sample the poster with
// the same optical profile as Liquid Glass, then draw lettering above it.
export function glassPanel(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    const radius = 72;
    const lens = bendTable({ profile: 'soft', bezel: 42, depth: 66, gap: 30, ior: 1.5 });
    const pane = new Path2D();
    pane.roundRect(x, y, w, h, radius);
    const surface = document.createElement('canvas');
    surface.width = w;
    surface.height = h;
    const g = surface.getContext('2d')!;
    g.drawImage(c.canvas, -x, -y);
    const src = g.getImageData(0, 0, w, h).data;
    const dst = g.createImageData(w, h);
    dst.data.set(src);
    for (let j = 0; j < h; j++) {
        const dy = j - Math.max(radius, Math.min(h-radius, j));
        for (let i = 0; i < w; i++) {
            const dx = i - Math.max(radius, Math.min(w-radius, i));
            const r = Math.sqrt(dx*dx + dy*dy);
            const d = radius - r;
            if (d < 0 || d >= 42) continue;
            const shift = lens.at(d)/r;
            const light = (1-d/42)**3 * (18 + 94*((dx+dy)/r)**2);
            for (let k=0; k<3; k++) {
                const f = shift * (1 + (k-1)*.035);
                const u = Math.round(i - dx*f);
                const v = Math.round(j - dy*f);
                dst.data[4*(j*w+i)+k] = src[4*(v*w+u)+k] + light;
            }
        }
    }
    g.putImageData(dst, 0, 0);
    c.save();
    c.clip(pane);
    c.drawImage(surface, x, y);
    const tint = c.createLinearGradient(x,y,x+w,y+h);
    tint.addColorStop(0, 'rgba(24,25,32,.48)');
    tint.addColorStop(.55, 'rgba(8,9,16,.72)');
    tint.addColorStop(1, 'rgba(68,70,78,.36)');
    c.fillStyle = tint;
    c.fill(pane);
    const rim = c.createLinearGradient(x,y,x+w,y+h);
    rim.addColorStop(0, '#ffffffec');
    rim.addColorStop(.32, '#ffffff30');
    rim.addColorStop(.68, '#ffffff18');
    rim.addColorStop(1, '#ffffffbf');
    c.strokeStyle = rim;
    c.lineWidth = 5;
    c.stroke(pane);
    c.restore();
}
