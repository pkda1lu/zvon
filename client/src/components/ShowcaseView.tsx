import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { getFullUrl } from '../utils/avatar';
import { BotIcon, LayoutGridIcon, PlusIcon, SearchIcon, ChevronLeftIcon, ChevronRightIcon } from './Icons';
import { useDialog } from '../contexts/DialogContext';
import { useAuth } from '../contexts/AuthContext';
import { useAppearance } from '../contexts/AppearanceContext';
import { User, Server } from '../types';
import ActiveContacts from './ActiveContacts';
import './ShowcaseView.css';
import './ShowcaseCatalog.css';

interface ShowcaseViewProps {
    onOpenMiniApp: (app: any) => void;
    onBack?: () => void;
    isMobile?: boolean;
    friends?: User[];
    servers?: Server[];
    onUserClick?: (userId: string, event?: React.MouseEvent) => void;
}

const ShowcaseView: React.FC<ShowcaseViewProps> = ({ onOpenMiniApp, isMobile, friends = [], servers = [], onUserClick = () => {} }) => {
    const { user: currentUser } = useAuth();
    const [activeTab, setActiveTab] = useState<'all' | 'bots' | 'miniapps'>('all');
    const [showcaseData, setShowcaseData] = useState<{ bots: any[], miniApps: any[] }>({ bots: [], miniApps: [] });
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [userServers, setUserServers] = useState<any[]>([]);
    const [showServerSelect, setShowServerSelect] = useState<string | null>(null);
    const { alert, prompt } = useDialog();

    const reportItem = async (type: 'bot' | 'miniapp', id: string, name: string) => {
        const description = await prompt(`Пожаловаться на «${name}». Опиши проблему:`, '');
        if (!description) return;
        try {
            await axios.post('/api/moderation/report', {
                [type === 'bot' ? 'userId' : 'miniAppId']: id,
                reason: 'inappropriate_content',
                description,
            });
            await alert('Спасибо! Жалоба отправлена модераторам.');
        } catch (e: any) {
            await alert('Не удалось отправить жалобу: ' + (e?.response?.data?.message || 'ошибка'));
        }
    };

    useEffect(() => {
        const fetchData = async () => {
            try {
                const [showcaseRes, serversRes] = await Promise.all([
                    axios.get('/api/showcase'),
                    axios.get('/api/servers/me')
                ]);
                setShowcaseData(showcaseRes.data);
                setUserServers(serversRes.data);
            } catch (err) {
                console.error('Failed to fetch showcase data', err);
            } finally {
                setLoading(false);
            }
        };
        fetchData();
    }, []);

    const addBotToServer = async (botId: string, serverId: string) => {
        if (adding) return;
        setAdding(true);
        picker.current?.close();
        try {
            await axios.post(`/api/bots/${botId}/add-to-server`, { serverId });
            await alert('Бот успешно добавлен на сервер!');
        } catch (e: any) {
            await alert(e.response?.data?.message || 'Ошибка при добавлении бота');
        } finally {
            setAdding(false);
        }
    };

    const [slide, setSlide] = useState(0);
    const { reduceMotion } = useAppearance();
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const [touching, setTouching] = useState(false);
    const listRef = React.useRef<HTMLDivElement>(null);
    const picker = React.useRef<HTMLDialogElement>(null);
    const [adding, setAdding] = useState(false);
    const query = searchQuery.trim().toLowerCase();
    const entries = [
        ...showcaseData.miniApps.map(item => ({ item, bot: false, name: item.name, bio: item.description })),
        ...showcaseData.bots.map(item => ({ item, bot: true, name: item.username, bio: item.bio }))
    ].filter(({ bot, name, bio }) =>
        (activeTab === 'all' || bot === (activeTab === 'bots')) &&
        (!query || [name, bio].some(s => s?.toLowerCase().includes(query))));
    type Entry = typeof entries[number];
    const picks = [...entries].sort((a,b) =>
        Number(!!b.item.banner) - Number(!!a.item.banner) ||
        Number(!!b.item.avatar) - Number(!!a.item.avatar) ||
        String(b.item.createdAt).localeCompare(String(a.item.createdAt))
    ).slice(0, 6);
    const index = slide % Math.max(1, picks.length);
    const feature = !query && picks[index];
    const sections = [
        { title: 'Мини-приложения', items: entries.filter(e => !e.bot) },
        { title: 'Боты', items: entries.filter(e => e.bot) },
    ];
    useEffect(() => {
        setSlide(0);
        setHovered(false);
        setFocused(false);
        setTouching(false);
        listRef.current?.scrollTo(0, 0);
    }, [activeTab, searchQuery]);

    useEffect(() => {
        if (reduceMotion || query || loading || picks.length < 2 || showServerSelect || hovered || focused || touching) return;
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
        let timer: number;
        const schedule = () => {
            window.clearTimeout(timer);
            if (document.hidden || motion.matches) return;
            timer = window.setTimeout(() => setSlide(i => (i + 1) % picks.length), 2000);
        };
        schedule();
        document.addEventListener('visibilitychange', schedule);
        motion.addEventListener('change', schedule);
        return () => {
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', schedule);
            motion.removeEventListener('change', schedule);
        };
    }, [slide, activeTab, picks.length, query, loading, showServerSelect, hovered, focused, touching, reduceMotion]);

    const open = ({ bot, item }: Entry) => {
        if (!bot) return onOpenMiniApp(item);
        setShowServerSelect(item._id);
        picker.current?.showModal();
    };
    const icon = ({ bot, item }: Entry) => (
        <span className="sc-icon" aria-hidden="true">
            {bot ? <BotIcon size={28} color="currentColor" /> : <LayoutGridIcon size={26} color="currentColor" />}
            {item.avatar && <img key={item.avatar} src={getFullUrl(item.avatar)!} alt="" onError={e => e.currentTarget.hidden = true} />}
        </span>
    );
    const accent = ({item}: Entry) => ({
        '--hue': [219, 263, 172, 335, 195, 32][Array.from(String(item._id)).reduce((sum,c) => sum + c.charCodeAt(0), 0) % 6]
    } as React.CSSProperties);
    const step = (n: number) => setSlide((index + n + picks.length) % picks.length);
    const touch = React.useRef<number | null>(null);

    return (
        <div className="showcase-panel">
            <div className="showcase-main-container">
                <div className="showcase-left-section">
                    <header className="showcase-header">
                        <h1 className="showcase-header__title">Витрина</h1>
                        <label className="sc-search">
                            <SearchIcon size={17} color="currentColor" />
                            <input type="search" aria-label="Поиск по витрине" placeholder="Поиск по витрине"
                                value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
                        </label>
                    </header>
                    <nav className="sc-filters" aria-label="Категории витрины">
                        {(['all', 'miniapps', 'bots'] as const).map(tab =>
                            <button key={tab} aria-pressed={activeTab === tab} onClick={() => setActiveTab(tab)}>
                                {{ all: 'Все', miniapps: 'Мини-приложения', bots: 'Боты' }[tab]}
                            </button>)}
                    </nav>
                    <div className="showcase-list custom-scrollbar" ref={listRef}>
                        {loading ? <div className="showcase-loading">Загрузка витрины…</div> :
                        !entries.length ? <div className="showcase-empty">
                            <SearchIcon size={32} /><p>{query ? 'Ничего не найдено' : 'Здесь пока пусто'}</p>
                            {query && <button className="settings-btn secondary" onClick={() => setSearchQuery('')}>Сбросить поиск</button>}
                        </div> : <>
                            {feature && <div className="sc-stage"
                                onPointerEnter={e => { if (e.pointerType === 'mouse') setHovered(true); }}
                                onPointerLeave={() => setHovered(false)}
                                onFocus={e => setFocused(e.target.matches(':focus-visible'))}
                                onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}
                                onTouchStart={e => { setTouching(true); touch.current = e.touches[0].clientX; }}
                                onTouchCancel={() => { setTouching(false); touch.current = null; }}
                                onTouchEnd={e => {
                                    setTouching(false);
                                    const dx = e.changedTouches[0].clientX - (touch.current ?? e.changedTouches[0].clientX);
                                    if (Math.abs(dx) > 60) step(dx < 0 ? 1 : -1);
                                    touch.current = null;
                                }}>
                                {picks.map((feature, i) => <div key={feature.item._id} className="sc-slide"
                                    style={accent(feature)} aria-hidden={i !== index}>
                                    {feature.item.banner && <img className="sc-banner" src={getFullUrl(feature.item.banner)!} alt="" onError={e => e.currentTarget.hidden = true} />}
                                    <div className="sc-orbit">{icon(feature)}</div>
                                    <div className="sc-copy">
                                        <span>{feature.bot ? 'Бот для сервера' : 'Мини-приложение'}</span>
                                        <h2>{feature.name}</h2>
                                        {feature.bio && <p>{feature.bio}</p>}
                                        <button disabled={i !== index} onClick={() => open(feature)}>
                                            {feature.bot ? 'Добавить на сервер' : 'Открыть'}
                                            {feature.bot ? <PlusIcon size={17} color="currentColor" /> : <ChevronRightIcon size={17} color="currentColor" />}
                                        </button>
                                    </div>
                                </div>)}
                                {picks.length > 1 && <div className="sc-switch">
                                    <span>{index + 1} / {picks.length}</span>
                                    <button aria-label="Предыдущая обложка" onClick={() => step(-1)}><ChevronLeftIcon size={18} color="currentColor" /></button>
                                    <button aria-label="Следующая обложка" onClick={() => step(1)}><ChevronRightIcon size={18} color="currentColor" /></button>
                                </div>}
                            </div>}
                            {sections.map(({title, items}) => items.length > 0 && <section key={title} className="sc-section">
                                <h2>{title} <small>{items.length}</small></h2>
                                <div className="sc-rows">
                                    {items.map(entry => <article key={entry.item._id} style={accent(entry)}>
                                        <button className="sc-entry" onClick={() => open(entry)}>
                                            {icon(entry)}
                                            <span className="sc-info">
                                                <strong>{entry.name}</strong>
                                                {entry.bio && <span title={entry.bio}>{entry.bio}</span>}
                                            </span>
                                            <span className="sc-launch">{entry.bot ? 'Добавить' : 'Открыть'}</span>
                                        </button>
                                        <button className="sc-report" title="Пожаловаться" aria-label={`Пожаловаться на ${entry.name}`}
                                            onClick={() => reportItem(entry.bot ? 'bot' : 'miniapp', entry.item._id, entry.name)}>
                                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
                                                <path d="M4 22V4c6-5 10 5 16-1v11c-6 6-10-4-16 1"/>
                                            </svg>
                                        </button>
                                    </article>)}
                                </div>
                            </section>)}
                        </>}
                    </div>
                    <dialog className="sc-picker" ref={picker} aria-label="Выберите сервер"
                        onKeyDown={e => {
                            if (e.key === 'Escape') {
                                e.stopPropagation();
                                picker.current?.close();
                            }
                        }}
                        onClose={() => setShowServerSelect(null)}
                        onClick={e => { if (e.target === e.currentTarget) picker.current?.close(); }}>
                        <div className="sc-picker-content">
                            <h2>Выберите сервер</h2>
                            <p>{showcaseData.bots.find(b => b._id === showServerSelect)?.username}</p>
                            {userServers.map(server => <button key={server._id} disabled={adding}
                                onClick={() => showServerSelect && addBotToServer(showServerSelect, server._id)}>
                                {server.icon ? <img src={getFullUrl(server.icon)!} alt="" /> : <span>{server.name[0]}</span>}
                                {server.name}
                            </button>)}
                            {!userServers.length && <p>У вас пока нет серверов</p>}
                            <button onClick={() => picker.current?.close()}>Отмена</button>
                        </div>
                    </dialog>
                </div>
                {!isMobile && <ActiveContacts friends={currentUser ? [...friends, currentUser] : friends}
                    servers={servers} onUserClick={onUserClick} />}
            </div>
        </div>
    );
};

export default ShowcaseView;
