import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAuth } from '../contexts/AuthContext';

const event = 'zvon-media-preferences';
function subscribe(refresh: () => void) {
    window.addEventListener(event, refresh);
    window.addEventListener('storage', refresh);
    return () => {
        window.removeEventListener(event, refresh);
        window.removeEventListener('storage', refresh);
    };
}

export function useMediaPreferences() {
    const { user } = useAuth();
    const key = 'zvon-media:' + user?._id;
    // An empty string is an explicit opt-out from both categories.
    const flags = useSyncExternalStore(subscribe, () => localStorage.getItem(key) ?? 'music,video');
    const allowed = !!user && user.settings?.showActivityStatus !== false &&
        (user.settings?.activityVisibility ?? 'everyone') === 'everyone';
    const set = (kind: 'music' | 'video', checked: boolean) => {
        localStorage.setItem(key, ['music', 'video'].filter(k => k === kind ? checked : flags.includes(k)).join(','));
        window.dispatchEvent(new Event(event));
    };
    return { key, allowed, music: flags.includes('music'), video: flags.includes('video'), set };
}

type Media = { name: string; type: 'listening' | 'watching'; state: string; details: string };
export function useMediaStatus(enabled: boolean) {
    const { user } = useAuth();
    const { key, allowed, music, video } = useMediaPreferences();
    const [result, setResult] = useState<{ key: string; media: Media } | null>(null);
    const active = enabled && allowed && (music || video) && (window.electron as any)?.isTauri === true;
    useEffect(() => {
        setResult(null);
        if (!active) return;
        let cancelled = false;
        let timer: number;
        const poll = async () => {
            const media: Media | null = await window.electron.ipc.invoke('media:playing', music, video).catch(() => null);
            if (cancelled) return;
            setResult(prev => !media ? null : prev && JSON.stringify(prev.media) === JSON.stringify(media) ? prev : { key, media });
            timer = window.setTimeout(poll, 3000);
        };
        void poll();
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [active, key, music, video]);
    if (!active || result?.key !== key || user?.settings?.hiddenActivities?.includes(result.media.name)) return null;
    return (result.media.type === 'listening' ? music : video) ? result.media : null;
}
