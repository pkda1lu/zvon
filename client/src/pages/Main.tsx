import { useFriendGameNotifications } from '../utils/useFriendGameNotifications';
import React, { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { isGroupDM } from '../utils/dm';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import { useVoice } from '../contexts/VoiceContext';
import axios from 'axios';
import { createPortal } from 'react-dom';
import { Server, Channel, Message, DirectMessage, User, MiniApp } from '../types';
import { chatCache } from '../utils/chatCache';
import { useReadStates } from '../utils/useReadStates';
import { restoreOutbox } from '../utils/outbox';
import QuickSwitcher from '../components/QuickSwitcher';
import Sidebar from '../components/Sidebar';
import ServerSidebar from '../components/ServerSidebar';
import ActiveVoiceOverlay from '../components/ActiveVoiceOverlay';
import DMSidebar from '../components/DMSidebar';
import ServerMembers from '../components/ServerMembers';
import { SOUNDS, soundManager } from '../utils/sounds';
import { addRecentMiniApp } from '../utils/recentMiniApps';
import { getBrand } from '../utils/branding';
import { useNotifications } from '../contexts/NotificationContext';
import { useDialog } from '../contexts/DialogContext';
import { useInbox, InboxItem } from '../contexts/InboxContext';
import { useNavigate } from 'react-router-dom';
import { setNavIntent, OPEN_NOTIFICATION_EVENT } from '../utils/navIntents';
import { useWindowSettings } from '../contexts/WindowSettingsContext';
import { useMediaStatus } from '../utils/mediaStatus';
import Snowfall from '../components/Snowfall';
import { useGestureSettings } from '../contexts/GestureSettingsContext';
import VerificationWarning from '../components/VerificationWarning';
import PostAnnouncements from '../components/posts/PostAnnouncements';
import { ChatIcon, UsersIcon, LayoutGridIcon, SettingsIcon, BellIcon } from '../components/Icons';
import { AnimatePresence, motion } from 'framer-motion';
import {
  sidebarSwapVariants,
  contentSwapVariants,
  innerKeyVariants,
  iosSpring,
  iosFade,
} from '../animations/transitions';
import './Main.css';
import '../styles/chat-appearance.css';
import '../styles/mobile-overlays.css';

import { useAppearance } from '../contexts/AppearanceContext';

// Тяжёлые экраны и модалки грузим лениво: они открываются по действию
// пользователя, а не при первом рендере. Это уносит из основного чанка Main
// (и из Main.css) настройки сервера/пользователя, витрину, мини-приложения
// и 3D-комнату вместе с их стилями.
// ChannelView и VoiceChannelView вынесены в отдельные чанки прежде всего
// ради их CSS (41 КБ и 20 КБ), который иначе лежит в общем AuthedApp.css.
// ChannelView нужен почти сразу после старта (Main восстанавливает последний
// канал из localStorage), поэтому ниже он префетчится на монтировании —
// чанк успевает скачаться параллельно с запросом списка серверов.
const ChannelView = React.lazy(() => import('../components/ChannelView'));
const VoiceChannelView = React.lazy(() => import('../components/VoiceChannelView'));

// Основные вкладки контента: не нужны в момент первой отрисовки, но пользователь
// заходит в них часто, поэтому чанки подогреваются на простое (см. эффект
// префетча в Main). VoiceCall и UserProfileCard — чисто по требованию.
const FriendsPanel = React.lazy(() => import('../components/FriendsPanel'));
const DMView = React.lazy(() => import('../components/DMView'));
const VoiceCall = React.lazy(() => import('../components/VoiceCall'));
const UserProfileCard = React.lazy(() => import('../components/UserProfileCard'));

const Room3DView = React.lazy(() => import('../components/Room3DView'));
const ShowcaseView = React.lazy(() => import('../components/ShowcaseView'));
const MiniAppContainer = React.lazy(() => import('../components/MiniAppContainer'));
const ServerSettingsLayout = React.lazy(() => import('../pages/serverSettings/ServerSettingsLayout'));
const ServerProfileCard = React.lazy(() => import('../components/ServerProfileCard'));
const UserServerProfileModal = React.lazy(() => import('../components/UserServerProfileModal'));
const JoinServerModal = React.lazy(() => import('../components/JoinServerModal'));
const ServerInviteModal = React.lazy(() => import('../components/ServerInviteModal'));
const ForwardMessageModal = React.lazy(() => import('../components/ForwardMessageModal'));
const SettingsModal = React.lazy(() => import('../components/SettingsModal'));
const Inbox = React.lazy(() => import('../components/Inbox'));
const CreateGroupDMModal = React.lazy(() => import('../components/CreateGroupDMModal'));

// Заглушка на время подгрузки чанка для полноэкранных вкладок — держит место
// в раскладке, чтобы контент не «прыгал».
const LazyViewFallback: React.FC = () => (
  <div className="content-inner-layer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' }}>
    <div className="loading-spinner-rings"><div></div><div></div><div></div><div></div></div>
  </div>
);

// Оверлеи (модалки) ничего не занимают в потоке — пока грузится чанк,
// показывать нечего, поэтому fallback пустой. Отдельная граница на каждую
// модалку, чтобы загрузка одной не гасила остальные.
const LazyOverlay: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Suspense fallback={null}>{children}</Suspense>
);

// Вынесено на уровень модуля: инлайновый литерал создавал новый объект на
// каждый рендер Main и ломал React.memo у сайдбаров.
const FULL_WIDTH_STYLE: React.CSSProperties = { width: '100%' };

const Main: React.FC = () => {
  const { user, logout, updateUser, updateGlobalUser } = useAuth();
  const { pageScales, interfaceScale, snow, reduceMotion, performanceMode } = useAppearance();
  const brand = getBrand();
  const { socket } = useSocket();
  const { activeChannelId, leaveChannel } = useVoice();
  const { addNotification } = useNotifications();
  const { alert: showAlert, confirm: customConfirm } = useDialog();
  const { unreadCount: inboxUnreadCount, addItem: addInboxItem } = useInbox();

  // Достаём текст ошибки старта ЛС (например, ограничение приватности получателя)
  // и показываем его пользователю.
  const reportDMError = (error: any) => {
    const msg = error?.response?.data?.message;
    if (error?.response?.status === 403 && msg) {
      showAlert(msg, 'Не удалось начать переписку');
    }
  };
  const { streamerModeEnabled, changeStatusToStreaming, activityDetectionEnabled } = useWindowSettings();
  const { settings: gestureSettings } = useGestureSettings();

  // Канал, к которому надо перейти по уведомлению, но серверы ещё не загружены.
  const pendingChannelRef = useRef<string | null>(null);

  const applyPendingChannel = useCallback(() => {
    const channelId = pendingChannelRef.current;
    if (!channelId) return;
    const srv = serversRef.current.find(s => s.channels?.some(c => c._id === channelId));
    if (!srv) return; // серверы ещё не приехали — попробуем снова, когда приедут
    pendingChannelRef.current = null;
    const ch = srv.channels.find(c => c._id === channelId);
    setSelectedServer(srv);
    if (ch) setSelectedChannel(ch);
    setSelectedDM(null);
    setShowFriends(false);
    setShowShowcase(false);
    setMobileView('content');
  }, []);

  // --- Переходы по клику на push-уведомление ---
  //
  // Service worker при клике фокусирует существующее окно и присылает
  // { type: 'notification-click', url }, а при холодном старте приложение просто
  // открывается по этому url. Поэтому обрабатываем оба пути: сообщение от
  // воркера и параметры запроса при монтировании.
  //
  // Без этого ссылки в уведомлениях были бы декоративными: клик открывал бы
  // приложение, но не переход к нужному чату.
  useEffect(() => {
    const openTarget = (rawUrl: string) => {
      let params: URLSearchParams;
      try {
        params = new URL(rawUrl, window.location.origin).searchParams;
      } catch {
        return;
      }

      const dmId = params.get('dm');
      if (dmId) {
        window.dispatchEvent(new CustomEvent('start-dm-by-id', { detail: { dmId } }));
        return;
      }

      const channelId = params.get('channel');
      if (channelId) {
        // Сервер в уведомлении не передаём — его находим по каналу среди
        // загруженных. Но при холодном старте по ссылке список серверов ещё
        // едет с бэкенда, поэтому цель откладываем: её подхватит эффект ниже,
        // как только серверы появятся.
        pendingChannelRef.current = channelId;
        applyPendingChannel();
        return;
      }

      const settingsTab = params.get('settings');
      if (settingsTab) {
        setSettingsInitialTab(settingsTab);
        setShowSettingsModal(true);
        return;
      }

      const tab = params.get('tab');
      if (tab === 'friends') {
        setSelectedServer(null);
        setSelectedChannel(null);
        setSelectedDM(null);
        setShowFriends(true);
        return;
      }
      if (tab === 'inbox') {
        setShowInbox(true);
        return;
      }
    };

    // Клик по уведомлению при уже открытом приложении.
    const onSwMessage = (e: MessageEvent) => {
      if (e.data?.type === 'notification-click' && e.data.url) openTarget(e.data.url);
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    // Холодный старт: приложение открылось сразу по ссылке из уведомления.
    // Параметры сразу вычищаем из адреса, чтобы обновление страницы не
    // повторяло переход.
    if (window.location.search) {
      const search = window.location.search;
      if (/[?&](dm|channel|settings|tab)=/.test(search)) {
        openTarget(window.location.pathname + search);
        window.history.replaceState({}, '', window.location.pathname);
      }
    }

    return () => { navigator.serviceWorker?.removeEventListener('message', onSwMessage); };
  }, []);

  // Префетч чанка чата сразу на монтировании: он почти наверняка понадобится
  // (восстановление последнего канала), а скачать его надо параллельно с
  // запросом серверов, а не после него — иначе ленивая загрузка добавила бы
  // лишний раунд-трип перед первой отрисовкой чата.
  // Личные сообщения и список друзей на загрузочном пути не лежат, но
  // открываются часто — их греем на простое, чтобы переход был мгновенным
  // и при этом их CSS не утяжелял основной чанк.
  useEffect(() => {
    import('../components/ChannelView');

    const warmUp = () => {
      import('../components/DMView');
      import('../components/FriendsPanel');
    };
    const idle = (window as any).requestIdleCallback;
    if (typeof idle === 'function') {
      const handle = idle(warmUp, { timeout: 3000 });
      return () => (window as any).cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(warmUp, 2000);
    return () => window.clearTimeout(timer);
  }, []);

  const [servers, setServers] = useState<Server[]>([]);
  const [selectedServer, setSelectedServer] = useState<Server | null>(null);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [initialUnreadCount, setInitialUnreadCount] = useState(0);
  const [messages, setMessages] = useState<Message[]>([]);
  const [showFriends, setShowFriends] = useState(false);
  const [selectedDM, setSelectedDM] = useState<DirectMessage | null>(null);
  const [dmMessages, setDmMessages] = useState<Message[]>([]);
  /*
   * Снимок сообщений каждой открытой переписки в памяти. При переключении
   * чатов сообщения прежнего оставались на экране, пока не ответит кэш
   * (IndexedDB, асинхронно) или сеть, — мелькала чужая переписка. Теперь чат
   * сразу показывает свои сообщения, а опоздавший ответ от уже закрытого
   * чата текущий не перезаписывает.
   */
  const dmMemoryRef = useRef(new Map<string, Message[]>());
  const dmOwnerRef = useRef<string | null>(null);
  useEffect(() => {
    if (dmOwnerRef.current) dmMemoryRef.current.set(dmOwnerRef.current, dmMessages);
  }, [dmMessages]);
  const [dms, setDms] = useState<DirectMessage[]>([]);
  // Для обработчика сообщений сокета: список переписок нужен ему для тоста,
  // но переподписываться на каждое изменение списка незачем.
  const dmsRef = useRef<DirectMessage[]>([]);
  dmsRef.current = dms;
  const [friends, setFriends] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [showInbox, setShowInbox] = useState(false);
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false);
  const [showShowcase, setShowShowcase] = useState(false);
  const [openMiniApps, setOpenMiniApps] = useState<MiniApp[]>([]);
  const [minimizedMiniAppIds, setMinimizedMiniAppIds] = useState<Set<string>>(new Set());
  const [showVoiceChat, setShowVoiceChat] = useState(false);

  useEffect(() => {
    setShowVoiceChat(false);
  }, [selectedChannel]);

  const userRef = useRef(user);
  const selectedServerRef = useRef(selectedServer);
  const serversRef = useRef(servers);
  const activeChannelIdRef = useRef(activeChannelId);

  useEffect(() => { userRef.current = user; }, [user]);
  useEffect(() => { selectedServerRef.current = selectedServer; }, [selectedServer]);
  useEffect(() => {
    serversRef.current = servers;
    // Если приложение открыли по уведомлению о канале раньше, чем загрузился
    // список серверов, — доводим переход теперь.
    applyPendingChannel();
  }, [servers, applyPendingChannel]);
  useEffect(() => { activeChannelIdRef.current = activeChannelId; }, [activeChannelId]);

  const openChatId = selectedDM?._id || selectedChannel?._id || null;
  const { markRead, unreadPropsFor } = useReadStates({
    socket,
    userId: user?._id,
    serversRef,
    openChatId,
    unreadCounts,
    setUnreadCounts,
    activitySignal: messages.length + dmMessages.length,
  });

  // Неотправленные сообщения прошлого запуска (см. utils/outbox).
  useEffect(() => { if (user?._id) restoreOutbox(user._id); }, [user?._id]);

  // Покидаем голосовой канал только если он принадлежит указанному серверу
  const leaveVoiceIfInServer = (serverId: string) => {
    const channelId = activeChannelIdRef.current;
    if (!channelId) return;
    const server = serversRef.current.find((s: Server) => s._id === serverId);
    if (server && server.channels.some((c: Channel) => c._id === channelId)) {
      leaveChannel();
    }
  };

  // Нельзя одновременно находиться в голосовом канале сервера и в ЛС-звонке —
  // оба используют микрофон и свою LiveKit-комнату. Перед подключением к звонку
  // (исходящему или входящему) выходим из серверного войса. Читаем актуальный
  // канал через ref, звук выхода играет только если мы реально были в канале.
  const leaveServerVoiceForCall = useCallback(async () => {
    if (activeChannelIdRef.current) await leaveChannel();
  }, [leaveChannel]);

  const [activeCall, setActiveCall] = useState<{
    user: User;
    isIncoming: boolean;
    dmId: string;
    offer?: any;
    isGroup?: boolean;
    dmName?: string;
    /** Присоединиться к уже идущему звонку группы — без нового вызова всем. */
    joinExisting?: boolean;
  } | null>(null);
  // Идущие звонки в переписках: dmId → кто в звонке (сервер, dm-call-state).
  const [dmCalls, setDmCalls] = useState<Record<string, string[]>>({});
  const dmCallsRef = useRef(dmCalls);
  dmCallsRef.current = dmCalls;
  const [showProfileUserId, setShowProfileUserId] = useState<string | null>(null);
  const [profilePosition, setProfilePosition] = useState<{ x: number, y: number } | null>(null);
  // Профиль без привязки к серверу (напр. клик по своей аватарке в sidebar-user) — игнорируем selectedServer.
  const [profileScopeless, setProfileScopeless] = useState(false);
  const [showServerSettings, setShowServerSettings] = useState(false);
  const [showServerProfile, setShowServerProfile] = useState(false);
  const [serverProfilePosition, setServerProfilePosition] = useState<{ x: number, y: number } | null>(null);
  const [showUserServerProfile, setShowUserServerProfile] = useState(false);
  const [serverProfileServerId, setServerProfileServerId] = useState<string | null>(null);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [inviteServerId, setInviteServerId] = useState<string | null>(null);
  const [forwardMessage, setForwardMessage] = useState<Message | null>(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<string>('profile');
  const [settingsInitialData, setSettingsInitialData] = useState<any>(null);

  const handleOpenSettings = (tab: string = 'profile', data: any = null) => {
    setSettingsInitialTab(tab);
    setSettingsInitialData(data);
    setShowSettingsModal(true);
  };
  const navigate = useNavigate();

  /**
   * Переход по уведомлению — один для входящих, всплывающих и системных
   * уведомлений: упоминание открывает канал и прокручивает к сообщению,
   * заявка в друзья — вкладку заявок, жалоба на проблему и заявка Vlyne ID —
   * нужную запись в модерации.
   */
  const openNotificationTargetRef = useRef<(item: InboxItem) => void>(() => {});
  const openNotificationTarget = useCallback((item: InboxItem) => openNotificationTargetRef.current(item), []);
  useEffect(() => {
    const onOpen = (e: Event) => { const item = (e as CustomEvent).detail as InboxItem; if (item) openNotificationTarget(item); };
    window.addEventListener(OPEN_NOTIFICATION_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_NOTIFICATION_EVENT, onOpen);
  }, [openNotificationTarget]);
  const SIDEBAR_WIDTH = 280;
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = localStorage.getItem('secondarySidebarWidth');
    return saved ? parseInt(saved, 10) : 280;
  });
  const [membersWidth, setMembersWidth] = useState<number>(() => {
    const saved = localStorage.getItem('membersSidebarWidth');
    return saved ? parseInt(saved, 10) : 240;
  });
  const [voiceChatWidth, setVoiceChatWidth] = useState<number>(() => {
    const saved = localStorage.getItem('voiceChatSidebarWidth');
    return saved ? parseInt(saved, 10) : 320;
  });

  const handleSidebarResizeStart = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    const startX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const startWidth = sidebarWidth;

    const onMove = (moveEvent: MouseEvent | TouchEvent) => {
      const currentX = 'touches' in moveEvent ? moveEvent.touches[0].clientX : moveEvent.clientX;
      const delta = currentX - startX;
      const newWidth = Math.min(Math.max(startWidth + delta, 180), 480);
      setSidebarWidth(newWidth);
      localStorage.setItem('secondarySidebarWidth', newWidth.toString());
    };

    const onEnd = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove);
    window.addEventListener('touchend', onEnd);
  };

  const handleMembersResizeStart = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    const startX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const startWidth = membersWidth;

    const onMove = (moveEvent: MouseEvent | TouchEvent) => {
      const currentX = 'touches' in moveEvent ? moveEvent.touches[0].clientX : moveEvent.clientX;
      const delta = startX - currentX; // Dragging left increases width
      const newWidth = Math.min(Math.max(startWidth + delta, 180), 420);
      setMembersWidth(newWidth);
      localStorage.setItem('membersSidebarWidth', newWidth.toString());
    };

    const onEnd = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove);
    window.addEventListener('touchend', onEnd);
  };

  const handleVoiceChatResizeStart = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    const startX = 'touches' in e ? e.touches[0].clientX : e.clientX;
    const startWidth = voiceChatWidth;

    const onMove = (moveEvent: MouseEvent | TouchEvent) => {
      const currentX = 'touches' in moveEvent ? moveEvent.touches[0].clientX : moveEvent.clientX;
      const delta = startX - currentX; // Dragging left increases width
      const newWidth = Math.min(Math.max(startWidth + delta, 260), 600);
      setVoiceChatWidth(newWidth);
      localStorage.setItem('voiceChatSidebarWidth', newWidth.toString());
    };

    const onEnd = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onMove);
    window.addEventListener('touchend', onEnd);
  };
  const hasViewInitializedRef = useRef(false);
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [pinnedMessages, setPinnedMessages] = useState<Message[]>([]);
  const [mobileView, setMobileView] = useState<'sidebar' | 'content' | 'members'>('sidebar');
  const [showMembersSidebar, setShowMembersSidebar] = useState<boolean>(true);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  useEffect(() => {
    if (!isMobile || !gestureSettings.enabled) return;

    let touchStart: { x: number; y: number; t: number } | null = null;

    const handleWindowTouchStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement;
      // Do not initiate gestures on interactive elements, inputs, settings modal, mini-apps
      if (
        showSettingsModal ||
        showServerSettings ||
        document.querySelector('.settings-overlay') ||
        document.querySelector('.miniapp-active-fullscreen') ||
        target.closest('input, textarea, select, button, label, .settings-overlay, .miniapp-window, .settings-choice-item, .settings-toggle')
      ) {
        touchStart = null;
        return;
      }
      const t = e.touches[0];
      touchStart = { x: t.clientX, y: t.clientY, t: Date.now() };
    };

    const handleWindowTouchEnd = (e: TouchEvent) => {
      if (!touchStart || showSettingsModal || showServerSettings) return;
      const start = touchStart;
      touchStart = null;

      const end = e.changedTouches[0];
      const dx = end.clientX - start.x;
      const dy = end.clientY - start.y;
      const dt = Date.now() - start.t;

      if (dt > 600) return; // too slow

      const threshold = gestureSettings.swipeSensitivity === 'low' ? 90 : gestureSettings.swipeSensitivity === 'high' ? 25 : 50;

      if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.2) return; // not horizontal enough

      const isVoice = selectedChannel?.type === 'voice' || selectedChannel?.type === 'room';
      let actionTriggered = false;

      if (dx < 0) { // Swipe Right-to-Left (forward)
        if (isVoice) {
          if (mobileView === 'sidebar') {
            setMobileView('content');
            setShowVoiceChat(false);
            actionTriggered = true;
          } else if (mobileView === 'content' && !showVoiceChat) {
            setShowVoiceChat(true);
            actionTriggered = true;
          }
        } else if (selectedServer) {
          if (mobileView === 'sidebar') {
            setMobileView('content');
            actionTriggered = true;
          } else if (mobileView === 'content') {
            setMobileView('members');
            actionTriggered = true;
          }
        } else if (selectedDM) {
          if (mobileView === 'sidebar') {
            setMobileView('content');
            actionTriggered = true;
          }
        }
      } else if (dx > 0) { // Swipe Left-to-Right (back)
        if (isVoice) {
          if (mobileView === 'content' && showVoiceChat) {
            setShowVoiceChat(false);
            actionTriggered = true;
          } else if (mobileView === 'content' && !showVoiceChat) {
            setMobileView('sidebar');
            actionTriggered = true;
          }
        } else if (selectedServer) {
          if (mobileView === 'members') {
            setMobileView('content');
            actionTriggered = true;
          } else if (mobileView === 'content') {
            setMobileView('sidebar');
            actionTriggered = true;
          }
        } else {
          // DMs or general content view
          if (mobileView === 'content') {
            setMobileView('sidebar');
            actionTriggered = true;
          }
        }
      }

      const hasUserActivation = typeof navigator !== 'undefined' && 
        ('userActivation' in navigator ? (navigator as any).userActivation?.isActive : true);

      if (actionTriggered && gestureSettings.hapticFeedback && hasUserActivation && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(15);
        } catch (err) {
          // Игнорируем ошибки безопасности
        }
      }
    };

    window.addEventListener('touchstart', handleWindowTouchStart, { passive: true });
    window.addEventListener('touchend', handleWindowTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleWindowTouchStart);
      window.removeEventListener('touchend', handleWindowTouchEnd);
    };
  }, [isMobile, gestureSettings, mobileView, selectedServer, selectedChannel, selectedDM, showVoiceChat, showSettingsModal, showServerSettings]);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= 768;
      setIsMobile(mobile);
      if (!mobile) setMobileView('content'); // Default to content on desktop, though CSS will handle it
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    // Фоновый предзагрузчик чанка настроек, чтобы первый клик открывал их мгновенно
    const timer = setTimeout(() => {
      import('../components/SettingsModal');
      import('../pages/serverSettings/ServerSettingsLayout');
    }, 1000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (selectedServer) {
      localStorage.setItem('lastServerId', selectedServer._id);
    }
  }, [selectedServer]);

  useEffect(() => {
    if (selectedChannel) {
      localStorage.setItem('lastChannelId', selectedChannel._id);
    }
  }, [selectedChannel]);

  useEffect(() => {
    const handleStartDMEvent = (e: any) => {
      const dm = e.detail.dm;
      // Добавляем чат в список, если его там ещё нет (например, новая переписка
      // от имени модерации) — чтобы он сразу появился в сайдбаре / хабе «Модерация».
      if (dm?._id) setDms((prev: DirectMessage[]) => prev.some(d => d._id === dm._id) ? prev : [dm, ...prev]);
      setSelectedDM(dm);
      setSelectedChannel(null);
      setSelectedServer(null);
      setShowFriends(false);
      setMobileView('content');
    };
    const handleStartCallEvent = (e: any) => { handleStartDirectCall(e.detail.user, e.detail.dmId); };
    const handleOpenServerProfileSettings = (e: any) => {
      handleOpenSettings('server-profiles', {
        serverId: e.detail.serverId,
        targetUserId: e.detail.targetUserId,
        targetUser: e.detail.targetUser
      });
    };
    const handleStartDMById = async (e: any) => {
      try {
        const response = await axios.get(`/api/direct-messages/${e.detail.dmId}`);
        setSelectedDM(response.data);
        setSelectedChannel(null);
        setSelectedServer(null);
        setShowFriends(false);
        setMobileView('content');
      } catch (err) { }
    };
    const handleOpenMiniAppEvent = (e: any) => {
      handleOpenMiniApp(e.detail.app);
    };
    const handleOpenDM = async (e: any) => {
      try {
        const response = await axios.get(`/api/direct-messages/user/${e.detail.userId}`);
        setSelectedDM(response.data);
        setSelectedChannel(null);
        setSelectedServer(null);
        setShowFriends(false);
        setMobileView('content');
      } catch (err) { reportDMError(err); }
    };
    const handleSelectServerEvent = (e: any) => {
      const srvId = e.detail.serverId;
      const channelId = e.detail.channelId;
      const srv = servers.find(s => s._id === srvId);
      if (srv) {
        setShowShowcase(false);
        setSelectedServer(srv);
        // Явно указанный канал (напр. клик по "друзья в голосовом" в Активных контактах)
        // имеет приоритет над каналом по умолчанию.
        const targetChannel = channelId ? srv.channels.find((c: any) => c._id === channelId) : null;
        if (targetChannel) {
          setSelectedChannel(targetChannel);
        } else {
          // Сразу выбираем канал по умолчанию (как при клике по серверу в рейле).
          // Иначе при выборе сервера из профиля канал обнулялся и контент-область
          // оставалась пустой — «пропадала часть экрана».
          const firstTextChannel = srv.channels.find((c: any) => c.type === 'text');
          if (firstTextChannel) setSelectedChannel(firstTextChannel);
          else if (srv.channels.length > 0) setSelectedChannel(srv.channels[0]);
          else setSelectedChannel(null);
        }
        setSelectedDM(null);
        setShowFriends(false);
        setMobileView('content');
      } else {
        // Пользователь не состоит в этом сервере (например, кликнул по основному
        // серверу в карточке профиля) — показываем приглашение присоединиться.
        setInviteServerId(srvId);
      }
    };

    const handleKeybindAction = (e: any) => {
      const { action } = e.detail;
      
      switch (action) {
        case 'server-next': {
          if (servers.length <= 1) return;
          const currentIndex = selectedServer ? servers.findIndex(s => s._id === selectedServer._id) : -1;
          const nextIndex = (currentIndex + 1) % servers.length;
          const nextServer = servers[nextIndex];
          setSelectedServer(nextServer);
          setShowFriends(false);
          setShowShowcase(false);
          setSelectedDM(null);
          break;
        }
        case 'server-prev': {
          if (servers.length <= 1) return;
          const currentIndex = selectedServer ? servers.findIndex(s => s._id === selectedServer._id) : -1;
          const prevIndex = (currentIndex - 1 + servers.length) % servers.length;
          const prevServer = servers[prevIndex];
          setSelectedServer(prevServer);
          setShowFriends(false);
          setShowShowcase(false);
          setSelectedDM(null);
          break;
        }
        case 'channel-next': {
          if (!selectedServer) return;
          const channels = selectedServer.channels;
          if (channels.length <= 1) return;
          const currentIndex = selectedChannel ? channels.findIndex(c => c._id === selectedChannel._id) : -1;
          const nextIndex = (currentIndex + 1) % channels.length;
          setSelectedChannel(channels[nextIndex]);
          break;
        }
        case 'channel-prev': {
          if (!selectedServer) return;
          const channels = selectedServer.channels;
          if (channels.length <= 1) return;
          const currentIndex = selectedChannel ? channels.findIndex(c => c._id === selectedChannel._id) : -1;
          const prevIndex = (currentIndex - 1 + channels.length) % channels.length;
          setSelectedChannel(channels[prevIndex]);
          break;
        }
        case 'mark-chat-read': {
          if (selectedChannel) markRead([selectedChannel._id]);
          else if (selectedDM) markRead([selectedDM._id]);
          break;
        }
        case 'mark-server-read': {
          if (selectedServer) markRead(selectedServer.channels.map(c => c._id));
          break;
        }
        case 'open-notifications': {
          setShowInbox(prev => !prev);
          break;
        }
        case 'scroll-up': {
          window.dispatchEvent(new CustomEvent('zvon-scroll-chat', { detail: { direction: 'up' } }));
          break;
        }
        case 'scroll-down': {
          window.dispatchEvent(new CustomEvent('zvon-scroll-chat', { detail: { direction: 'down' } }));
          break;
        }
        case 'edit-last': {
          window.dispatchEvent(new CustomEvent('zvon-edit-last-message'));
          break;
        }
        case 'delete-last': {
          window.dispatchEvent(new CustomEvent('zvon-delete-last-message'));
          break;
        }
        case 'close-window': {
          if (showSettingsModal) setShowSettingsModal(false);
          else if (showServerSettings) setShowServerSettings(false);
          else if (showJoinModal) setShowJoinModal(false);
          else if (showCreateGroupModal) setShowCreateGroupModal(false);
          else if (showInbox) setShowInbox(false);
          else if (showProfileUserId) setShowProfileUserId(null);
          else if (showServerProfile) setShowServerProfile(false);
          else if (showUserServerProfile) setShowUserServerProfile(false);
          else if (inviteServerId) setInviteServerId(null);
          else if (forwardMessage) setForwardMessage(null);
          break;
        }
        case 'minimize-to-tray': {
            // @ts-ignore
            if (window.electron && window.electron.ipc) {
                // @ts-ignore
                window.electron.ipc.send('minimize-to-tray');
            }
            break;
        }
      }
    };

    // Открытие приглашения внутри приложения (клик по ссылке/карточке приглашения
    // в сообщении). Резолвим код в сервер: если пользователь уже состоит в сервере —
    // просто выбираем его, иначе показываем модалку-приглашение.
    const handleOpenInviteEvent = async (e: any) => {
      const code = e.detail?.code;
      if (!code) return;
      try {
        const { data } = await axios.get(`/api/invites/${code}`);
        const srvId = data?.server?._id;
        if (!srvId) return;
        if (servers.some(s => s._id === srvId)) {
          window.dispatchEvent(new CustomEvent('select-server', { detail: { serverId: srvId } }));
        } else {
          setInviteServerId(srvId);
        }
      } catch (err) { /* приглашение недействительно — тихо игнорируем */ }
    };

    // Открытие окна пересылки сообщения (клик по «Переслать» в действиях сообщения).
    const handleOpenForwardEvent = (e: any) => {
      if (e.detail?.message) setForwardMessage(e.detail.message);
    };

    window.addEventListener('start-dm', handleStartDMEvent);
    window.addEventListener('start-call', handleStartCallEvent);
    window.addEventListener('open-server-profile-settings', handleOpenServerProfileSettings);
    window.addEventListener('start-dm-by-id', handleStartDMById);
    window.addEventListener('open-mini-app', handleOpenMiniAppEvent);
    window.addEventListener('open-dm', handleOpenDM);
    window.addEventListener('select-server', handleSelectServerEvent);
    window.addEventListener('open-invite', handleOpenInviteEvent);
    window.addEventListener('open-forward', handleOpenForwardEvent);
    window.addEventListener('zvon-keybind-action', handleKeybindAction);
    return () => {
      window.removeEventListener('start-dm', handleStartDMEvent);
      window.removeEventListener('start-call', handleStartCallEvent);
      window.removeEventListener('open-server-profile-settings', handleOpenServerProfileSettings);
      window.removeEventListener('start-dm-by-id', handleStartDMById);
      window.removeEventListener('open-mini-app', handleOpenMiniAppEvent);
      window.removeEventListener('open-dm', handleOpenDM);
      window.removeEventListener('select-server', handleSelectServerEvent);
      window.removeEventListener('open-invite', handleOpenInviteEvent);
      window.removeEventListener('open-forward', handleOpenForwardEvent);
      window.removeEventListener('zvon-keybind-action', handleKeybindAction);
    };
  }, [servers, selectedServer, selectedChannel, selectedDM, showSettingsModal, showServerSettings, showJoinModal, showCreateGroupModal, showInbox, showProfileUserId, showServerProfile, showUserServerProfile, inviteServerId, forwardMessage, markRead]);


  // --- Activity orchestration ---
  // Game (from electron detection) has priority. If no game is running, fall
  // back to the most-recently-opened mini-app. If neither, clear activity.
  // Minimizing a mini-app does NOT clear activity — it keeps running.
  const [currentGameActivity, setCurrentGameActivity] = useState<any>(null);
  const mediaStatus = useMediaStatus(!!socket && activityDetectionEnabled && !streamerModeEnabled && currentGameActivity?.type !== 'playing');

  useEffect(() => {
    // @ts-ignore
    const electron = window.electron;
    if (electron && socket && user) {
      const mapCategoryToActivityType = (catType?: string) => {
        if (catType === 'music') return 'listening';
        if (catType === 'video') return 'watching';
        if (catType === 'other') return 'using';
        return 'playing';
      };

      electron.getCurrentActivity?.().then((activity: any) => {
        if (activity) setCurrentGameActivity({
          name: activity.name,
          state: activity.state,
          details: activity.details,
          type: mapCategoryToActivityType(activity.type),
          assets: { largeImage: activity.icon },
          timestamps: { start: activity.startTime },
        });
      });
      const removeActivityListener = electron.onActivityChanged?.((activity: any) => {
        if (activity) {
          setCurrentGameActivity({
            name: activity.name,
            state: activity.state,
            details: activity.details,
            type: mapCategoryToActivityType(activity.type),
            assets: { largeImage: activity.icon },
            timestamps: { start: activity.startTime },
          });
        } else {
          setCurrentGameActivity(null);
        }
      });
      return () => { if (removeActivityListener) removeActivityListener(); };
    }
  }, [socket, user?._id]);

  // Single source of truth: emit activity based on current game + open mini-apps.
  useEffect(() => {
    if (!socket) return;

    if (streamerModeEnabled && changeStatusToStreaming) {
      socket.emit('activity-update', {
        name: 'Streaming',
        type: 'streaming',
        state: 'В эфире',
        details: 'Трансляция через OBS',
        assets: { largeImage: 'streaming', largeText: 'В эфире' },
        timestamps: { start: Date.now() },
      });
      return;
    }

    if (mediaStatus) {
      socket.emit('activity-update', mediaStatus);
      return;
    }
    if (currentGameActivity && activityDetectionEnabled) {
      socket.emit('activity-update', currentGameActivity);
      return;
    }
    if (openMiniApps.length > 0) {
      const app = openMiniApps[openMiniApps.length - 1];
      socket.emit('activity-update', {
        name: app.name,
        type: app.activityType || 'playing',
        state: 'В приложении',
        details: app.description ? app.description.slice(0, 100) : '',
        assets: { largeImage: app.avatar || null, largeText: app.name },
        timestamps: { start: Date.now() },
        miniAppData: app,
      });
      return;
    }
    socket.emit('activity-update', null);
    // ВАЖНО: streamerModeEnabled/changeStatusToStreaming тоже в зависимостях —
    // иначе при выключении режима стримера эффект не перезапускался и активность
    // «streaming» зависала (и тянула битую картинку /api/uploads/streaming → 404).
  }, [socket, currentGameActivity, mediaStatus, activityDetectionEnabled, openMiniApps, streamerModeEnabled, changeStatusToStreaming]);

  // Auto-open a collaborative mini-app (e.g. watch-together) when another member
  // of our voice channel starts a session, or when we join a channel that already
  // has one running. The server emits 'miniapp-open-app' with the app id.
  useEffect(() => {
    if (!socket) return;
    const onOpenApp = async ({ appId }: { appId: string }) => {
      // Always make sure it's not minimized (restore if the user had collapsed it).
      setMinimizedMiniAppIds(p => { if (!p.has(appId)) return p; const n = new Set(p); n.delete(appId); return n; });
      setOpenMiniApps(prev => {
        if (prev.find(a => a._id === appId)) return prev; // already open — just restored above
        // Fetch the app meta then append (guard against double-open via the ref check above).
        axios.get(`/api/miniapps/${appId}`)
          .then(r => {
            const app = r.data?.app || r.data;
            if (app && app._id) {
              setMinimizedMiniAppIds(p => { const n = new Set(p); n.delete(app._id); return n; });
              setOpenMiniApps(cur => cur.find(a => a._id === app._id) ? cur : [...cur, app]);
            }
          })
          .catch(err => console.warn('[MiniApp] auto-open failed:', err?.message));
        return prev;
      });
    };
    // Triggered remotely (host starts a session) and locally (clicking a watch tile).
    const onLocalOpenApp = (e: Event) => {
      const appId = (e as CustomEvent).detail?.appId;
      if (appId) onOpenApp({ appId });
    };
    socket.on('miniapp-open-app', onOpenApp);
    window.addEventListener('zvon-open-miniapp', onLocalOpenApp);
    return () => {
      socket.off('miniapp-open-app', onOpenApp);
      window.removeEventListener('zvon-open-miniapp', onLocalOpenApp);
    };
  }, [socket]);

  useEffect(() => {
    if (selectedChannel) {
      setUnreadCounts((prev: Record<string, number>) => {
        if (!prev[selectedChannel._id]) return prev;
        const next = { ...prev };
        delete next[selectedChannel._id];
        return next;
      });
    }
  }, [selectedChannel]);

  useEffect(() => {
    if (selectedDM) {
      setUnreadCounts((prev: Record<string, number>) => {
        if (!prev[selectedDM._id]) return prev;
        const next = { ...prev };
        delete next[selectedDM._id];
        return next;
      });
    }
  }, [selectedDM]);

  const fetchServers = useCallback(async () => {
    try {
      const response = await axios.get('/api/servers/me');
      const serversData = response.data;
      setServers(serversData);
      chatCache.saveServers(serversData);

      if (!hasViewInitializedRef.current && serversData.length > 0 && !selectedServerRef.current) {
        hasViewInitializedRef.current = true;

        const lastServerId = localStorage.getItem('lastServerId');
        const savedServer = lastServerId ? serversData.find((s: any) => s._id === lastServerId) : null;
        const targetServer = savedServer || serversData[0];

        setSelectedServer(targetServer);

        const lastChannelId = localStorage.getItem('lastChannelId');
        const savedChannel = lastChannelId ? targetServer.channels.find((c: any) => c._id === lastChannelId) : null;

        if (savedChannel) {
          setSelectedChannel(savedChannel);
        } else {
          const firstTextChannel = targetServer.channels.find((c: any) => c.type === 'text');
          if (firstTextChannel) setSelectedChannel(firstTextChannel);
          else if (targetServer.channels.length > 0) setSelectedChannel(targetServer.channels[0]);
        }
      } else if (!hasViewInitializedRef.current) {
        hasViewInitializedRef.current = true;
      }
    } catch (error) { } finally { setLoading(false); }
  }, []);

  const fetchDMs = useCallback(async () => {
    try {
      const response = await axios.get('/api/direct-messages');
      setDms(response.data);
      chatCache.saveDMs(response.data);
    } catch (error) { }
  }, []);

  const fetchFriends = useCallback(async () => {
    try {
      const response = await axios.get('/api/friends');
      setFriends(response.data);
      chatCache.saveFriends(response.data);
    } catch (error) { }
  }, []);

  /*
   * Статусы «в сети» клиент узнаёт только из событий user-updated. Пока сокет
   * лежал, эти события до нас не доходили: при обрыве у сервера (или перезапуске)
   * все уходят «не в сети», а «снова в сети» от тех, кто переподключился раньше
   * нас, улетало в пустоту. Люди висели офлайн, пока что-нибудь не перезагружало
   * списки. Поэтому после переподключения забираем серверы, друзей и личные
   * сообщения заново — вместе с актуальными статусами.
   */
  const refreshAfterReconnect = useCallback(async () => {
    try {
      const { data } = await axios.get('/api/servers/me');
      setServers(data);
      chatCache.saveServers(data);
      setSelectedServer((prev: Server | null) => prev ? (data.find((s: Server) => s._id === prev._id) || prev) : prev);
    } catch { /* сеть ещё не поднялась — статусы догонят события */ }
    fetchDMs();
    fetchFriends();
  }, [fetchDMs, fetchFriends]);

  const fetchMessages = useCallback(async (channelId: string) => {
    // Immediate display from cache
    chatCache.getMessages(channelId).then((cachedMsgs) => {
      if (cachedMsgs && cachedMsgs.length > 0) setMessages(cachedMsgs);
    });
    chatCache.getPins(channelId).then((cachedPins) => {
      if (cachedPins) setPinnedMessages(cachedPins);
    });

    try {
      const response = await axios.get(`/api/messages/channel/${channelId}`);
      setMessages(response.data);
      chatCache.saveMessages(channelId, response.data);
      setHasMore(response.data.length === 50);

      const pinsRes = await axios.get(`/api/messages/channel/${channelId}/pins`);
      setPinnedMessages(pinsRes.data);
      chatCache.savePins(channelId, pinsRes.data);
    } catch (error) { }
  }, []);

  const loadMoreMessages = useCallback(async () => {
    if (!selectedChannel || isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const lastMessage = messages[0];
      const response = await axios.get(`/api/messages/channel/${selectedChannel._id}`, {
        params: { before: lastMessage.createdAt }
      });
      if (response.data.length > 0) {
        setMessages((prev: Message[]) => {
          const updated = [...response.data, ...prev];
          chatCache.saveMessages(selectedChannel._id, updated);
          return updated;
        });
        setHasMore(response.data.length === 50);
      } else {
        setHasMore(false);
      }
    } catch (error) { } finally { setIsLoadingMore(false); }
  }, [selectedChannel, messages, isLoadingMore, hasMore]);

  const fetchDMMessages = useCallback(async (dmId: string) => {
    const cacheKey = `dm_${dmId}`;
    const current = () => dmOwnerRef.current === dmId;
    const fromMemory = dmMemoryRef.current.get(dmId);
    if (dmOwnerRef.current !== dmId) {
      dmOwnerRef.current = dmId;
      setDmMessages(fromMemory || []);
    }
    chatCache.getMessages(cacheKey).then((cachedMsgs) => {
      if (current() && !fromMemory && cachedMsgs && cachedMsgs.length > 0) setDmMessages(cachedMsgs);
    });
    chatCache.getPins(cacheKey).then((cachedPins) => {
      if (current() && cachedPins) setPinnedMessages(cachedPins);
    });

    try {
      const response = await axios.get(`/api/direct-messages/${dmId}/messages`);
      if (!current()) return;
      setDmMessages(response.data);
      chatCache.saveMessages(cacheKey, response.data);
      setHasMore(response.data.length === 50);

      const pinsRes = await axios.get(`/api/direct-messages/${dmId}/pins`);
      if (!current()) return;
      setPinnedMessages(pinsRes.data);
      chatCache.savePins(cacheKey, pinsRes.data);
    } catch (error) { }
  }, []);

  const loadMoreDMMessages = useCallback(async () => {
    if (!selectedDM || isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const cacheKey = `dm_${selectedDM._id}`;
      const lastMessage = dmMessages[0];
      const response = await axios.get(`/api/direct-messages/${selectedDM._id}/messages`, {
        params: { before: lastMessage.createdAt }
      });
      if (response.data.length > 0) {
        setDmMessages((prev: Message[]) => {
          const updated = [...response.data, ...prev];
          chatCache.saveMessages(cacheKey, updated);
          return updated;
        });
        setHasMore(response.data.length === 50);
      } else {
        setHasMore(false);
      }
    } catch (error) { } finally { setIsLoadingMore(false); }
  }, [selectedDM, dmMessages, isLoadingMore, hasMore]);

  useEffect(() => {
    // Restore cached data immediately upon startup
    (async () => {
      const [cachedServers, cachedDMs, cachedFriends] = await Promise.all([
        chatCache.getServers(),
        chatCache.getDMs(),
        chatCache.getFriends()
      ]);

      if (cachedServers && cachedServers.length > 0) {
        setServers(cachedServers);
        if (!hasViewInitializedRef.current && !selectedServerRef.current) {
          hasViewInitializedRef.current = true;
          const lastServerId = localStorage.getItem('lastServerId');
          const savedServer = lastServerId ? cachedServers.find((s: any) => s._id === lastServerId) : null;
          const targetServer = savedServer || cachedServers[0];

          setSelectedServer(targetServer);

          const lastChannelId = localStorage.getItem('lastChannelId');
          const savedChannel = lastChannelId ? targetServer.channels.find((c: any) => c._id === lastChannelId) : null;

          if (savedChannel) {
            setSelectedChannel(savedChannel);
          } else {
            const firstTextChannel = targetServer.channels.find((c: any) => c.type === 'text');
            if (firstTextChannel) setSelectedChannel(firstTextChannel);
            else if (targetServer.channels.length > 0) setSelectedChannel(targetServer.channels[0]);
          }
        }
        setLoading(false);
      }
      if (cachedDMs) setDms(cachedDMs);
      if (cachedFriends) setFriends(cachedFriends);
    })();

    fetchServers();
    fetchDMs();
    fetchFriends();
  }, [fetchServers, fetchDMs, fetchFriends]);

  const serverRoomsRef = useRef<{ socket: typeof socket; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!socket) return;
    const ids = new Set(servers.map(server => server._id));
    const previous = serverRoomsRef.current;
    const previousIds = previous?.socket === socket ? previous.ids : new Set<string>();
    serverRoomsRef.current = { socket, ids };

    if (socket.connected) {
      for (const id of previousIds) if (!ids.has(id)) socket.emit('leave-server', id);
      for (const id of ids) if (!previousIds.has(id)) socket.emit('join-server', id);
    }

    const onConnect = () => {
      for (const id of ids) socket.emit('join-server', id);
    };
    socket.on('connect', onConnect);
    return () => { socket.off('connect', onConnect); };
  }, [socket, servers]);

  const handleServerUpdate = useCallback((updatedServer: Server) => {
    setServers((prev: Server[]) => prev.map((s: Server) => s._id === updatedServer._id ? updatedServer : s));
    setSelectedServer((prev: Server | null) => (prev && prev._id === updatedServer._id) ? updatedServer : prev);
  }, []);

  useEffect(() => {
    if (!socket) return;
    const handleCallOffer = async (data: any) => {
      if (!activeCall) {
        try {
          const response = await axios.get<User>(`/api/users/${data.fromUserId}`);
          let dmName = '';
          if (data.isGroup && data.dmId) {
            try {
              const dmRes = await axios.get(`/api/direct-messages/${data.dmId}`);
              const dm = dmRes.data;
              dmName = dm.name || dm.participants.filter((p: any) => p._id !== user?._id).map((p: any) => p.username).join(', ');
            } catch (e) { }
          }

          setActiveCall({
            user: response.data,
            isIncoming: true,
            dmId: data.dmId || '',
            offer: data,
            isGroup: !!data.isGroup,
            dmName
          });

          // Send Native Notification
          // @ts-ignore
          if (window.electron && window.electron.ipc) {
            // @ts-ignore
            window.electron.ipc.send('show-native-notification', {
              title: data.isGroup ? 'Групповой звонок' : 'Входящий звонок',
              body: data.isGroup ? `${response.data.username} начал звонок в группе` : `Вам звонит ${response.data.username}`,
              silent: false
            });
          }
        } catch (err) { }
      }
    };
    const handleServerMemberUpdate = (data: { serverId: string; member: any }) => {
      const targetUserId = String(data.member.user?._id || data.member.user);
      if (data.member.user && typeof data.member.user !== 'string') {
        updateGlobalUser(targetUserId, data.member.user);
      }
      setServers((prev: Server[]) => prev.map((s: Server) => s._id === data.serverId ? { ...s, members: s.members.map((m: any) => String(m.user?._id || m.user) === targetUserId ? data.member : m) } : s));
      setSelectedServer((prev: Server | null) => (prev && prev._id === data.serverId) ? { ...prev, members: prev.members.map((m: any) => String(m.user?._id || m.user) === targetUserId ? data.member : m) } : prev);
    };

    const handleUserUpdate = (updatedUser: Partial<User> & { _id: string }) => {
      const targetUserId = String(updatedUser._id);
      updateGlobalUser(targetUserId, updatedUser);
      setFriends((prev: User[]) => prev.map((f: User) => f._id === targetUserId ? { ...f, ...updatedUser } : f));
      setServers((prev: Server[]) => prev.map((server: Server) => ({
        ...server,
        members: server.members.map((member: any) => String(member.user?._id || member.user) === targetUserId ? { ...member, user: { ...member.user, ...updatedUser } } : member)
      })));
      setSelectedServer((prev: Server | null) => prev ? {
        ...prev,
        members: prev.members.map((member: any) => String(member.user?._id || member.user) === targetUserId ? { ...member, user: { ...member.user, ...updatedUser } } : member)
      } : prev);
      setSelectedDM((prev: DirectMessage | null) => prev ? {
        ...prev,
        participants: prev.participants.map((p: User) => p._id === updatedUser._id ? { ...p, ...updatedUser } : p)
      } : prev);
      /*
       * Список личных сообщений тоже держит копии собеседников и показывает по
       * ним точку статуса, причём сортируется «кто в сети — выше». Его правка
       * здесь отсутствовала: в открытом диалоге статус обновлялся, а в списке
       * слева оставался прежним до перезапуска клиента.
       */
      setDms((prev: DirectMessage[]) => prev.map((dm: DirectMessage) => (
        dm.participants?.some((p: User) => String(p._id) === targetUserId)
          ? { ...dm, participants: dm.participants.map((p: User) => String(p._id) === targetUserId ? { ...p, ...updatedUser } : p) }
          : dm
      )));
      if (updatedUser._id === user?._id) updateUser(updatedUser);
    };

    const handleServerMemberJoined = (data: { serverId: string; member: any; server?: Server }) => {
      if (data.server) { handleServerUpdate(data.server); return; }
      const newUserId = String(data.member.user?._id || data.member.user);
      if (data.member.user && typeof data.member.user !== 'string') {
        updateGlobalUser(newUserId, data.member.user);
      }
      setServers((prev: Server[]) => prev.map((s: Server) => (s._id === data.serverId && !s.members.some((m: any) => String(m.user?._id || m.user) === newUserId)) ? { ...s, members: [...s.members, data.member] } : s));
      setSelectedServer((prev: Server | null) => (prev && prev._id === data.serverId && !prev.members.some((m: any) => String(m.user?._id || m.user) === newUserId)) ? { ...prev, members: [...prev.members, data.member] } : prev);
    };
    const handleServerMemberLeft = (data: { serverId: string; userId: string }) => {
      const targetUserId = String(data.userId);
      setServers((prev: Server[]) => prev.map((s: Server) => s._id === data.serverId ? { ...s, members: s.members.filter((m: any) => String(m.user?._id || m.user) !== targetUserId) } : s));
      setSelectedServer((prev: Server | null) => (prev && prev._id === data.serverId) ? { ...prev, members: prev.members.filter((m: any) => String(m.user?._id || m.user) !== targetUserId) } : prev);
      if (userRef.current?._id && targetUserId === String(userRef.current._id)) {
        leaveVoiceIfInServer(data.serverId);
        setServers((prev: Server[]) => prev.filter((s: Server) => s._id !== data.serverId));
        setSelectedServer((prev: Server | null) => prev && prev._id === data.serverId ? null : prev);
        setSelectedChannel((prev: Channel | null) => (prev && String((prev.server as any)?._id || prev.server) === data.serverId) ? null : prev);
      }
    };
    const handleServerKicked = (data: { serverId: string }) => {
      leaveVoiceIfInServer(data.serverId);
      setServers((prev: Server[]) => prev.filter((s: Server) => s._id !== data.serverId));
      setSelectedServer((prev: Server | null) => prev && prev._id === data.serverId ? null : prev);
      setSelectedChannel((prev: Channel | null) => (prev && String((prev.server as any)?._id || prev.server) === data.serverId) ? null : prev);
    };
    const handleServerDeletedSocket = (data: { serverId: string }) => { handleServerDelete(data.serverId); };
    const handleDmDeleted = (data: { dmId: string }) => {
      setDms((prev: DirectMessage[]) => prev.filter((d: DirectMessage) => d._id !== data.dmId));
      setSelectedDM((prev: DirectMessage | null) => (prev && prev._id === data.dmId) ? null : prev);
      setForwardMessage((prev: Message | null) => (prev && prev.directMessage === data.dmId) ? null : prev);
    };
    const handleUserVerified = (data: { isVerified: boolean }) => {
      if (userRef.current) {
        updateUser({ ...userRef.current, isVerified: data.isVerified });
      }
    };

    socket.on('call-offer', handleCallOffer);
    socket.on('server-member-updated', handleServerMemberUpdate);
    const handlePartnershipUpdate = ({ serverId, partnership, partnerName, partnerAvatar }: { serverId: string } & Pick<Server, 'partnership' | 'partnerName' | 'partnerAvatar'>) => {
      const patch = partnerName === undefined ? { partnership } : { partnership, partnerName, partnerAvatar };
      setServers(previous => previous.map(server => server._id === serverId ? { ...server, ...patch } : server));
      setSelectedServer(previous => previous?._id === serverId ? { ...previous, ...patch } : previous);
    };
    socket.on('server-updated', handleServerUpdate);
    socket.on('server-partnership-updated', handlePartnershipUpdate);
    /*
     * Дружба разорвана — сейчас это происходит при блокировке (см.
     * routes/users.js). Убираем человека из списка сразу: иначе он остаётся
     * среди друзей до перезахода, хотя написать ему уже нельзя.
     */
    const handleFriendRemoved = (data: { userId: string }) => {
      if (!data?.userId) return;
      setFriends((prev: User[]) => prev.filter((f: User) => String(f._id) !== String(data.userId)));
    };

    socket.on('friend-removed', handleFriendRemoved);
    socket.on('user-updated', handleUserUpdate);
    socket.on('server-member-joined', handleServerMemberJoined);
    socket.on('server-member-left', handleServerMemberLeft);
    socket.on('server-kicked', handleServerKicked);
    socket.on('server-deleted', handleServerDeletedSocket);
    socket.on('dm-deleted', handleDmDeleted);
    // Группа изменилась (название, иконка, состав) — или нас в неё добавили.
    const handleDmUpdated = (dm: DirectMessage) => {
      setDms((prev: DirectMessage[]) => prev.some(d => d._id === dm._id)
        ? prev.map(d => d._id === dm._id ? { ...d, ...dm } : d)
        : [dm, ...prev]);
      setSelectedDM((prev: DirectMessage | null) => (prev && prev._id === dm._id) ? { ...prev, ...dm } : prev);
    };
    socket.on('dm-updated', handleDmUpdated);
    // Идущие звонки в переписках: снимок при подключении и изменения по событию.
    const handleDmCallState = ({ dmId, userIds }: { dmId: string; userIds: string[] }) => {
      setDmCalls(prev => {
        const next = { ...prev };
        if (userIds.length) next[dmId] = userIds; else delete next[dmId];
        return next;
      });
    };
    const requestDmCalls = () => socket.emit('get-dm-call-states', null, (states: Record<string, string[]>) => setDmCalls(states || {}));
    socket.on('dm-call-state', handleDmCallState);
    socket.io.on('reconnect', requestDmCalls);
    socket.io.on('reconnect', refreshAfterReconnect);
    requestDmCalls();
    socket.on('user-verified', handleUserVerified);
    return () => {
      socket.off('call-offer', handleCallOffer);
      socket.off('server-member-updated', handleServerMemberUpdate);
      socket.off('server-updated', handleServerUpdate);
      socket.off('server-partnership-updated', handlePartnershipUpdate);
      socket.off('friend-removed', handleFriendRemoved);
      socket.off('user-updated', handleUserUpdate);
      socket.off('server-member-joined', handleServerMemberJoined);
      socket.off('server-member-left', handleServerMemberLeft);
      socket.off('server-kicked', handleServerKicked);
      socket.off('server-deleted', handleServerDeletedSocket);
      socket.off('dm-deleted', handleDmDeleted);
      socket.off('dm-updated', handleDmUpdated);
      socket.off('dm-call-state', handleDmCallState);
      socket.io.off('reconnect', requestDmCalls);
      socket.io.off('reconnect', refreshAfterReconnect);
      socket.off('user-verified', handleUserVerified);
    };
  }, [socket, activeCall, user, updateUser, handleServerUpdate, refreshAfterReconnect]);

  useEffect(() => {
    if (!socket || !user) return;
    const s = socket;
    const handleGlobalMessage = (message: Message) => {
      // Личный чат поднимается наверх при любом новом сообщении — включая своё:
      // ответил человеку, и переписка встала первой, как и ожидаешь.
      //
      // Меняем только updatedAt, а порядок собирает DMSidebar. Так остаётся один
      // источник правды: сервер тоже сортирует по этому полю и обновляет его при
      // отправке. Раньше setDms при новом сообщении не вызывался вовсе, и список
      // стоял в том порядке, в котором пришёл при загрузке, до перезахода.
      if (message.directMessage) {
        setDms((prev: DirectMessage[]) => {
          const i = prev.findIndex((d: DirectMessage) => d._id === message.directMessage);
          if (i === -1) return prev;
          const next = [...prev];
          next[i] = {
            ...next[i],
            updatedAt: message.createdAt || new Date().toISOString(),
            // Превью обновляем здесь же: иначе в списке висел бы прошлый текст
            // до перезагрузки, хотя чат уже поднялся наверх.
            lastMessage: {
              content: message.content || '',
              createdAt: message.createdAt || new Date().toISOString(),
              authorId: message.author?._id || null,
              authorName: message.author?.displayName || message.author?.username || null,
              attachmentCount: message.attachments?.length || 0,
              type: (message as any).type || 'default',
            },
          };
          return next;
        });
      }

      if (message.author._id !== user._id) {
        const isSelected = (selectedChannel && message.channel === selectedChannel._id) || (selectedDM && message.directMessage === selectedDM._id);

        if (!isSelected) {
          const id = message.directMessage || message.channel;
          if (id) setUnreadCounts((prev: Record<string, number>) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));

          // Тост о личном сообщении. Раньше считалось, что их показывает
          // InboxContext, но он обрабатывает только упоминания и события
          // друзей — о личных сообщениях внутри Zvon не сообщалось вовсе.
          if (message.directMessage) {
            const dmId = String(message.directMessage);
            const dm = dmsRef.current.find(d => d._id === dmId);
            const author = message.author.displayName || message.author.username;
            const isGroup = isGroupDM(dm);
            const groupName = dm?.name || (isGroup
              ? dm!.participants.filter(p => p._id !== user._id).map(p => p.displayName || p.username).join(', ')
              : '');
            const attachments = message.attachments?.length || 0;
            const text = message.content?.trim() || (attachments ? `📎 Вложение (${attachments})` : 'Новое сообщение');
            addInboxItem({
              type: 'dm',
              title: isGroup ? `${author} · ${groupName}` : author,
              content: text,
              author: {
                _id: message.author._id, username: author, avatar: message.author.avatar || null,
                badges: message.author.badges, displayedTag: message.author.displayedTag,
              },
              link: { dmId, messageId: message._id },
            });
          }

          // Only show old toast for channel messages WITHOUT mentions of current user.
          // Mentions are handled by InboxContext (persistent + toast).
          const isMentioned = message.mentions?.some(m => m._id === user._id);

          // Муты сервера и канала отключают оповещения о сообщениях.
          const msgServerMuted = !!message.channel && (user.mutedServers || []).some(
            (sid: string) => servers.some(sv => String(sv._id) === String(sid)
              && sv.channels.some(c => c._id === message.channel)));

          if (!message.directMessage && !isMentioned && !msgServerMuted && !(user.mutedChannels || []).includes(String(message.channel))) {
            soundManager.play(SOUNDS.MESSAGE_NOTIFY, 0.5);
            addNotification({
              title: message.author.username, content: message.content, type: 'message', avatar: message.author.avatar || undefined,
              onClick: () => {
                const server = servers.find(s => s.channels.some(c => c._id === message.channel));
                if (server) {
                  setSelectedServer(server);
                  const channel = server.channels.find(c => c._id === message.channel);
                  if (channel) setSelectedChannel(channel);
                  setShowFriends(false); setSelectedDM(null);
                }
              }
            });
          }
        }
      }
    };
    s.on('new-message', handleGlobalMessage);

    const handleMessagePinnedUpdate = (message: Message) => {
      setMessages((prev: Message[]) => prev.map((m: Message) => m._id === message._id ? { ...m, pinned: message.pinned, pinnedAt: message.pinnedAt } : m));
      setDmMessages((prev: Message[]) => prev.map((m: Message) => m._id === message._id ? { ...m, pinned: message.pinned, pinnedAt: message.pinnedAt } : m));

      if (message.pinned) {
        setPinnedMessages((prev: Message[]) => {
          if (prev.some((p: Message) => p._id === message._id)) return prev;
          return [message, ...prev].sort((a, b) => new Date(b.pinnedAt!).getTime() - new Date(a.pinnedAt!).getTime());
        });
      } else {
        setPinnedMessages((prev: Message[]) => prev.filter((p: Message) => p._id !== message._id));
      }
    };

    s.on('message-pinned-update', handleMessagePinnedUpdate);

    return () => {
      s.off('new-message', handleGlobalMessage);
      s.off('message-pinned-update', handleMessagePinnedUpdate);
    };
  }, [socket, user, selectedChannel?._id, selectedDM?._id, servers, addNotification, addInboxItem]);

  useEffect(() => {
    if (!selectedChannel || !socket) return;
    const s = socket;
    if (selectedChannel.type === 'text' || selectedChannel.type === 'voice' || selectedChannel.type === 'room') {
      setSelectedDM(null);
      s.emit('join-channel', selectedChannel._id);
      fetchMessages(selectedChannel._id);
      const handleNewMessage = (message: Message) => {
        if (message.channel === selectedChannel._id) {
          setMessages((prev: Message[]) => {
            if (prev.some((m: Message) => m._id === message._id)) return prev;
            const updated = [...prev, message];
            chatCache.saveMessages(selectedChannel._id, updated);
            return updated;
          });
        }
      };
      const handleMessageDeleted = (messageId: string) => {
        setMessages((prev: Message[]) => {
          const updated = prev.filter((m: Message) => m._id !== messageId);
          chatCache.saveMessages(selectedChannel._id, updated);
          return updated;
        });
      };
      s.on('new-message', handleNewMessage);
      s.on('message-deleted', handleMessageDeleted);
      return () => {
        s.emit('leave-channel', selectedChannel._id);
        s.off('new-message', handleNewMessage);
        s.off('message-deleted', handleMessageDeleted);
      };
    } else { setMessages([]); setSelectedDM(null); }
  }, [selectedChannel, socket, fetchMessages]);

  useEffect(() => {
    if (!selectedDM || !socket) return;
    const s = socket;
    setSelectedChannel(null);
    fetchDMMessages(selectedDM._id);
    const handleNewMessage = (message: Message) => {
      if (message.directMessage === selectedDM._id) {
        setDmMessages((prev: Message[]) => {
          if (prev.some((m: Message) => m._id === message._id)) return prev;
          const updated = [...prev, message];
          chatCache.saveMessages(`dm_${selectedDM._id}`, updated);
          return updated;
        });
      }
    };
    const handleMessageDeleted = (messageId: string) => {
      setDmMessages((prev: Message[]) => {
        const updated = prev.filter((m: Message) => m._id !== messageId);
        chatCache.saveMessages(`dm_${selectedDM._id}`, updated);
        return updated;
      });
    };
    s.on('new-message', handleNewMessage);
    s.on('message-deleted', handleMessageDeleted);
    return () => { s.off('new-message', handleNewMessage); s.off('message-deleted', handleMessageDeleted); };
  }, [selectedDM, socket, fetchDMMessages]);

  const handleCreateServer = useCallback(async (name: string) => {
    try {
      const response = await axios.post('/api/servers', { name });
      setServers((prev: Server[]) => [...prev, response.data]);
      setSelectedServer(response.data);
      if (socket) socket.emit('join-server', response.data._id);
      if (response.data.channels.length > 0) setSelectedChannel(response.data.channels[0]);
    } catch (error) { }
  }, [socket]);

  const handleChannelSelect = useCallback((channel: Channel) => {
    setInitialUnreadCount(unreadCounts[channel._id] || 0);
    setMessages([]);
    setSelectedChannel(channel);
    setSelectedDM(null);
    setShowFriends(false);
    setMobileView('content');

  }, [unreadCounts]);
  // «Вернуться в Zvon» из всплывающего окна трансляции (utils/streamPip):
  // открываем голосовой канал, из которого оно вышло.
  useEffect(() => {
    const onOpenVoiceChannel = (e: Event) => {
      const channelId = (e as CustomEvent<{ channelId: string }>).detail?.channelId;
      const server = servers.find((s: Server) => s.channels?.some((c: any) => String(c._id) === String(channelId)));
      const channel = server?.channels.find((c: any) => String(c._id) === String(channelId));
      if (!server || !channel) return;
      setSelectedServer(server);
      handleChannelSelect(channel as Channel);
    };
    window.addEventListener('zvon:open-voice-channel', onOpenVoiceChannel);
    return () => window.removeEventListener('zvon:open-voice-channel', onOpenVoiceChannel);
  }, [servers, handleChannelSelect]);

  /*
   * Блокировка из меню чата. Помечаем переписку сразу, не дожидаясь
   * перезагрузки списка: иначе человек нажимает «Заблокировать», а поле ввода
   * остаётся на месте — выглядит так, будто ничего не произошло.
   *
   * Сервер приходит к тому же состоянию при следующей загрузке списка, здесь
   * мы лишь опережаем его.
   */
  const handleDMBlocked = useCallback((blockedDm: DirectMessage) => {
    const patch = (d: DirectMessage) => d._id === blockedDm._id
      ? { ...d, blockState: { iBlocked: true, blockedMe: d.blockState?.blockedMe ?? false } }
      : d;
    setDms((prev: DirectMessage[]) => prev.map(patch));
    setSelectedDM((prev: DirectMessage | null) => (prev && prev._id === blockedDm._id) ? patch(prev) : prev);
  }, []);

  const handleStartDM = async (userId: string) => {
    try {
      const response = await axios.get(`/api/direct-messages/user/${userId}`);
      setInitialUnreadCount(unreadCounts[response.data._id] || 0);
      dmOwnerRef.current = response.data._id;
      setDmMessages(dmMemoryRef.current.get(response.data._id) || []);
      setSelectedDM(response.data);
      setSelectedChannel(null);
      setSelectedServer(null);
      setShowFriends(false);
      setMobileView('content');
    } catch (error) { reportDMError(error); }
  };
  const handleStartDirectCall = (user: User, dmId: string) => { setActiveCall({ user, isIncoming: false, dmId, isGroup: false }); };
  const handleStartGroupCall = () => {
    if (!selectedDM || !user) return;
    if (activeCall?.dmId === selectedDM._id) return;
    const dmName = selectedDM.name || selectedDM.participants.filter(p => p._id !== user._id).map(p => p.displayName || p.username).join(', ');
    setActiveCall({
      user: user, // Current user is the one starting, but in group calls this simplifies things
      isIncoming: false,
      dmId: selectedDM._id,
      isGroup: true,
      dmName,
      // В группе уже идёт звонок — просто входим в него. Раньше кнопка
      // звонка заново звонила всем, а войти в идущий звонок было нельзя.
      joinExisting: (dmCallsRef.current[selectedDM._id] || []).length > 0,
    });
  };
  const handleServerDelete = (serverId: string) => {
    setServers(prev => prev.filter(s => s._id !== serverId));
    if (selectedServer?._id === serverId) { setSelectedServer(null); setSelectedChannel(null); }
  };
  const handleDeleteDM = useCallback(async (dm: DirectMessage) => {
    const isGroup = isGroupDM(dm);
    // Группа у остальных остаётся: «удалить» для неё — выйти из неё.
    const ok = await customConfirm(
      isGroup
        ? 'Покинуть группу? Переписка останется у остальных участников, а вернуться можно, только если вас снова добавят.'
        : 'Удалить этот чат у обоих собеседников вместе со всей перепиской? Действие необратимо.',
      isGroup ? 'Покинуть группу' : 'Удалить чат',
      isGroup ? 'Покинуть' : 'Удалить',
      'Отмена'
    );
    if (!ok) return;
    try {
      await axios.delete(`/api/direct-messages/${dm._id}`);
      // Локальное состояние обновится по сокет-событию dm-deleted, но на случай
      // его потери чистим список и здесь.
      setDms((prev: DirectMessage[]) => prev.filter(d => d._id !== dm._id));
      setSelectedDM((prev: DirectMessage | null) => (prev && prev._id === dm._id) ? null : prev);
    } catch (err) { /* ошибку покажет общий обработчик */ }
  }, [customConfirm]);

  const handleServerLeave = useCallback((serverId: string) => {
    setServers(prev => prev.filter(s => s._id !== serverId));
    if (selectedServer?._id === serverId) { setSelectedServer(null); setSelectedChannel(null); }
  }, [selectedServer?._id]);

    const handleShowShowcase = useCallback(() => {
        setShowSettingsModal(false);
        setShowShowcase(true);
        setShowFriends(false);
        setSelectedServer(null);
        setSelectedChannel(null);
        setSelectedDM(null);
        setMobileView('content');
    }, []);

    const handleOpenMiniApp = (app: MiniApp) => {
        // Запоминаем запуск, чтобы предлагать приложение для быстрого повторного
        // вызова (например, из панели голосового чата).
        addRecentMiniApp(app);
        // If app already open but minimized — just restore it.
        setMinimizedMiniAppIds(prev => { const n = new Set(prev); n.delete(app._id); return n; });
        if (!openMiniApps.find(a => a._id === app._id)) {
            setOpenMiniApps([...openMiniApps, app]);
        }
    };

    const handleCloseMiniApp = useCallback((appId: string) => {
        // Функциональный апдейт вместо чтения openMiniApps из замыкания —
        // так колбэк остаётся стабильным между рендерами.
        setOpenMiniApps(prev => prev.filter(a => a._id !== appId));
        setMinimizedMiniAppIds(prev => { const n = new Set(prev); n.delete(appId); return n; });
        // Activity is recomputed by the centralized effect (game > miniapps > null).
    }, []);

    const handleMinimizeMiniApp = useCallback((appId: string) => {
        setMinimizedMiniAppIds(prev => new Set(prev).add(appId));
    }, []);

    const handleRestoreMiniApp = useCallback((appId: string) => {
        setMinimizedMiniAppIds(prev => { const n = new Set(prev); n.delete(appId); return n; });
    }, []);

    const handleUserClick = useCallback((userId: string, event?: React.MouseEvent | CustomEvent, scopeless?: boolean) => {
    setShowProfileUserId(userId);
    setProfileScopeless(!!scopeless);
    if (!isMobile && event) {
      if ('clientX' in event) {
        setProfilePosition({ x: event.clientX, y: event.clientY });
      } else if (event.detail && typeof event.detail.x === 'number') {
        setProfilePosition({ x: event.detail.x, y: event.detail.y });
      }
    } else {
      setProfilePosition(null);
    }
  }, [isMobile]);

  useFriendGameNotifications(friends, handleUserClick);

  const handleServerProfileClick = useCallback((event?: React.MouseEvent) => {
    setShowServerProfile(true);
    if (!isMobile && event) {
      setServerProfilePosition({ x: event.clientX, y: event.clientY });
    } else {
      setServerProfilePosition(null);
    }
  }, [isMobile]);

  // --- Стабильные колбэки для мемоизированных сайдбаров ---
  // Раньше это были инлайн-стрелки прямо в JSX: новая функция на каждый рендер
  // Main обнуляла эффект React.memo у Sidebar/ServerSidebar/DMSidebar, а Main
  // перерисовывается на каждое событие присутствия из сокета.

  const handleSidebarServerSelect = useCallback((server: Server) => {
    if (selectedServerRef.current?._id === server._id) return;
    setSelectedServer(server); setShowFriends(false); setShowShowcase(false); setSelectedDM(null);
    const firstTextChannel = server.channels.find(c => c.type === 'text');
    if (firstTextChannel) {
      setMessages([]);
      setSelectedChannel(firstTextChannel);
      if (!socket) fetchMessages(firstTextChannel._id);
    }
    else if (server.channels.length > 0) setSelectedChannel(server.channels[0]);
    // On mobile, selecting a server stays in sidebar mode to show channel list
  }, [fetchMessages, socket]);

  const handleServerJoined = useCallback((server: Server) => {
    setServers((prev) => [...prev, server]);
    setSelectedServer(server);
    if (socket) socket.emit('join-server', server._id);
    if (server.channels.length > 0) setSelectedChannel(server.channels[0]);
  }, [socket]);

  const handleShowFriendsFromSidebar = useCallback(() => {
    setShowFriends(true); setShowShowcase(false); setSelectedServer(null);
    setSelectedChannel(null); setSelectedDM(null); setMobileView('sidebar');
  }, []);

  const handleOpenJoinModal = useCallback(() => setShowJoinModal(true), []);
  openNotificationTargetRef.current = (item: InboxItem) => {
    const target = item.target;
    const openHome = () => { setSelectedServer(null); setSelectedChannel(null); setSelectedDM(null); };
    if (item.type === 'mention' || item.type === 'dm') {
      if (item.link?.dmId) {
        window.dispatchEvent(new CustomEvent('start-dm-by-id', { detail: { dmId: item.link.dmId } }));
      } else if (item.link?.channelId) {
        const channelId = String(item.link.channelId);
        const server = servers.find(s => s.channels.some(c => String(c._id) === channelId));
        if (server) {
          if (item.link.messageId) setNavIntent('jump', { channelId, messageId: item.link.messageId, createdAt: item.link.createdAt });
          setSelectedServer(server);
          const channel = server.channels.find(c => String(c._id) === channelId);
          if (channel) setSelectedChannel(channel);
          setShowFriends(false);
          setSelectedDM(null);
        }
      }
    } else if (item.type === 'friend_request') {
      setNavIntent('friendsTab', target?.kind === 'friend_accepted' ? 'friends' : 'pending');
      setShowFriends(true);
      openHome();
    } else if (item.type === 'award' && target?.id) {
      setNavIntent('profileAwards', target.id);
      setProfileScopeless(true);
      setProfilePosition(null);
      setShowProfileUserId(target.id);
    } else if (item.type === 'moderation') {
      if (target?.kind === 'support_mail') {
        handleOpenSettings('moderation-mail');
      } else if (target?.kind === 'content_report' && target.id) {
        handleOpenSettings('moderation-reports', { focus: { kind: 'report', id: target.id } });
      } else if (target?.kind === 'problem_report' && target.id) {
        handleOpenSettings('moderation-problems', { focus: { kind: 'problem', id: target.id } });
      } else if (target?.kind === 'vlyne_app_request' && target.id) {
        handleOpenSettings('moderation-vlyneid', { focus: { kind: 'vlyne', id: target.id } });
      } else if ((target?.kind === 'vlyne_app_reply' || target?.kind === 'vlyne_app_decision')) {
        navigate('/vlyneid/developers/cabinet');
      } else if (['moderation_message', 'moderation_violation', 'problem_resolved'].includes(target?.kind || '')) {
        handleOpenSettings('moderation-history');
      }
    }
    setShowInbox(false);
  };

  const handleOpenSettingsModal = useCallback(() => {
    import('../components/SettingsModal');
    setSettingsInitialData(null);
    setSettingsInitialTab('profile');
    setShowSettingsModal(true);
  }, []);
  const handleToggleInbox = useCallback(() => setShowInbox(prev => !prev), []);
  const handleOpenServerSettings = useCallback(() => {
    import('../pages/serverSettings/ServerSettingsLayout');
    setShowServerSettings(true);
  }, []);
  const handleBackToContent = useCallback(() => setMobileView('content'), []);
  const handleOpenCreateGroupModal = useCallback(() => setShowCreateGroupModal(true), []);

  const handleDMSelect = useCallback((dm: DirectMessage) => {
    if (dmOwnerRef.current !== dm._id) {
      dmOwnerRef.current = dm._id;
      setDmMessages(dmMemoryRef.current.get(dm._id) || []);
    }
    setSelectedDM(dm);
    // Канал сбрасывается вместе с сервером: выбранный канал важнее ЛС при
    // выборе экрана (contentKey), и из Ctrl+K, где ЛС открывают прямо со
    // страницы канала, ChannelView рисовался без сервера и ронял приложение.
    setSelectedChannel(null);
    setShowFriends(false);
    setShowShowcase(false);
    setSelectedServer(null);
    setMobileView('content');
  }, []);

  const handleShowFriendsFromDM = useCallback(() => {
    setShowFriends(true);
    setShowShowcase(false);
    setSelectedDM(null);
    setMobileView(isMobile ? 'content' : 'sidebar');
  }, [isMobile]);

  // Новый массив на каждый рендер тоже ломал memo — считаем его только при
  // реальном изменении списка открытых/свёрнутых мини-приложений.
  const minimizedMiniApps = React.useMemo(
    () => openMiniApps.filter(a => minimizedMiniAppIds.has(a._id)),
    [openMiniApps, minimizedMiniAppIds]
  );

  if (loading) return <div className="loading">Загрузка...</div>;

  const recapButton = user && !user.rewind2026?.shortcutOpened && !showSettingsModal ? (
    <button className="year-recap-shortcut" type="button" onClick={() => handleOpenSettings('rewind-2026')}>
      <span aria-hidden="true">❄</span> Итоги 2026
    </button>
  ) : null;
  const titleSlot = recapButton && document.getElementById('recap-title-slot');

  return (
    <div
      className={`main-container ${isMobile ? 'is-mobile' : ''} view-${mobileView} ${(!!(selectedChannel || selectedDM) && mobileView === 'content') ? 'in-conversation' : ''}`}
    >
      {titleSlot ? createPortal(recapButton, titleSlot) : recapButton}
      {snow && !reduceMotion && !performanceMode && <Snowfall />}
      {/* --- SIDEBARS AREA --- */}
      {isMobile ? (
        <div className="mobile-sidebars-wrap">
          <Sidebar
            isMobile={true}
            user={user!} servers={servers} unreadCounts={unreadCounts} selectedServer={selectedServer}
            onServerSelect={handleSidebarServerSelect}
            onCreateServer={handleCreateServer}
            onServerJoined={handleServerJoined}
            onLogout={logout} onShowFriends={handleShowFriendsFromSidebar}
            showFriends={showFriends}
            onShowShowcase={handleShowShowcase}
            showShowcase={showShowcase}
            onServerLeave={handleServerLeave}
            onOpenJoinModal={handleOpenJoinModal}
            onOpenSettings={handleOpenSettingsModal}
            onOpenProfile={handleUserClick}
            onToggleInbox={handleToggleInbox}
            inboxUnreadCount={inboxUnreadCount}
            minimizedMiniApps={minimizedMiniApps}
            onRestoreMiniApp={handleRestoreMiniApp}
            onCloseMiniApp={handleCloseMiniApp}
          />
          {(() => {
            const sidebarKind: 'server' | 'dm' | null =
              selectedServer && !showFriends ? 'server'
              : (!selectedServer && !showShowcase) ? 'dm'
              : null;
            if (!sidebarKind) return null;
            const dir = sidebarKind === 'server' ? 1 : -1;
            return (
              <AnimatePresence mode="wait" initial={false} custom={dir}>
                {sidebarKind === 'server' && (
                  <motion.div
                    key="server-sidebar"
                    className="secondary-sidebar-container"
                    style={{ width: 'calc(100% - 72px)' }}
                    custom={dir}
                    variants={sidebarSwapVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    transition={iosSpring}
                  >
                    <ServerSidebar
                      server={selectedServer!}
                      selectedChannel={selectedChannel}
                      unreadCounts={unreadCounts}
                      onChannelSelect={handleChannelSelect}
                      onChannelCreated={fetchServers}
                      onUserClick={handleUserClick}
                      onOpenSettings={handleOpenServerSettings}
                      onServerClick={handleServerProfileClick}
                      style={FULL_WIDTH_STYLE}
                    />
                  </motion.div>
                )}
                {sidebarKind === 'dm' && (
                  <motion.div
                    key="dm-sidebar"
                    className="secondary-sidebar-container"
                    style={{ width: 'calc(100% - 72px)' }}
                    custom={dir}
                    variants={sidebarSwapVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    transition={iosSpring}
                  >
                    <DMSidebar
                      dms={dms}
                      selectedDM={selectedDM}
                      onDMSelect={handleDMSelect}
                      onShowFriends={handleShowFriendsFromDM}
                      onAddDM={handleOpenCreateGroupModal}
                      onDeleteDM={handleDeleteDM}
                      showFriends={showFriends}
                      currentUser={user!}
                      unreadCounts={unreadCounts}
                      style={FULL_WIDTH_STYLE}
                      isMobile={true}
                      friends={friends}
                      servers={servers}
                      onUserClick={handleUserClick}
                      onStartDM={handleStartDM}
                      onUserBlocked={handleDMBlocked}
                      dmCalls={dmCalls}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            );
          })()}
        </div>
      ) : (
        <React.Fragment>
          <Sidebar
            isMobile={false}
            user={user!} servers={servers} unreadCounts={unreadCounts} selectedServer={selectedServer}
            onServerSelect={handleSidebarServerSelect}
            onCreateServer={handleCreateServer}
            onServerJoined={handleServerJoined}
            onLogout={logout} onShowFriends={handleShowFriendsFromSidebar}
            showFriends={showFriends}
            onShowShowcase={handleShowShowcase}
            showShowcase={showShowcase}
            onServerLeave={handleServerLeave}
            onOpenJoinModal={handleOpenJoinModal}
            onOpenSettings={handleOpenSettingsModal}
            onOpenProfile={handleUserClick}
            onToggleInbox={handleToggleInbox}
            inboxUnreadCount={inboxUnreadCount}
            minimizedMiniApps={minimizedMiniApps}
            onRestoreMiniApp={handleRestoreMiniApp}
            onCloseMiniApp={handleCloseMiniApp}
          />
          {(() => {
            const sidebarKind: 'server' | 'dm' | null =
              selectedServer && !showFriends ? 'server'
              : (!selectedServer && !showShowcase) ? 'dm'
              : null;
            if (!sidebarKind) return null;
            const dir = sidebarKind === 'server' ? 1 : -1;
            return (
              <React.Fragment>
                <AnimatePresence mode="wait" initial={false} custom={dir}>
                  {sidebarKind === 'server' && (
                    <motion.div
                      key="server-sidebar"
                      className="secondary-sidebar-container"
                      style={{ width: `${sidebarWidth}px` }}
                      custom={dir}
                      variants={sidebarSwapVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      transition={iosSpring}
                    >
                      <ServerSidebar
                        server={selectedServer!}
                        selectedChannel={selectedChannel}
                        unreadCounts={unreadCounts}
                        onChannelSelect={handleChannelSelect}
                        onChannelCreated={fetchServers}
                        onUserClick={handleUserClick}
                        onOpenSettings={handleOpenServerSettings}
                        onServerClick={handleServerProfileClick}
                        style={FULL_WIDTH_STYLE}
                      />
                    </motion.div>
                  )}
                  {sidebarKind === 'dm' && (
                    <motion.div
                      key="dm-sidebar"
                      className="secondary-sidebar-container"
                      style={{ width: `${sidebarWidth}px` }}
                      custom={dir}
                      variants={sidebarSwapVariants}
                      initial="initial"
                      animate="animate"
                      exit="exit"
                      transition={iosSpring}
                    >
                      <DMSidebar
                        dms={dms}
                        selectedDM={selectedDM}
                        onDMSelect={handleDMSelect}
                        onShowFriends={handleShowFriendsFromDM}
                        onAddDM={handleOpenCreateGroupModal}
                        onDeleteDM={handleDeleteDM}
                        showFriends={showFriends}
                        currentUser={user!}
                        unreadCounts={unreadCounts}
                        style={FULL_WIDTH_STYLE}
                        isMobile={false}
                        friends={friends}
                        servers={servers}
                        onUserClick={handleUserClick}
                        onStartDM={handleStartDM}
                        onUserBlocked={handleDMBlocked}
                        dmCalls={dmCalls}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>
                <div
                  className="sidebar-resizer"
                  onMouseDown={handleSidebarResizeStart}
                  onTouchStart={handleSidebarResizeStart}
                  title="Перетащите для изменения ширины"
                />
              </React.Fragment>
            );
          })()}
        </React.Fragment>
      )}

      {/* --- CONTENT AREA --- */}
      <div className="main-content-area">
          <VerificationWarning onOpenSettings={() => setShowSettingsModal(true)} />
          {(() => {
            // Mutually-exclusive content swap. Outer key drives section change;
            // inner AnimatePresence inside Channel/DM blocks animates id swap separately.
            const contentKey: string | null = showShowcase ? 'showcase'
              : showFriends ? 'friends'
              : selectedChannel ? `channel-${selectedChannel.type}`
              : selectedDM ? 'dm'
              : !selectedServer ? 'empty-welcome'
              : null;

            return (
              <AnimatePresence mode="wait" initial={false}>
                {contentKey === 'showcase' && (
                  <motion.div
                    key="showcase"
                    className="content-swap-layer"
                    variants={contentSwapVariants}
                    initial="initial" animate="animate" exit="exit"
                    transition={iosSpring}
                  >
                    <Suspense fallback={<LazyViewFallback />}>
                      <ShowcaseView
                        onOpenMiniApp={handleOpenMiniApp}
                        onBack={() => setMobileView('sidebar')}
                        isMobile={isMobile}
                        friends={friends}
                        servers={servers}
                        onUserClick={handleUserClick}
                      />
                    </Suspense>
                  </motion.div>
                )}

                {contentKey === 'friends' && (
                  <motion.div
                    key="friends"
                    className="content-swap-layer"
                    variants={contentSwapVariants}
                    initial="initial" animate="animate" exit="exit"
                    transition={iosSpring}
                  >
                    <Suspense fallback={<LazyViewFallback />}>
                      <FriendsPanel
                        friends={friends}
                        setFriends={setFriends}
                        onStartDM={handleStartDM}
                        onUserClick={handleUserClick}
                        unreadCounts={unreadCounts}
                        onBack={() => setMobileView('sidebar')}
                        isMobile={isMobile}
                        servers={servers}
                      />
                    </Suspense>
                  </motion.div>
                )}

                {contentKey === 'channel-text' && selectedChannel && (
                  <motion.div
                    key="channel-text"
                    className="content-swap-layer"
                    variants={contentSwapVariants}
                    initial="initial" animate="animate" exit="exit"
                    transition={iosSpring}
                  >
                    {/* Plain remount on channel-id change — no inner exit animation.
                        VoiceChannelView portals its controls to #voice-controls-portal,
                        and a delayed unmount made those buttons linger across channel
                        switches. */}
                    <div key={selectedChannel._id} className="content-inner-layer">
                      <Suspense fallback={<LazyViewFallback />}>
                      <ChannelView
                        channel={selectedChannel}
                        server={selectedServer!}
                        messages={messages}
                        socket={socket}
                        onUserClick={handleUserClick}
                        {...unreadPropsFor(selectedChannel._id)}
                        onMarkRead={() => markRead([selectedChannel._id])}
                        hasMore={hasMore}
                        isLoadingMore={isLoadingMore}
                        onLoadMore={loadMoreMessages}
                        pinnedMessages={pinnedMessages}
                        setMessages={setMessages}
                        onBack={() => setMobileView('sidebar')}
                        onToggleMembers={() => {
                          if (isMobile) {
                            setMobileView((prev: string) => prev === 'members' ? 'content' : 'members');
                          } else {
                            setShowMembersSidebar(prev => !prev);
                          }
                        }}
                        showMembersSidebar={isMobile ? mobileView === 'members' : showMembersSidebar}
                        isMobile={isMobile}
                      />
                      </Suspense>
                    </div>
                  </motion.div>
                )}

                {contentKey === 'channel-voice' && selectedChannel && (
                  <motion.div
                    key="channel-voice"
                    className="content-swap-layer"
                    variants={contentSwapVariants}
                    initial="initial" animate="animate" exit="exit"
                    transition={iosSpring}
                  >
                    <div key={selectedChannel._id} className="voice-chat-container">
                      <div className="content-inner-layer">
                        <Suspense fallback={<LazyViewFallback />}>
                        <VoiceChannelView
                          channel={selectedChannel}
                          server={selectedServer!}
                          onUserClick={handleUserClick}
                          onMessageClick={handleStartDM}
                          onCallClick={async (userId) => {
                            try {
                              const response = await axios.get(`/api/direct-messages/user/${userId}`);
                              const other = response.data.participants.find((p: User) => p._id !== user?._id);
                              if (other) handleStartDirectCall(other, response.data._id);
                            } catch (e) { reportDMError(e); }
                          }}
                          onBack={() => setMobileView('sidebar')}
                          isMobile={isMobile}
                          onToggleChat={() => setShowVoiceChat(!showVoiceChat)}
                        />
                        </Suspense>
                      </div>
                      <AnimatePresence>
                        {showVoiceChat && (
                          isMobile ? (
                            <motion.div
                              key="voice-chat-sidebar-mobile"
                              className="voice-chat-sidebar"
                              initial={{ x: '100%' }}
                              animate={{ x: 0 }}
                              exit={{ x: '100%' }}
                              transition={iosSpring}
                            >
                              <Suspense fallback={<LazyViewFallback />}>
                              <ChannelView
                                channel={selectedChannel}
                                server={selectedServer!}
                                messages={messages}
                                socket={socket}
                                onUserClick={handleUserClick}
                                {...unreadPropsFor(selectedChannel._id)}
                        onMarkRead={() => markRead([selectedChannel._id])}
                                hasMore={hasMore}
                                isLoadingMore={isLoadingMore}
                                onLoadMore={loadMoreMessages}
                                pinnedMessages={pinnedMessages}
                                setMessages={setMessages}
                                onBack={() => setShowVoiceChat(false)}
                                isMobile={isMobile}
                              />
                              </Suspense>
                            </motion.div>
                          ) : (
                            <React.Fragment key="voice-chat-sidebar-desktop">
                              <div
                                className="sidebar-resizer"
                                onMouseDown={handleVoiceChatResizeStart}
                                onTouchStart={handleVoiceChatResizeStart}
                                title="Перетащите для изменения ширины"
                              />
                              <div className="voice-chat-sidebar" style={{ width: `${voiceChatWidth}px` }}>
                                <Suspense fallback={<LazyViewFallback />}>
                                <ChannelView
                                  channel={selectedChannel}
                                  server={selectedServer!}
                                  messages={messages}
                                  socket={socket}
                                  onUserClick={handleUserClick}
                                  {...unreadPropsFor(selectedChannel._id)}
                        onMarkRead={() => markRead([selectedChannel._id])}
                                  hasMore={hasMore}
                                  isLoadingMore={isLoadingMore}
                                  onLoadMore={loadMoreMessages}
                                  pinnedMessages={pinnedMessages}
                                  setMessages={setMessages}
                                  onBack={() => setMobileView('sidebar')}
                                  isMobile={isMobile}
                                />
                                </Suspense>
                              </div>
                            </React.Fragment>
                          )
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                )}

                {contentKey === 'channel-room' && selectedChannel && (
                  <motion.div
                    key="channel-room"
                    className="content-swap-layer"
                    variants={contentSwapVariants}
                    initial="initial" animate="animate" exit="exit"
                    transition={iosSpring}
                  >
                    <div key={selectedChannel._id} className="voice-chat-container">
                      <div className="content-inner-layer">
                        <Suspense fallback={<LazyViewFallback />}>
                          <Room3DView
                            channel={selectedChannel}
                            server={selectedServer!}
                            onUserClick={handleUserClick}
                            isMobile={isMobile}
                            onToggleChat={() => setShowVoiceChat(!showVoiceChat)}
                          />
                        </Suspense>
                      </div>
                      <AnimatePresence>
                        {showVoiceChat && (
                          isMobile ? (
                            <motion.div
                              key="room-chat-sidebar-mobile"
                              className="voice-chat-sidebar"
                              initial={{ x: '100%' }}
                              animate={{ x: 0 }}
                              exit={{ x: '100%' }}
                              transition={iosSpring}
                            >
                              <Suspense fallback={<LazyViewFallback />}>
                              <ChannelView
                                channel={selectedChannel}
                                server={selectedServer!}
                                messages={messages}
                                socket={socket}
                                onUserClick={handleUserClick}
                                {...unreadPropsFor(selectedChannel._id)}
                        onMarkRead={() => markRead([selectedChannel._id])}
                                hasMore={hasMore}
                                isLoadingMore={isLoadingMore}
                                onLoadMore={loadMoreMessages}
                                pinnedMessages={pinnedMessages}
                                setMessages={setMessages}
                                onBack={() => setShowVoiceChat(false)}
                                isMobile={isMobile}
                              />
                              </Suspense>
                            </motion.div>
                          ) : (
                            <React.Fragment key="room-chat-sidebar-desktop">
                              <div
                                className="sidebar-resizer"
                                onMouseDown={handleVoiceChatResizeStart}
                                onTouchStart={handleVoiceChatResizeStart}
                                title="Перетащите для изменения ширины"
                              />
                              <div className="voice-chat-sidebar" style={{ width: `${voiceChatWidth}px` }}>
                                <Suspense fallback={<LazyViewFallback />}>
                                <ChannelView
                                  channel={selectedChannel}
                                  server={selectedServer!}
                                  messages={messages}
                                  socket={socket}
                                  onUserClick={handleUserClick}
                                  {...unreadPropsFor(selectedChannel._id)}
                        onMarkRead={() => markRead([selectedChannel._id])}
                                  hasMore={hasMore}
                                  isLoadingMore={isLoadingMore}
                                  onLoadMore={loadMoreMessages}
                                  pinnedMessages={pinnedMessages}
                                  setMessages={setMessages}
                                  onBack={() => setMobileView('sidebar')}
                                  isMobile={isMobile}
                                />
                                </Suspense>
                              </div>
                            </React.Fragment>
                          )
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                )}

                {contentKey === 'dm' && selectedDM && (
                  <motion.div
                    key="dm"
                    className="content-swap-layer"
                    variants={contentSwapVariants}
                    initial="initial" animate="animate" exit="exit"
                    transition={iosSpring}
                  >
                    <motion.div
                      key={selectedDM._id}
                      className="content-inner-layer"
                      initial={{ opacity: 0, x: 8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ type: 'tween', ease: [0.22, 0.8, 0.3, 1], duration: 0.22 }}
                    >
                      <Suspense fallback={<LazyViewFallback />}>
                      <DMView
                        dm={selectedDM}
                        messages={dmMessages}
                        socket={socket}
                        onClose={() => { setSelectedDM(null); setShowFriends(true); setMobileView('sidebar'); }}
                        onStartCall={handleStartDirectCall}
                        onStartGroupCall={handleStartGroupCall}
                        callUserIds={dmCalls[selectedDM._id]}
                        inThisCall={activeCall?.dmId === selectedDM._id}
                        onUserClick={handleUserClick}
                        {...unreadPropsFor(selectedDM._id)}
                        onMarkRead={() => markRead([selectedDM._id])}
                        hasMore={hasMore}
                        isLoadingMore={isLoadingMore}
                        onLoadMore={loadMoreDMMessages}
                        pinnedMessages={pinnedMessages.filter(m => m.directMessage === selectedDM._id)}
                        setMessages={setDmMessages}
                        onBack={() => setMobileView('sidebar')}
                        isMobile={isMobile}
                      />
                      </Suspense>
                    </motion.div>
                  </motion.div>
                )}

                {contentKey === 'empty-welcome' && (
                  <motion.div
                    key="empty-welcome"
                    className="content-swap-layer empty-view"
                    variants={contentSwapVariants}
                    initial="initial" animate="animate" exit="exit"
                    transition={iosSpring}
                  >
                    <h2>Добро пожаловать в {brand.name}!</h2>
                    <p>Выберите друга или сервер, чтобы начать общение</p>
                  </motion.div>
                )}
              </AnimatePresence>
            );
          })()}

          <AnimatePresence>
            {selectedServer && selectedServer.showMembersList !== false && !showFriends && selectedChannel?.type !== 'voice' && selectedChannel?.type !== 'room' && (isMobile ? mobileView === 'members' : showMembersSidebar) && (
              isMobile ? (
                <motion.div
                  key="members-sidebar-motion-mobile"
                  className="members-sidebar-wrapper is-mobile"
                  initial={{ x: '100%' }}
                  animate={{ x: 0 }}
                  exit={{ x: '100%' }}
                  transition={iosSpring}
                >
                  <ServerMembers
                    server={selectedServer}
                    onUserClick={handleUserClick}
                    onBack={handleBackToContent}
                    isMobile={isMobile}
                  />
                </motion.div>
              ) : (
                <React.Fragment key="members-sidebar-desktop">
                  <div
                    className="sidebar-resizer"
                    onMouseDown={handleMembersResizeStart}
                    onTouchStart={handleMembersResizeStart}
                    title="Перетащите для изменения ширины"
                  />
                  <div
                    className="members-sidebar-wrapper"
                    style={{ width: `${membersWidth}px` }}
                  >
                    <ServerMembers
                      server={selectedServer}
                      onUserClick={handleUserClick}
                      onBack={handleBackToContent}
                      isMobile={isMobile}
                    />
                  </div>
                </React.Fragment>
              )
            )}
          </AnimatePresence>
        </div>

      {/* --- MOBILE BOTTOM NAVIGATION --- */}
      {(() => {
        if (!isMobile) return null;
        // Hide while reading a conversation (composer needs the space) and on the
        // full-screen members overlay.
        const inConversation = !!(selectedChannel || selectedDM) && mobileView === 'content';
        if (inConversation || mobileView === 'members' || showServerSettings) return null;

        const active: 'chats' | 'friends' | 'showcase' | 'settings' | 'inbox' | null =
          showInbox ? 'inbox'
          : showSettingsModal ? 'settings'
          : showShowcase ? 'showcase'
          : showFriends ? 'friends'
          : (!selectedServer ? 'chats' : null);

        const goChats = () => {
          setShowSettingsModal(false);
          setSettingsInitialData(null);
          setShowFriends(false); setShowShowcase(false);
          setSelectedServer(null); setSelectedChannel(null);
          setMobileView('sidebar');
        };
        const goFriends = () => {
          setShowSettingsModal(false);
          setSettingsInitialData(null);
          setShowFriends(true); setShowShowcase(false);
          setSelectedServer(null); setSelectedChannel(null); setSelectedDM(null);
          setMobileView('content');
        };

        return (
          <nav className="mobile-bottom-nav">
            <button className={`mbn-item ${active === 'chats' ? 'active' : ''}`} onClick={goChats}>
              <ChatIcon size={22} />
              <span>Чаты</span>
            </button>
            <button className={`mbn-item ${active === 'friends' ? 'active' : ''}`} onClick={goFriends}>
              <UsersIcon size={22} />
              <span>Друзья</span>
            </button>
            <button className={`mbn-item ${active === 'showcase' ? 'active' : ''}`} onClick={handleShowShowcase}>
              <LayoutGridIcon size={22} />
              <span>Витрина</span>
            </button>
            <button className={`mbn-item ${active === 'inbox' ? 'active' : ''}`} onClick={() => setShowInbox(true)} aria-label={`Уведомления${inboxUnreadCount ? `, непрочитанных: ${inboxUnreadCount}` : ''}`}>
              <span className="mbn-icon"><BellIcon size={22} />{inboxUnreadCount > 0 && <span className="mbn-badge">{inboxUnreadCount > 99 ? '99+' : inboxUnreadCount}</span>}</span>
              <span>Уведомления</span>
            </button>
            <button className={`mbn-item ${active === 'settings' ? 'active' : ''}`} onClick={() => { setSettingsInitialData(null); setSettingsInitialTab('profile'); setShowSettingsModal(true); }}>
              <SettingsIcon size={22} />
              <span>Настройки</span>
            </button>
          </nav>
        );
      })()}

      <AnimatePresence>
        {activeCall && (
          <LazyOverlay key="voice-call">
          <VoiceCall
            socket={socket}
            otherUser={activeCall.user}
            dmId={activeCall.dmId}
            isGroup={activeCall.isGroup}
            dmName={activeCall.dmName}
            initialIncomingCall={activeCall.isIncoming}
            joinExisting={activeCall.joinExisting}
            initialOffer={activeCall.offer}
            onEndCall={() => setActiveCall(null)}
            onOpenProfile={handleUserClick}
            onCallConnecting={leaveServerVoiceForCall}
          />
          </LazyOverlay>
        )}
      </AnimatePresence>

      <AnimatePresence>
      {showProfileUserId && (
        <LazyOverlay key="profile-card">
        <UserProfileCard
          interfaceScale={interfaceScale}
          userId={showProfileUserId}
          onClose={() => { setShowProfileUserId(null); setProfilePosition(null); }}
          serverId={profileScopeless ? undefined : selectedServer?._id}
          position={profilePosition}
          onUserClick={handleUserClick}
        />
        </LazyOverlay>
      )}
      </AnimatePresence>

      <AnimatePresence>
        {showServerSettings && selectedServer && <LazyOverlay key="server-settings"><ServerSettingsLayout isOpen={showServerSettings} onClose={() => setShowServerSettings(false)} server={selectedServer} onServerUpdate={handleServerUpdate} onServerDelete={handleServerDelete} /></LazyOverlay>}
      </AnimatePresence>

      <AnimatePresence>
      {showServerProfile && selectedServer && (
        <LazyOverlay key="server-profile">
        <ServerProfileCard
          server={selectedServer}
          onClose={() => { setShowServerProfile(false); setServerProfilePosition(null); }}
          onLeave={handleServerLeave}
          position={serverProfilePosition}
          onUserClick={handleUserClick}
        />
        </LazyOverlay>
      )}
      </AnimatePresence>

      <AnimatePresence>
        {showUserServerProfile && serverProfileServerId && <LazyOverlay key="user-server-profile"><UserServerProfileModal isOpen={showUserServerProfile} onClose={() => setShowUserServerProfile(false)} serverId={serverProfileServerId} onUpdate={handleServerUpdate} /></LazyOverlay>}
      </AnimatePresence>

      <AnimatePresence>
      {showJoinModal && (
        <LazyOverlay key="join-modal">
        <JoinServerModal
          isOpen={showJoinModal}
          onClose={() => setShowJoinModal(false)}
          onJoin={(server) => {
            setServers((prev: Server[]) => [...prev, server]);
            setSelectedServer(server);
            if (socket) socket.emit('join-server', server._id);
            if (server.channels.length > 0) setSelectedChannel(server.channels[0]);
          }}
          onCreate={handleCreateServer}
        />
        </LazyOverlay>
      )}
      </AnimatePresence>

      <AnimatePresence>
      {inviteServerId && (
        <LazyOverlay key="invite-modal">
        <ServerInviteModal
          isOpen={!!inviteServerId}
          serverId={inviteServerId}
          onClose={() => setInviteServerId(null)}
          onJoined={(server) => {
            setServers((prev: Server[]) => prev.some(s => s._id === server._id) ? prev : [...prev, server]);
            setSelectedServer(server);
            if (socket) socket.emit('join-server', server._id);
            const firstTextChannel = server.channels?.find((c: any) => c.type === 'text');
            if (firstTextChannel) setSelectedChannel(firstTextChannel);
            else if (server.channels?.length > 0) setSelectedChannel(server.channels[0]);
            setSelectedDM(null);
            setShowFriends(false);
            setMobileView('content');
          }}
        />
        </LazyOverlay>
      )}
      </AnimatePresence>

      <AnimatePresence>
      {forwardMessage && user && (
        <LazyOverlay key="forward-modal">
        <ForwardMessageModal
          isOpen={!!forwardMessage}
          onClose={() => setForwardMessage(null)}
          message={forwardMessage}
          servers={servers}
          currentUser={user}
          socket={socket}
        />
        </LazyOverlay>
      )}
      </AnimatePresence>

      {/* SettingsModal внутри сам возвращает null при isOpen=false, поэтому
          монтируем его только когда он реально открыт — так чанк настроек
          (вместе с Settings.css) не грузится, пока их не откроют. */}
      <AnimatePresence>
      {showSettingsModal && (
        <LazyOverlay key="settings">
          <SettingsModal
            isOpen={showSettingsModal}
            onClose={() => {
              setShowSettingsModal(false);
              setSettingsInitialData(null);
              setSettingsInitialTab('profile');
            }}
            initialTab={settingsInitialTab}
            initialData={settingsInitialData}
          />
        </LazyOverlay>
      )}
      </AnimatePresence>

      <PostAnnouncements />

      <AnimatePresence>
      {showCreateGroupModal && (
        <LazyOverlay key="create-group">
        <CreateGroupDMModal
          isOpen={showCreateGroupModal}
          onClose={() => setShowCreateGroupModal(false)}
          friends={friends}
          onCreated={async (dmId) => {
            try {
              const res = await axios.get(`/api/direct-messages/${dmId}`);
              setDms((prev: DirectMessage[]) => [res.data, ...prev.filter((d: DirectMessage) => d._id !== dmId)]);
              setSelectedDM(res.data);
              setShowFriends(false);
            } catch (e) { }
          }}
        />
        </LazyOverlay>
      )}
      </AnimatePresence>

      <AnimatePresence>
        {showInbox && (
          <React.Fragment key="inbox-stack">
            <motion.div
              key="inbox-backdrop"
              className="inbox-backdrop"
              onClick={() => setShowInbox(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
            />
            <LazyOverlay key="inbox">
            <Inbox
              onClose={() => setShowInbox(false)}
              onItemClick={openNotificationTarget}
              onOpenModerationHistory={() => {
                setShowInbox(false);
                handleOpenSettings('moderation-history');
              }}
            />
            </LazyOverlay>
          </React.Fragment>
        )}
      </AnimatePresence>
      <div id="voice-controls-portal" />

      {user && (
        <QuickSwitcher
          servers={servers}
          dms={dms}
          friends={friends}
          currentUser={user}
          unreadCounts={unreadCounts}
          onSelectChannel={(server, channel) => {
            setSelectedServer(server);
            setSelectedDM(null);
            setShowFriends(false);
            setShowShowcase(false);
            handleChannelSelect(channel);
          }}
          onSelectDM={handleDMSelect}
          onStartDM={handleStartDM}
          onSelectServer={(server) => { handleSidebarServerSelect(server); setMobileView('sidebar'); }}
        />
      )}

        {openMiniApps.length > 0 && (
          <LazyOverlay>
            <MiniAppContainer
                openApps={openMiniApps}
                minimizedIds={minimizedMiniAppIds}
                onClose={handleCloseMiniApp}
                onMinimize={handleMinimizeMiniApp}
            />
          </LazyOverlay>
        )}
    </div>
  );
};

export default Main;
