import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { getIconBrand } from '../utils/branding';
import { getDeviceIdKey, DeviceScalesMap, DeviceScaleConfig } from '../utils/device';
import axios from 'axios';
import { LiquidGlassRoot } from '../components/LiquidGlass';

export type ThemeType = 'dark' | 'amoled';
export type DensityType = 'cozy' | 'compact';
/**
 * Палитра живого фона: фирменная (сине-фиолетовая) или чёрно-серая.
 * 'auto' — серая, когда в системе тёмная тема (prefers-color-scheme: dark),
 * как в iOS-клиенте. На лендинге и других публичных страницах всегда фирменная.
 */
export type BackgroundThemeType = 'auto' | 'brand' | 'gray';
export type AppIconType = 'default' | 'icon1' | 'icon2' | 'icon3' | 'icon4' | 'legacy';

export interface CustomColors {
    primary: string;
    secondary: string;
    accent: string;
}

export interface ThemeObject {
    _id?: string;
    name: string;
    theme: ThemeType;
    customColors: CustomColors;
    customBackground: string;
    backgroundDim: number;
    backgroundBlur: number;
    messageSpacing: number;
    groupSpacing: number;
    interfaceScale: number;
    isPublic?: boolean;
    creator?: string | { _id: string; username: string; displayName?: string; avatar?: string | null };
    /** Состояние проверки. Публикацию даёт только модерация. */
    moderationStatus?: 'draft' | 'pending' | 'approved' | 'rejected';
    moderationReason?: string | null;
    isPublished?: boolean;
    isBlocked?: boolean;
    installs?: number;
    createdAt?: string;
}

export interface PageScales {
    scaleMode?: 'global' | 'separate';
    sidebar?: number;
    chat?: number;
    members?: number;
    settings?: number;
    contextMenu?: number;
}

interface AppearanceSettings {
    theme: ThemeType;
    density: DensityType;
    messageSpacing: number; // 0 to 24px
    groupSpacing: number; // 0 to 48px
    interfaceScale: number; // 0.7 to 1.5
    pageScales: PageScales;
    deviceScales: DeviceScalesMap;
    screenReader: boolean;
    appIcon: AppIconType;
    performanceMode: boolean;
    reduceMotion: boolean;
    customColors: CustomColors;
    customBackground: string;
    backgroundDim: number; // 0 to 100
    backgroundBlur: number; // 0 to 20
    /**
     * Плотность подложек интерфейса, проценты. 100 — вид по умолчанию.
     * Не входит в тему: это личная настройка удобства, как масштаб, а не
     * часть оформления, которым делятся.
     */
    glassOpacity: number;
    /**
     * Живой фон приложения — шейдер «краска в воде» (см. VibeBackground).
     * Не входит в тему по той же причине, что и glassOpacity: это личная
     * настройка нагрузки на машину, а не оформление, которым делятся.
     */
    liveBackground: boolean;
    /** Палитра живого фона, см. BackgroundThemeType. Личная настройка, как liveBackground. */
    backgroundTheme: BackgroundThemeType;
}

interface AppearanceContextType extends AppearanceSettings {
    liquidGlass: boolean;
    snow: boolean;
    setSnow: (enabled: boolean) => void;
    setLiquidGlass: (enabled: boolean) => void;
    setTheme: (theme: ThemeType) => void;
    setDensity: (density: DensityType) => void;
    setMessageSpacing: (spacing: number) => void;
    setGroupSpacing: (spacing: number) => void;
    setInterfaceScale: (scale: number) => void;
    setPageScales: (scales: Partial<PageScales>) => void;
    setAppIcon: (icon: AppIconType) => void;
    setPerformanceMode: (enabled: boolean) => void;
    setReduceMotion: (enabled: boolean) => void;
    setCustomColors: (colors: Partial<CustomColors>) => void;
    setCustomBackground: (url: string) => void;
    setBackgroundDim: (value: number) => void;
    setBackgroundBlur: (value: number) => void;
    setGlassOpacity: (value: number) => void;
    setLiveBackground: (enabled: boolean) => void;
    setBackgroundTheme: (value: BackgroundThemeType) => void;
    setScreenReader: (enabled: boolean) => void;
    resetCustomTheme: () => void;
    
    // New Theme management
    savedThemes: ThemeObject[];
    isLoadingThemes: boolean;
    activeThemeId: string | null;
    fetchThemes: () => Promise<void>;
    saveTheme: (name: string, isPublic: boolean) => Promise<void>;
    /** Сохранить тему из черновика окна правки (создание или изменение). */
    saveThemeDraft: (draft: Omit<ThemeObject, '_id'>, publish: boolean, existingId?: string) => Promise<ThemeObject>;
    applyTheme: (theme: ThemeObject) => void;
    deleteTheme: (id: string) => Promise<void>;

    /** Общий список — только прошедшие проверку темы. */
    publicThemes: ThemeObject[];
    isLoadingPublic: boolean;
    fetchPublicThemes: (query?: string) => Promise<void>;
    /** Отправить свою тему на проверку или снять с публикации. */
    setThemePublished: (id: string, publish: boolean) => Promise<void>;
}

const DEFAULT_CUSTOM_COLORS: CustomColors = {
    primary: '#006aff',
    secondary: '#7000ff',
    accent: '#ff00c8'
};

// Lazy chunks can still reference the previous module after a Vite hot update.
const AppearanceContext: React.Context<AppearanceContextType | undefined> =
    import.meta.hot?.data.appearanceContext ?? createContext<AppearanceContextType | undefined>(undefined);
if (import.meta.hot) import.meta.hot.data.appearanceContext = AppearanceContext;

export const AppearanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    // Device-specific graphics preference, independent of shared themes.
    const [liquidGlass, setLiquidGlass] = useState(() => localStorage.getItem('zvon-liquid-glass') !== 'off');
    const [snow, updateSnow] = useState(() => {
        const saved = localStorage.getItem('zvon-snow');
        return saved === null ? [11, 0, 1].includes(new Date().getMonth()) : saved === 'on';
    });
    const setSnow = (enabled: boolean) => {
        localStorage.setItem('zvon-snow', enabled ? 'on' : 'off');
        updateSnow(enabled);
    };
    useEffect(() => {
        localStorage.setItem('zvon-liquid-glass', liquidGlass ? 'on' : 'off');
    }, [liquidGlass]);
    const [settings, setSettings] = useState<AppearanceSettings>(() => {
        const saved = localStorage.getItem('appearance-settings');
        const deviceKey = getDeviceIdKey();
        if (saved) {
            const parsed = JSON.parse(saved);
            const devScales: DeviceScalesMap = parsed.deviceScales || {};
            const localDeviceConfig = devScales[deviceKey];

            return {
                theme: parsed.theme === 'amoled' ? 'amoled' : 'dark',
                density: parsed.density || 'cozy',
                messageSpacing: parsed.messageSpacing ?? 2,
                groupSpacing: parsed.groupSpacing ?? 16,
                interfaceScale: localDeviceConfig?.interfaceScale ?? parsed.interfaceScale ?? 1.0,
                pageScales: localDeviceConfig?.pageScales || parsed.pageScales || {},
                deviceScales: devScales,
                screenReader: parsed.screenReader ?? false,
                appIcon: parsed.appIcon || 'default',
                performanceMode: parsed.performanceMode ?? false,
                reduceMotion: parsed.reduceMotion ?? false,
                customColors: parsed.customColors || { ...DEFAULT_CUSTOM_COLORS },
                customBackground: parsed.customBackground || '',
                backgroundDim: parsed.backgroundDim ?? 40,
                backgroundBlur: parsed.backgroundBlur ?? 0,
                glassOpacity: parsed.glassOpacity ?? 100,
                liveBackground: parsed.liveBackground ?? true,
                backgroundTheme: parsed.backgroundTheme ?? 'auto'
            };
        }
        return {
            theme: 'dark',
            density: 'cozy',
            messageSpacing: 2,
            groupSpacing: 16,
            interfaceScale: 1.0,
            pageScales: {},
            deviceScales: {},
            screenReader: false,
            appIcon: 'default',
            performanceMode: false,
            reduceMotion: false,
            customColors: { ...DEFAULT_CUSTOM_COLORS },
            customBackground: '',
            backgroundDim: 40,
            backgroundBlur: 0,
            glassOpacity: 100,
            liveBackground: true,
            backgroundTheme: 'auto',
        };
    });

    const [savedThemes, setSavedThemes] = useState<ThemeObject[]>([]);
    const [isLoadingThemes, setIsLoadingThemes] = useState(false);
    const [publicThemes, setPublicThemes] = useState<ThemeObject[]>([]);
    const [isLoadingPublic, setIsLoadingPublic] = useState(false);
    const [activeThemeId, setActiveThemeId] = useState<string | null>(localStorage.getItem('active-theme-id'));

    const fetchSettings = useCallback(async () => {
        try {
            const token = localStorage.getItem('token');
            if (!token) return;

            const res = await axios.get('/api/auth/me', {
                headers: { Authorization: `Bearer ${token}` }
            });
            
            if (res.data.settings && res.data.settings.appearance) {
                const s = res.data.settings.appearance;
                const acc = res.data.settings.accessibility || {};
                const deviceKey = getDeviceIdKey();
                const devScales: DeviceScalesMap = s.deviceScales || {};
                const localDeviceConfig = devScales[deviceKey];

                setSettings(prev => ({
                    ...prev,
                    theme: s.theme || prev.theme,
                    deviceScales: devScales,
                    interfaceScale: localDeviceConfig?.interfaceScale ?? acc.interfaceScale ?? s.interfaceScale ?? prev.interfaceScale,
                    pageScales: localDeviceConfig?.pageScales || s.pageScales || prev.pageScales,
                    screenReader: acc.screenReader ?? prev.screenReader,
                    appIcon: s.appIcon || prev.appIcon,
                    reduceMotion: s.reduceMotion ?? prev.reduceMotion,
                    performanceMode: s.performanceMode ?? prev.performanceMode,
                    customColors: s.customColors || prev.customColors,
                    customBackground: s.customBackground ?? prev.customBackground,
                    backgroundDim: s.backgroundDim ?? prev.backgroundDim,
                    backgroundBlur: s.backgroundBlur ?? prev.backgroundBlur,
                    glassOpacity: s.glassOpacity ?? prev.glassOpacity,
                    liveBackground: s.liveBackground ?? prev.liveBackground,
                    backgroundTheme: s.backgroundTheme ?? prev.backgroundTheme,
                }));
            }
        } catch (err) {
            console.error('Failed to fetch user settings', err);
        }
    }, []);

    const syncSettings = useCallback(async (newSettings: AppearanceSettings) => {
        try {
            const token = localStorage.getItem('token');
            if (!token) return;

            await axios.put('/api/users/settings', {
                settings: { 
                    appearance: {
                        theme: newSettings.theme,
                        density: newSettings.density,
                        messageSpacing: newSettings.messageSpacing,
                        groupSpacing: newSettings.groupSpacing,
                        pageScales: newSettings.pageScales,
                        deviceScales: newSettings.deviceScales,
                        appIcon: newSettings.appIcon,
                        reduceMotion: newSettings.reduceMotion,
                        performanceMode: newSettings.performanceMode,
                        customColors: newSettings.customColors,
                        customBackground: newSettings.customBackground,
                        backgroundDim: newSettings.backgroundDim,
                        backgroundBlur: newSettings.backgroundBlur,
                        glassOpacity: newSettings.glassOpacity,
                        liveBackground: newSettings.liveBackground,
                        backgroundTheme: newSettings.backgroundTheme,
                    },
                    accessibility: {
                        screenReader: newSettings.screenReader,
                        interfaceScale: newSettings.interfaceScale
                    }
                }
            }, {
                headers: { Authorization: `Bearer ${token}` }
            });
        } catch (err) {
            console.error('Failed to sync settings to server', err);
        }
    }, []);

    const fetchThemes = useCallback(async () => {
        setIsLoadingThemes(true);
        try {
            const token = localStorage.getItem('token');
            if (!token) return;
            
            const res = await axios.get('/api/themes', {
                headers: { Authorization: `Bearer ${token}` }
            });
            setSavedThemes(res.data);
        } catch (err) {
            console.error('Failed to fetch themes', err);
        } finally {
            setIsLoadingThemes(false);
        }
    }, []);

    /**
     * Общий список тем. Отдельный запрос, а не часть своих: он нужен только
     * когда человек открыл вкладку с чужими темами, и тянуть его при каждом
     * входе в приложение незачем.
     */
    const fetchPublicThemes = useCallback(async (query?: string) => {
        setIsLoadingPublic(true);
        try {
            const token = localStorage.getItem('token');
            if (!token) return;
            const res = await axios.get('/api/themes/public', {
                params: query ? { q: query } : undefined,
                headers: { Authorization: `Bearer ${token}` }
            });
            setPublicThemes(res.data || []);
        } catch (err) {
            console.error('Не удалось загрузить общие темы', err);
        } finally {
            setIsLoadingPublic(false);
        }
    }, []);

    const setThemePublished = useCallback(async (id: string, publish: boolean) => {
        try {
            const token = localStorage.getItem('token');
            if (!token) return;
            const res = await axios.post(`/api/themes/${id}/publish`, { publish }, {
                headers: { Authorization: `Bearer ${token}` }
            });
            setSavedThemes(prev => prev.map(t => t._id === id ? res.data : t));
        } catch (err) {
            console.error('Не удалось изменить публикацию темы', err);
            throw err;
        }
    }, []);

    useEffect(() => {
        fetchSettings();
        fetchThemes();
    }, [fetchSettings, fetchThemes]);

    useEffect(() => {
        localStorage.setItem('appearance-settings', JSON.stringify(settings));
        if (activeThemeId) {
            localStorage.setItem('active-theme-id', activeThemeId);
        } else {
            localStorage.removeItem('active-theme-id');
        }
        applySettings(settings);

        // Sync with server (throttled/debounced would be better, but for now simple sync)
        const timer = setTimeout(() => {
            syncSettings(settings);
        }, 2000);

        const electron = (window as any).electron;
        if (electron && electron.ipc) {
            electron.ipc.send('change-icon', settings.appIcon);
        }

        updateFavicon(settings.appIcon);

        return () => clearTimeout(timer);
    }, [settings, activeThemeId, syncSettings]);

    const updateFavicon = (iconType: AppIconType) => {
        const brand = getIconBrand();
        const iconOption = brand.appIcons.find(i => i.id === iconType) || brand.appIcons[0];
        const fileName = iconOption.img;
        const fullUrl = `${import.meta.env.BASE_URL}${fileName}`;

        const linkTags = document.querySelectorAll("link[rel*='icon']");
        
        if (linkTags.length > 0) {
            linkTags.forEach(tag => {
                (tag as HTMLLinkElement).href = fullUrl;
            });
        } else {
            const newLink = document.createElement('link');
            newLink.rel = 'icon';
            newLink.href = fullUrl;
            document.head.appendChild(newLink);
        }
    };

    const applySettings = (s: AppearanceSettings) => {
        const root = document.documentElement;
        root.dataset.theme = s.theme;

        /*
         * Плотность «стекла» — подложек панелей, карточек и строк.
         *
         * Множитель применяется к прозрачности разом: переменные --glass-*
         * читают около двухсот правил по всему приложению, поэтому одна точка
         * настройки достаёт до всего интерфейса, а не до отдельного экрана.
         *
         * 100 — вид по умолчанию. Меньше — панели растворяются в фоне (заметно
         * при своей картинке), больше — становятся плотнее и читаемее.
         * Верхний предел не даёт довести подложку до непрозрачной: интерфейс
         * должен оставаться стеклянным.
         */
        const k = Math.max(0, Math.min(250, s.glassOpacity ?? 100)) / 100;
        const glass = (base: number) => `rgba(255, 255, 255, ${(base * k).toFixed(4)})`;

        if (s.theme === 'dark') {
            root.style.setProperty('--bg-primary', '#36393f');
            root.style.setProperty('--bg-dark', '#020205');
            root.style.setProperty('--glass-bg', glass(0.04));
            root.style.setProperty('--glass-bg-subtle', glass(0.02));
            root.style.setProperty('--glass-bg-active', glass(0.1));
            root.style.setProperty('--glass-bg-accent', glass(0.05));
            root.style.setProperty('--glass-border', glass(0.08));
            root.style.setProperty('--text-main', '#ffffff');
            root.style.setProperty('--text-dim', 'rgba(255, 255, 255, 0.45)');
            root.style.setProperty('--header-primary', '#ffffff');
            root.style.setProperty('--border-divider', glass(0.06));
        } else if (s.theme === 'amoled') {
            root.style.setProperty('--bg-primary', '#000000');
            root.style.setProperty('--bg-dark', '#000000');
            root.style.setProperty('--glass-bg', glass(0.04));
            root.style.setProperty('--glass-bg-subtle', glass(0.02));
            root.style.setProperty('--glass-bg-active', glass(0.08));
            root.style.setProperty('--glass-bg-accent', glass(0.04));
            root.style.setProperty('--glass-border', glass(0.1));
            root.style.setProperty('--text-main', '#ffffff');
            root.style.setProperty('--text-dim', 'rgba(255, 255, 255, 0.5)');
            root.style.setProperty('--header-primary', '#ffffff');
            root.style.setProperty('--border-divider', glass(0.1));
        }

        // Тёмная подложка панелей (.panel-hero) — та же настройка. Без неё
        // ползунок не влиял бы на самое заметное: фон боковых панелей.
        root.style.setProperty('--panel-overlay-top', `rgba(8, 8, 14, ${(0.45 * k).toFixed(4)})`);
        root.style.setProperty('--panel-overlay-bottom', `rgba(4, 4, 10, ${(0.65 * k).toFixed(4)})`);

        root.style.setProperty('--primary-neon', s.customColors.primary);
        root.style.setProperty('--secondary-neon', s.customColors.secondary);
        root.style.setProperty('--accent-pink', s.customColors.accent);

        // Режим производительности гасит размытие, но не сам фон — см. App.tsx.
        // Раньше условие включало !performanceMode, и разметка с переменными
        // расходились бы в том, показан фон или нет.
        if (s.customBackground) {
            root.style.setProperty('--custom-bg-image', `url(${s.customBackground})`);
            root.style.setProperty('--custom-bg-dim', (s.backgroundDim / 100).toString());
            root.style.setProperty('--custom-bg-blur', s.performanceMode ? '0px' : `${s.backgroundBlur}px`);
            root.classList.add('has-custom-bg');
        } else {
            root.style.removeProperty('--custom-bg-image');
            root.style.removeProperty('--custom-bg-dim');
            root.style.removeProperty('--custom-bg-blur');
            root.classList.remove('has-custom-bg');
        }

        root.style.setProperty('--message-spacing', `${s.messageSpacing}px`);
        root.style.setProperty('--group-spacing', `${s.groupSpacing}px`);

        root.style.setProperty('--interface-scale', s.interfaceScale.toString());
        root.style.setProperty('--base-font-size', `${16 * s.interfaceScale}px`);

        const ps = s.pageScales || {};
        root.style.setProperty('--sidebar-scale', (ps.sidebar ?? s.interfaceScale).toString());
        root.style.setProperty('--chat-scale', (ps.chat ?? s.interfaceScale).toString());
        root.style.setProperty('--members-scale', (ps.members ?? s.interfaceScale).toString());
        root.style.setProperty('--settings-scale', (ps.settings ?? s.interfaceScale).toString());
        root.style.setProperty('--context-menu-scale', (ps.contextMenu ?? s.interfaceScale).toString());

        if (s.density === 'compact') {
            root.style.setProperty('--message-padding-v', '2px');
            root.style.setProperty('--message-margin-v', '0px');
            root.style.setProperty('--avatar-size', '32px');
            root.style.setProperty('--avatar-radius', '10px');
        } else {
            root.style.setProperty('--message-padding-v', '10px');
            root.style.setProperty('--message-margin-v', '2px');
            root.style.setProperty('--avatar-size', '42px');
            root.style.setProperty('--avatar-radius', '14px');
        }

        if (s.performanceMode) {
            root.classList.add('performance-mode');
            root.style.setProperty('--glass-blur-value', '0px');
        } else {
            root.classList.remove('performance-mode');
            root.style.setProperty('--glass-blur-value', '28px');
        }

        if (s.reduceMotion) {
            root.classList.add('reduce-motion');
            document.body.dataset.reduceMotion = "force";
        } else {
            root.classList.remove('reduce-motion');
            document.body.dataset.reduceMotion = "none";
        }
    };

    const setTheme = (theme: ThemeType) => {
        setSettings(prev => ({ ...prev, theme }));
        setActiveThemeId(null);
    };
    const setDensity = (density: DensityType) => setSettings(prev => ({ ...prev, density }));
    const setMessageSpacing = (messageSpacing: number) => {
        setSettings(prev => ({ ...prev, messageSpacing }));
        setActiveThemeId(null);
    };
    const setGroupSpacing = (groupSpacing: number) => {
        setSettings(prev => ({ ...prev, groupSpacing }));
        setActiveThemeId(null);
    };
    const setInterfaceScale = (interfaceScale: number) => {
        setSettings(prev => {
            const deviceKey = getDeviceIdKey();
            const updatedDeviceScales: DeviceScalesMap = {
                ...prev.deviceScales,
                [deviceKey]: {
                    interfaceScale,
                    pageScales: prev.pageScales
                }
            };
            return {
                ...prev,
                interfaceScale,
                deviceScales: updatedDeviceScales
            };
        });
        setActiveThemeId(null);
    };
    const setPageScales = (scales: Partial<PageScales>) => {
        setSettings(prev => {
            const deviceKey = getDeviceIdKey();
            const newPageScales = { ...prev.pageScales, ...scales };
            const updatedDeviceScales: DeviceScalesMap = {
                ...prev.deviceScales,
                [deviceKey]: {
                    interfaceScale: prev.interfaceScale,
                    pageScales: newPageScales
                }
            };
            return {
                ...prev,
                pageScales: newPageScales,
                deviceScales: updatedDeviceScales
            };
        });
        setActiveThemeId(null);
    };
    const setAppIcon = (appIcon: AppIconType) => setSettings(prev => ({ ...prev, appIcon }));
    const setPerformanceMode = (performanceMode: boolean) => setSettings(prev => ({ ...prev, performanceMode }));
    const setReduceMotion = (reduceMotion: boolean) => setSettings(prev => ({ ...prev, reduceMotion }));
    const setScreenReader = (screenReader: boolean) => setSettings(prev => ({ ...prev, screenReader }));
    
    const setCustomColors = (colors: Partial<CustomColors>) => {
        setSettings(prev => ({
            ...prev,
            customColors: { ...prev.customColors, ...colors }
        }));
        setActiveThemeId(null);
    };

    const setCustomBackground = (customBackground: string) => {
        setSettings(prev => ({ ...prev, customBackground }));
        setActiveThemeId(null);
    };
    const setBackgroundDim = (backgroundDim: number) => {
        setSettings(prev => ({ ...prev, backgroundDim }));
        setActiveThemeId(null);
    };
    const setGlassOpacity = (glassOpacity: number) => setSettings(prev => ({ ...prev, glassOpacity }));
    const setLiveBackground = (liveBackground: boolean) => setSettings(prev => ({ ...prev, liveBackground }));
    const setBackgroundTheme = (backgroundTheme: BackgroundThemeType) => setSettings(prev => ({ ...prev, backgroundTheme }));

    const setBackgroundBlur = (backgroundBlur: number) => {
        setSettings(prev => ({ ...prev, backgroundBlur }));
        setActiveThemeId(null);
    };

    const resetCustomTheme = () => {
        setSettings(prev => ({
            ...prev,
            customColors: { ...DEFAULT_CUSTOM_COLORS },
            customBackground: '',
            backgroundDim: 40,
            backgroundBlur: 0,
            theme: 'dark'
        }));
        setActiveThemeId(null);
    };

    const saveTheme = async (name: string, isPublic: boolean) => {
        try {
            const token = localStorage.getItem('token');
            if (!token) return;

            const themeData: ThemeObject = {
                name,
                theme: settings.theme,
                customColors: settings.customColors,
                customBackground: settings.customBackground,
                backgroundDim: settings.backgroundDim,
                backgroundBlur: settings.backgroundBlur,
                messageSpacing: settings.messageSpacing,
                groupSpacing: settings.groupSpacing,
                interfaceScale: settings.interfaceScale,
                isPublic
            };

            const res = await axios.post('/api/themes', themeData, {
                headers: { Authorization: `Bearer ${token}` }
            });

            setSavedThemes(prev => [res.data, ...prev]);
            setActiveThemeId(res.data._id);
        } catch (err) {
            console.error('Failed to save theme', err);
        }
    };

    /**
     * Сохранить тему из ЧЕРНОВИКА — того, что человек собрал в окне правки.
     *
     * Отдельно от saveTheme, который снимал слепок с текущего оформления
     * приложения. Прежний порядок вынуждал сперва применить изменения ко
     * всему приложению, а уже потом «сохранить как тему» — из-за чего
     * системные темы и оказывались изменяемыми.
     *
     * Тема сразу применяется: человек только что видел её в предпросмотре и
     * ждёт именно этого.
     */
    const saveThemeDraft = useCallback(async (
        draft: Omit<ThemeObject, '_id'>,
        publish: boolean,
        existingId?: string,
    ) => {
        const token = localStorage.getItem('token');
        if (!token) throw new Error('Нет токена');
        const headers = { Authorization: `Bearer ${token}` };

        let saved: ThemeObject;
        if (existingId) {
            const res = await axios.put(`/api/themes/${existingId}`, draft, { headers });
            saved = res.data;
            setSavedThemes(prev => prev.map(t => t._id === existingId ? saved : t));
        } else {
            const res = await axios.post('/api/themes', { ...draft, isPublic: publish }, { headers });
            saved = res.data;
            setSavedThemes(prev => [saved, ...prev]);
        }

        // Публикацию ставим отдельным запросом: при правке она не проходит
        // через тело обновления (сервер намеренно не принимает там поля
        // состояния проверки — см. routes/themes.js).
        if (publish && saved._id) {
            const res = await axios.post(`/api/themes/${saved._id}/publish`, { publish: true }, { headers });
            saved = res.data;
            setSavedThemes(prev => prev.map(t => t._id === saved._id ? saved : t));
        }

        setSettings(prev => ({
            ...prev,
            theme: draft.theme,
            customColors: draft.customColors,
            customBackground: draft.customBackground,
            backgroundDim: draft.backgroundDim,
            backgroundBlur: draft.backgroundBlur,
            messageSpacing: draft.messageSpacing,
            groupSpacing: draft.groupSpacing,
        }));
        if (saved._id) setActiveThemeId(saved._id);
        return saved;
    }, []);

    const applyTheme = (theme: ThemeObject) => {
        // Счётчик применений у опубликованных тем — по нему строится порядок
        // в общем списке. Ошибку глушим: не смогли посчитать — тема всё равно
        // должна примениться.
        if (theme._id && theme.isPublished) {
            const token = localStorage.getItem('token');
            if (token) {
                axios.post(`/api/themes/${theme._id}/install`, {}, {
                    headers: { Authorization: `Bearer ${token}` }
                }).catch(() => { });
            }
        }
        setSettings(prev => ({
            ...prev,
            theme: theme.theme,
            customColors: theme.customColors,
            customBackground: theme.customBackground,
            backgroundDim: theme.backgroundDim,
            backgroundBlur: theme.backgroundBlur,
            messageSpacing: theme.messageSpacing,
            groupSpacing: theme.groupSpacing,
            interfaceScale: theme.interfaceScale
        }));
        if (theme._id) setActiveThemeId(theme._id);
    };

    const deleteTheme = async (id: string) => {
        try {
            const token = localStorage.getItem('token');
            if (!token) return;

            await axios.delete(`/api/themes/${id}`, {
                headers: { Authorization: `Bearer ${token}` }
            });

            setSavedThemes(prev => prev.filter(t => t._id !== id));
            if (activeThemeId === id) setActiveThemeId(null);
        } catch (err) {
            console.error('Failed to delete theme', err);
        }
    };

    return (
        <AppearanceContext.Provider value={{
            ...settings,
            liquidGlass, setLiquidGlass,
            snow, setSnow,
            setTheme,
            setDensity,
            setMessageSpacing,
            setGroupSpacing,
            setInterfaceScale,
            setPageScales,
            setAppIcon,
            setPerformanceMode,
            setReduceMotion,
            setScreenReader,
            setCustomColors,
            setCustomBackground,
            setBackgroundDim,
            setBackgroundBlur,
            setGlassOpacity,
            setLiveBackground,
            setBackgroundTheme,
            resetCustomTheme,
            
            savedThemes,
            isLoadingThemes,
            activeThemeId,
            publicThemes,
            isLoadingPublic,
            fetchPublicThemes,
            setThemePublished,
            fetchThemes,
            saveTheme,
            saveThemeDraft,
            applyTheme,
            deleteTheme
        }}>
            <LiquidGlassRoot reduceMotion={settings.reduceMotion} enabled={liquidGlass && !settings.performanceMode && settings.theme !== 'amoled'}>
                {children}
            </LiquidGlassRoot>
        </AppearanceContext.Provider>
    );
};

export const useAppearance = () => {
    const context = useContext(AppearanceContext);
    if (context === undefined) {
        throw new Error('useAppearance must be used within an AppearanceProvider');
    }
    return context;
};
