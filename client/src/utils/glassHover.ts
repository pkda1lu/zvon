const actionable = [
    'button', 'a[href]', 'summary', '[role="button"]', '[role="menuitem"]', '[role="tab"]',
    '[role="switch"]', '[role="option"]', 'input:is([type="submit"],[type="button"])',
    '.server-icon', '.channel-item', '.dm-item', '.dm-tab', '.settings-sidebar-item',
    '.settings-choice-item', '.friends-tab-button', '.nav-link', '.mbn-item',
    '.member-context-menu-item', '.message-context-menu-item', '.ctrl-btn', '.server-header-left',
].join(',');

function resolveControl(target: EventTarget | null) {
    if (!(target instanceof Element) || target.closest(
        ':disabled,[aria-disabled="true"],[inert],[contenteditable="true"],textarea,select,iframe,video,[data-no-glint]'
    )) return null;
    const toggle = target.closest('.settings-toggle');
    if (toggle) return toggle.querySelector(':disabled') ? null : toggle.querySelector<HTMLElement>('.toggle-slider');
    if (target.closest('input:not([type="button"],[type="submit"])')) return null;
    const explicit = target.closest<HTMLElement>(actionable);
    if (explicit) return explicit;
    // Some legacy controls are divs with an inherited pointer cursor.
    let node = target instanceof HTMLElement ? target : target.parentElement;
    if (!node || getComputedStyle(node).cursor !== 'pointer') return null;
    while (node.parentElement && getComputedStyle(node.parentElement).cursor === 'pointer') {
        node = node.parentElement;
    }
    return node.matches('.server-header') ? null : node;
}

// A single non-interactive highlight for the entire app, including portals.
// The underlying button keeps its own transforms, focus outline and hit box.
export function attachGlassHover() {
    const light = document.createElement('div');
    light.className = 'zv-glint';
    light.setAttribute('aria-hidden', 'true');
    const events = new AbortController();
    const options = { capture: true, passive: true, signal: events.signal };
    let current: HTMLElement | null = null;
    let frame = 0;
    let x = 0, y = 0;
    let trackingUntil = 0;
    let pressed = false;

    let fade: Animation | undefined;
    function leave() {
        if (!current || !light.isConnected) return clear();
        cancelAnimationFrame(frame);
        frame = 0;
        current = null;
        pressed = false;
        fade = light.animate([{ opacity: 1 }, { opacity: 0, scale: '.985' }],
            { duration: 155, easing: 'ease-out', fill: 'forwards' });
        fade.onfinish = clear;
    }

    function clear() {
        if (fade) {
            fade.onfinish = null;
            fade.cancel();
            fade = undefined;
        }
        cancelAnimationFrame(frame);
        frame = 0;
        current = null;
        pressed = false;
        light.classList.remove('is-pressed');
        light.remove();
    }

    function paint(now: number) {
        frame = 0;
        if (!current?.isConnected || current.matches(':disabled,[aria-disabled="true"]')) return clear();
        const rect = current.getBoundingClientRect();
        const { width, height, left, top } = rect;
        if (width < 6 || height < 6 || height > 116 || width > 680 ||
            x < left-1 || x > rect.right+1 || y < top-1 || y > rect.bottom+1) return clear();
        const u = (x-left)/width;
        const v = (y-top)/height;
        const style = light.style;
        // Keep catalogue highlights below floating mini-apps. A native dialog
        // lives in the top layer and still uses viewport coordinates.
        const dialog = current.closest('dialog[open]');
        const panel = dialog ? null : current.closest<HTMLElement>('.showcase-panel');
        const host = dialog ?? panel ?? document.body;
        const bounds = panel?.getBoundingClientRect();
        const sx = panel && bounds ? bounds.width / panel.offsetWidth || 1 : 1;
        const sy = panel && bounds ? bounds.height / panel.offsetHeight || 1 : 1;
        style.position = panel ? 'absolute' : 'fixed';
        style.left = ((left - (bounds?.left ?? 0)) / sx - (panel?.clientLeft ?? 0)) + 'px';
        style.top = ((top - (bounds?.top ?? 0)) / sy - (panel?.clientTop ?? 0)) + 'px';
        style.width = width / sx + 'px';
        style.height = height / sy + 'px';
        const radius = getComputedStyle(current).borderRadius;
        // Flat hit areas (including icon wrappers) get light without a rectangular rim.
        const flat = !radius || radius === '0px';
        // The overlay lives outside the zoomed sidebar/settings tree.
        const zoom = ((current as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1) / sx;
        style.borderRadius = flat ? 'min(12px, 30%)' :
            radius.replace(/([\d.]+)px/g, (_, px) => Number(px) * zoom + 'px');
        light.classList.toggle('is-flat', flat);
        style.setProperty('--glint-x', u*100 + '%');
        style.setProperty('--glint-y', v*100 + '%');
        style.setProperty('--glint-angle', (115 + 70*u - 45*v) + 'deg');
        style.setProperty('--glint-size', Math.min(140, Math.max(38, width*.6)) + 'px');
        light.classList.toggle('is-pressed', pressed);
        if (light.parentElement !== host) host.appendChild(light);
        // Follow existing hover transitions, then go completely idle.
        if (now < trackingUntil) frame = requestAnimationFrame(paint);
    }

    function pointer(e: PointerEvent) {
        if (!e.isPrimary || (e.pointerType === 'touch' && e.type !== 'pointerdown')) return;
        if (e.type === 'pointerdown' && e.button !== 0) return clear();
        if (e.type === 'pointermove' && !current) return;
        if (e.type === 'pointermove' && e.buttons && !pressed) return;
        const control = e.type === 'pointermove' ? current : resolveControl(e.target);
        if (!control) return;
        if (control !== current) {
            clear();
            current = control;
            trackingUntil = performance.now() + 300;
        }
        x = e.clientX;
        y = e.clientY;
        if (e.type === 'pointerdown') pressed = true;
        if (e.type === 'pointerup') { pressed = false; trackingUntil = performance.now() + 260; }
        if (!frame) frame = requestAnimationFrame(paint);
    }
    document.addEventListener('pointerover', pointer, options);
    document.addEventListener('pointermove', pointer, options);
    document.addEventListener('pointerdown', pointer, options);
    document.addEventListener('pointerup', e => {
        if (e.pointerType === 'touch') leave();
        else pointer(e);
    }, options);
    document.addEventListener('pointerout', e => {
        if (current && (!(e.relatedTarget instanceof Node) || !current.contains(e.relatedTarget))) leave();
    }, options);
    for (const event of ['pointercancel', 'dragstart', 'scroll', 'keydown', 'close', 'visibilitychange']) {
        document.addEventListener(event, clear, options);
    }
    window.addEventListener('blur', clear, options);
    window.addEventListener('resize', clear, options);
    return () => { events.abort(); clear(); };
}
