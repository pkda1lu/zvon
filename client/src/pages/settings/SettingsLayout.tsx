import ProblemReportModal from '../../components/ProblemReportModal';
import CloseButton from '../../components/CloseButton';
import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { heavyModalVariants, heavyModalTransition, tabSwapVariants, tabSwapTransition, backdropMotion, popMotion } from '../../animations/transitions';
import { useFreezeAppBackground } from '../../animations/useFreezeAppBackground';
import './Settings.css';
import { 
    ShieldIcon, 
    PaletteIcon, 
    ChatIcon, 
    KeyboardIcon, 
    MonitorIcon, 
    PlusIcon, 
    UsersIcon,
    BotIcon,
    SpeakerIcon,
    GamepadIcon,
    MonitorIcon as AdvancedIcon,
    CheckIcon,
    LayoutGridIcon,
    SmartphoneIcon,
    MonitorIcon as AdminIcon,
    LogOutIcon,
    LockIcon,
    EyeIcon,
    GlobeIcon,
    MicIcon,
    MaximizeIcon,
    VideoIcon,
    SettingsIcon,
    DocumentIcon,
    BarChartIcon,
    PhoneIcon,
    GestureIcon,
    InfoIcon,
    HistoryIcon,
    BellIcon,
    RoadmapIcon,
    LinkIcon
} from '../../components/Icons';
const ProfileSettings = React.lazy(() => import('./ProfileSettings'));
const ServerProfilesSettings = React.lazy(() => import('./ServerProfilesSettings'));
const AccountSettings = React.lazy(() => import('./AccountSettings'));
const DevicesSettings = React.lazy(() => import('./DevicesSettings'));
const ConnectedAppsSettings = React.lazy(() => import('./ConnectedAppsSettings'));
const PrivacySettings = React.lazy(() => import('./PrivacySettings'));
const AppearanceSettings = React.lazy(() => import('./AppearanceSettings'));
const ChatSettings = React.lazy(() => import('./ChatSettings'));
const ModerationHistorySettings = React.lazy(() => import('./ModerationHistorySettings'));
const NotificationsSettings = React.lazy(() => import('./NotificationsSettings'));
const OptimizationSettings = React.lazy(() => import('./OptimizationSettings'));
const LanguageSettings = React.lazy(() => import('./LanguageSettings'));
const BotsSettings = React.lazy(() => import('./BotsSettings'));
const MiniAppsSettings = React.lazy(() => import('./MiniAppsSettings'));
const VoiceSettings = React.lazy(() => import('./VoiceSettings'));
const CallSettings = React.lazy(() => import('./CallSettings'));
const KeybindsSettings = React.lazy(() => import('./KeybindsSettings'));
const GestureSettings = React.lazy(() => import('./GestureSettings'));
const AccessibilitySettings = React.lazy(() => import('./AccessibilitySettings'));
const ScalingSettings = React.lazy(() => import('./ScalingSettings'));
const ActivitySettings = React.lazy(() => import('./ActivitySettings'));
const WindowsSettings = React.lazy(() => import('./WindowsSettings'));
const StreamerSettings = React.lazy(() => import('./StreamerSettings'));
const OverlaySettings = React.lazy(() => import('./OverlaySettings'));
const AdvancedSettings = React.lazy(() => import('./AdvancedSettings'));
const ModerationMail = React.lazy(() => import('./ModerationMail'));
const ModerationSettings = React.lazy(() => import('./ModerationSettings'));
const AdminUsersSettings = React.lazy(() => import('./AdminUsersSettings'));
const VerificationPanel = React.lazy(() => import('../../components/VerificationPanel'));
const WinterRecap = React.lazy(() => import('../../components/WinterRecap'));
const AdminStatsSettings = React.lazy(() => import('./AdminStatsSettings'));
const AdminInfraSettings = React.lazy(() => import('./AdminInfraSettings'));
const AdminActionsSettings = React.lazy(() => import('./AdminActionsSettings'));
const AdminBrandingSettings = React.lazy(() => import('./AdminBrandingSettings'));
const AppVersionSettings = React.lazy(() => import('./AppVersionSettings'));
const AppChangelogSettings = React.lazy(() => import('./AppChangelogSettings'));
const AppRoadmapSettings = React.lazy(() => import('./AppRoadmapSettings'));
import { useAuth } from '../../contexts/AuthContext';
import { useWindowSettings } from '../../contexts/WindowSettingsContext';
import { useGestureSettings } from '../../contexts/GestureSettingsContext';

interface SettingsLayoutProps {
    isOpen: boolean;
    onClose: () => void;
    initialTab?: string;
    initialData?: any;
}

const SettingsTabFallback: React.FC = () => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', minHeight: '300px' }}>
        <div className="loading-spinner-rings"><div></div><div></div><div></div><div></div></div>
    </div>
);

const SettingsLayout: React.FC<SettingsLayoutProps> = ({ isOpen, onClose, initialTab = 'profile', initialData }) => {
    const [showReport, setShowReport] = React.useState(false);
    const [activeTab, setActiveTab] = React.useState(initialTab);
    const [pendingTab, setPendingTab] = React.useState<string | null>(null);
    const [isSidebarExpanded, setIsSidebarExpanded] = React.useState(false);
    const [isMobile, setIsMobile] = React.useState(() => typeof window !== 'undefined' && window.innerWidth < 768);
    const [serverProfileTarget, setServerProfileTarget] = React.useState<{ targetUserId?: string; targetUser?: any; serverId?: string } | null>(null);

    const { user, logout } = useAuth();
    const { streamerModeEnabled, confirmSettingsAccess } = useWindowSettings();
    const { settings: gestureSettings } = useGestureSettings();

    React.useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    React.useEffect(() => {
        if (isOpen) {
            setActiveTab(initialTab);
            setIsSidebarExpanded(false);
            if (initialData?.targetUserId) {
                setServerProfileTarget({
                    targetUserId: initialData.targetUserId,
                    targetUser: initialData.targetUser,
                    serverId: initialData.serverId
                });
            } else {
                setServerProfileTarget(null);
            }
        } else {
            setServerProfileTarget(null);
        }
    }, [isOpen, initialTab, initialData]);

    const handleClose = React.useCallback(() => {
        setServerProfileTarget(null);
        onClose();
    }, [onClose]);

    React.useEffect(() => {
        if (!isOpen) return;
        const handleKeybindAction = (e: any) => {
            if (e.detail?.action === 'close-window') {
                handleClose();
            }
        };
        window.addEventListener('zvon-keybind-action', handleKeybindAction);
        return () => {
            window.removeEventListener('zvon-keybind-action', handleKeybindAction);
        };
    }, [isOpen, handleClose]);
    
    const isWindows = !!(window as any).electron;
    const isModerator = user?.role === 'admin' || user?.role === 'moderator';

    const touchStartRef = React.useRef<{ x: number; y: number; t: number } | null>(null);

    useFreezeAppBackground(isOpen);

    if (!isOpen) return null;
    if (activeTab === 'rewind-2026') {
        return <React.Suspense fallback={null}><WinterRecap onClose={handleClose} /></React.Suspense>;
    }

    const handleTabChange = (id: string) => {
        if (isMobile) setIsSidebarExpanded(false);
        if (id !== 'server-profiles') {
            setServerProfileTarget(null);
        }
        const sensitiveTabs = ['account', 'devices', 'connected-apps', 'bots', 'miniapps'];
        if (streamerModeEnabled && confirmSettingsAccess && sensitiveTabs.includes(id)) {
            setPendingTab(id);
        } else {
            setActiveTab(id);
        }
    };

    const confirmTabChange = () => {
        if (pendingTab) {
            if (pendingTab !== 'server-profiles') {
                setServerProfileTarget(null);
            }
            setActiveTab(pendingTab);
            setPendingTab(null);
        }
    };

    const renderContent = () => {
        switch (activeTab) {
            case 'profile': return <ProfileSettings />;
            case 'server-profiles': return (
                <ServerProfilesSettings
                    key={serverProfileTarget?.targetUserId || 'self'}
                    initialServerId={serverProfileTarget?.serverId || initialData?.serverId}
                    targetUserId={serverProfileTarget?.targetUserId}
                    targetUser={serverProfileTarget?.targetUser}
                />
            );
            case 'account': return <AccountSettings />;
            case 'devices': return <DevicesSettings />;
            case 'connected-apps': return <ConnectedAppsSettings />;
            case 'privacy': return <PrivacySettings />;
            case 'appearance': return <AppearanceSettings />;
            case 'chat': return <ChatSettings />;
            case 'moderation-history': return <ModerationHistorySettings />;
            case 'notifications': return <NotificationsSettings />;
            case 'optimization': return <OptimizationSettings />;
            case 'language': return <LanguageSettings />;
            case 'bots': return <BotsSettings />;
            case 'miniapps': return <MiniAppsSettings />;
            case 'voice': return <VoiceSettings />;
            case 'calls': return <CallSettings />;
            case 'keybinds': return <KeybindsSettings />;
            case 'gestures': return <GestureSettings />;
            case 'accessibility': return <AccessibilitySettings />;
            case 'scaling': return <ScalingSettings />;
            case 'activity': return <ActivitySettings />;
            case 'streamer': return <StreamerSettings />;
            case 'overlay': return <OverlaySettings />;
            case 'windows-actions': return <WindowsSettings />;
            case 'advanced': return <AdvancedSettings />;
            case 'moderation-reports': return isModerator ? <ModerationSettings section="reports" focus={initialData?.focus} /> : null;
            case 'moderation-problems': return isModerator ? <ModerationSettings section="problems" focus={initialData?.focus} /> : null;
            case 'moderation-verification': return isModerator ? <div className="settings-content-inner"><VerificationPanel moderation /></div> : null;
            case 'moderation-marketplace': return isModerator ? <ModerationSettings section="marketplace" /> : null;
            case 'moderation-posts': return isModerator ? <ModerationSettings section="posts" /> : null;
            case 'moderation-vlyneid': return isModerator ? <ModerationSettings section="vlyneid" focus={initialData?.focus} /> : null;
            case 'moderation-awards': return isModerator ? <ModerationSettings section="awards" /> : null;
            case 'moderation-mail': return isModerator ? <ModerationMail /> : null;
            case 'moderation': return isModerator ? <ModerationSettings focus={initialData?.focus} /> : null;
            case 'admin-users': return <AdminUsersSettings />;
            case 'admin-stats': return <AdminStatsSettings />;
            case 'admin-infra': return <AdminInfraSettings />;
            case 'admin-actions': return <AdminActionsSettings />;
            case 'admin-branding': return <AdminBrandingSettings />;
            case 'app-version': return <AppVersionSettings />;
            case 'app-changelog': return <AppChangelogSettings />;
            case 'app-roadmap': return <AppRoadmapSettings />;
            default: return <ProfileSettings />;
        }
    };

    const NavItem = ({ id, label, icon: Icon }: any) => (
        <div className={`settings-sidebar-item ${activeTab === id ? 'active' : ''}`} onClick={() => handleTabChange(id)} title={label}>
            <div className="sidebar-item-content">
                <Icon size={18} />
                {(!isMobile || isSidebarExpanded) && <span>{label}</span>}
            </div>
            {activeTab === id && (!isMobile || isSidebarExpanded) && <div className="active-indicator" />}
        </div>
    );

    const CategoryHeader = ({ children }: { children: React.ReactNode }) => {
        if (isMobile && !isSidebarExpanded) return null;
        return <div className="settings-sidebar-header">{children}</div>;
    };

    const Divider = () => {
        if (isMobile && !isSidebarExpanded) return <div className="settings-sidebar-divider-collapsed" />;
        return <div className="settings-sidebar-divider" />;
    };

    const handleTouchStart = (e: React.TouchEvent) => {
        if (!isMobile || !gestureSettings.enabled) return;
        const t = e.touches[0];
        touchStartRef.current = { x: t.clientX, y: t.clientY, t: Date.now() };
    };
    const handleTouchEnd = (e: React.TouchEvent) => {
        if (!isMobile || !gestureSettings.enabled || !touchStartRef.current) return;
        const start = touchStartRef.current;
        touchStartRef.current = null;
        const end = e.changedTouches[0];
        const dx = end.clientX - start.x;
        const dy = end.clientY - start.y;
        const dt = Date.now() - start.t;
        if (dt > 600) return;

        const threshold = gestureSettings.swipeSensitivity === 'low' ? 120 : gestureSettings.swipeSensitivity === 'high' ? 20 : 50;

        if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.2) return;

        let actionTriggered = false;
        if (dx > 0 && !isSidebarExpanded) {
            setIsSidebarExpanded(true);
            actionTriggered = true;
        } else if (dx < 0 && isSidebarExpanded) {
            setIsSidebarExpanded(false);
            actionTriggered = true;
        }

        const hasUserActivation = typeof navigator !== 'undefined' && 
            ('userActivation' in navigator ? (navigator as any).userActivation?.isActive : true);

        if (actionTriggered && gestureSettings.hapticFeedback && hasUserActivation && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try { 
                navigator.vibrate(15); 
            } catch (e) {
                // Игнорируем ошибки блокировки браузером при отсутствии тапа/клика
            }
        }
    };

    return (
        <motion.div
            className="settings-overlay"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            variants={heavyModalVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={heavyModalTransition}
        >
            <div className={`settings-sidebar ${isMobile ? 'mobile-collapsed' : ''} ${isSidebarExpanded ? 'mobile-expanded' : ''}`}>
                {isMobile && (
                    <button
                        className="settings-sidebar-toggle-btn"
                        onClick={() => setIsSidebarExpanded(!isSidebarExpanded)}
                        title={isSidebarExpanded ? "Свернуть меню" : "Раскрыть меню"}
                    >
                        {isSidebarExpanded ? (
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <line x1="18" y1="6" x2="6" y2="18" />
                                <line x1="6" y1="6" x2="18" y2="18" />
                            </svg>
                        ) : (
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                <line x1="3" y1="12" x2="21" y2="12" />
                                <line x1="3" y1="6" x2="21" y2="6" />
                                <line x1="3" y1="18" x2="21" y2="18" />
                            </svg>
                        )}
                    </button>
                )}

                <CategoryHeader>Мой профиль</CategoryHeader>
                <NavItem id="profile" label="Общий профиль" icon={UsersIcon} />
                <NavItem id="server-profiles" label="Профили на серверах" icon={LayoutGridIcon} />

                <Divider />
                <CategoryHeader>Безопасность</CategoryHeader>
                <NavItem id="account" label="Учётная запись" icon={ShieldIcon} />
                <NavItem id="devices" label="Устройства" icon={SmartphoneIcon} />
                <NavItem id="connected-apps" label="Подключённые приложения" icon={LinkIcon} />
                <NavItem id="privacy" label="Приватность" icon={EyeIcon} />

                <Divider />
                <CategoryHeader>Интерфейс</CategoryHeader>
                <NavItem id="appearance" label="Внешний вид" icon={PaletteIcon} />
                <NavItem id="chat" label="Чаты" icon={ChatIcon} />
                <NavItem id="notifications" label="Уведомления" icon={BellIcon} />
                <NavItem id="calls" label="Звонки" icon={PhoneIcon} />
                <NavItem id="optimization" label="Оптимизация" icon={SettingsIcon} />
                <NavItem id="language" label="Язык и время" icon={GlobeIcon} />

                <Divider />
                <CategoryHeader>Приложения</CategoryHeader>
                <NavItem id="bots" label="Мои боты" icon={BotIcon} />
                <NavItem id="miniapps" label="Мои мини-приложения" icon={LayoutGridIcon} />

                <Divider />
                <CategoryHeader>Взаимодействие</CategoryHeader>
                <NavItem id="voice" label="Голос и видео" icon={MicIcon} />
                {!isMobile && <NavItem id="keybinds" label="Горячие клавиши" icon={KeyboardIcon} />}
                {isMobile && <NavItem id="gestures" label="Жесты" icon={GestureIcon} />}

                <Divider />
                <CategoryHeader>Специальные возможности</CategoryHeader>
                <NavItem id="accessibility" label="Экранный диктор" icon={SpeakerIcon} />
                <NavItem id="scaling" label="Масштабирование" icon={MaximizeIcon} />

                {isWindows && (
                    <>
                        <Divider />
                        <CategoryHeader>Настройки Windows</CategoryHeader>
                        <NavItem id="activity" label="Активность" icon={GamepadIcon} />
                        <NavItem id="streamer" label="Режим стримера" icon={VideoIcon} />
                        <NavItem id="overlay" label="Оверлей" icon={EyeIcon} />
                        <NavItem id="windows-actions" label="Действия" icon={MonitorIcon} />
                        <NavItem id="advanced" label="Расширенные" icon={SettingsIcon} />
                    </>
                )}

                {isModerator && (
                    <>
                        <Divider />
                        <CategoryHeader>Модерация</CategoryHeader>
                        <NavItem id="moderation-reports" label="Жалобы" icon={ShieldIcon} />
                        <NavItem id="moderation-problems" label="Проблемы" icon={ChatIcon} />
                        <NavItem id="moderation-verification" label="Верификация" icon={ShieldIcon} />
                        <NavItem id="moderation-marketplace" label="Витрина" icon={LayoutGridIcon} />
                        <NavItem id="moderation-posts" label="Публикации" icon={DocumentIcon} />
                        <NavItem id="moderation-vlyneid" label="Заявки Vlyne ID" icon={LinkIcon} />
                        <NavItem id="moderation-awards" label="Награды" icon={CheckIcon} />
                        <NavItem id="moderation-mail" label="Входящая почта" icon={BellIcon} />
                        <Divider />
                        <CategoryHeader>Администрирование</CategoryHeader>
                        <NavItem id="admin-users" label="Пользователи и сервера" icon={UsersIcon} />
                        <NavItem id="admin-stats" label="Статистика" icon={BarChartIcon} />
                        <NavItem id="admin-actions" label="Журнал действий" icon={DocumentIcon} />
                        <NavItem id="admin-infra" label="Инфраструктура" icon={GlobeIcon} />
                        <NavItem id="admin-branding" label="Брендинг" icon={PaletteIcon} />
                    </>
                )}
                
                <Divider />
                <CategoryHeader>О приложении</CategoryHeader>
                <NavItem id="moderation-history" label="Мои обращения" icon={DocumentIcon} />
                <NavItem id="rewind-2026" label="Итоги 2026" icon={DocumentIcon} />
                <NavItem id="app-version" label="Текущая версия" icon={InfoIcon} />
                <NavItem id="app-changelog" label="История обновлений" icon={HistoryIcon} />
                <NavItem id="app-roadmap" label="План разработки" icon={RoadmapIcon} />
                <button type="button" className="settings-sidebar-item" onClick={() => setShowReport(true)} aria-label="Сообщить о проблеме" title="Сообщить о проблеме">
                    <div className="sidebar-item-content"><ChatIcon size={18} />{(!isMobile || isSidebarExpanded) && <span>Сообщить о проблеме</span>}</div>
                </button>

                <Divider />
                <div className="settings-sidebar-item logout" onClick={logout} title="Выйти из аккаунта">
                    <div className="sidebar-item-content">
                        <LogOutIcon size={18} />
                        {(!isMobile || isSidebarExpanded) && <span>Выйти из аккаунта</span>}
                    </div>
                </div>
            </div>

            <div className="settings-content-wrapper">
                <ProblemReportModal isOpen={showReport} onClose={() => setShowReport(false)} />
                <React.Suspense fallback={<SettingsTabFallback />}>
                    <motion.div
                        key={activeTab}
                        className="settings-tab-swap"
                        variants={tabSwapVariants}
                        initial="initial"
                        animate="animate"
                        transition={tabSwapTransition}
                    >
                        {renderContent()}
                    </motion.div>
                </React.Suspense>
            </div>

            {!isMobile && (
                <div className="settings-close-rail">
                    <CloseButton onClick={handleClose} />
                </div>
            )}

            <AnimatePresence>
            {pendingTab && (
                <motion.div key="streamer-confirm" className="settings-modal-overlay zv-dialog-overlay" {...backdropMotion}>
                    <motion.div className="settings-modal-glass zv-dialog-surface" {...popMotion}>
                        <div style={{ textAlign: 'center', marginBottom: '20px' }}>
                            <div style={{ 
                                width: '60px', 
                                height: '60px', 
                                borderRadius: '50%', 
                                background: 'rgba(255, 71, 87, 0.1)', 
                                display: 'flex', 
                                alignItems: 'center', 
                                justifyContent: 'center',
                                margin: '0 auto 16px',
                                border: '1px solid var(--danger)'
                            }}>
                                <LockIcon size={30} color="var(--danger)" />
                            </div>
                            <h3 style={{ fontSize: '20px', fontWeight: 800, color: '#fff' }}>Режим стримера включен</h3>
                            <p className="settings-description" style={{ marginTop: '10px' }}>
                                Вы пытаетесь открыть раздел настроек, который может содержать личную информацию (почту, токены, список устройств). 
                                Вы уверены, что хотите продолжить?
                            </p>
                        </div>
                        <div className="modal-actions" style={{ justifyContent: 'stretch' }}>
                            <button className="settings-btn secondary" style={{ flex: 1 }} onClick={() => setPendingTab(null)}>Отмена</button>
                            <button className="settings-btn danger" style={{ flex: 1.2 }} onClick={confirmTabChange}>Показать настройки</button>
                        </div>
                    </motion.div>
                </motion.div>
            )}
            </AnimatePresence>
        </motion.div>
    );
};

export default SettingsLayout;
