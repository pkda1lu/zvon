import React, { createContext, useContext, useEffect, useState, useRef } from 'react';
import { io, Socket } from 'socket.io-client';
import { AnimatePresence } from 'framer-motion';
import { useAuth } from './AuthContext';
import { useNotifications } from './NotificationContext';
import ReconnectingOverlay from '../components/ReconnectingOverlay';

interface SocketContextType {
  socket: Socket | null;
  connected: boolean;
}

const SocketContext = createContext<SocketContextType | undefined>(undefined);

export const useSocket = () => {
  const context = useContext(SocketContext);
  if (!context) throw new Error('useSocket must be used within SocketProvider');
  return context;
};

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'https://zvonserver.ru';
const OVERLAY_DELAY = 60000; // 1 minute in ms

export const SocketProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { token, logout } = useAuth();
  const { addNotification } = useNotifications();

  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(true); // Default to true to prevent flash
  const [showOverlay, setShowOverlay] = useState(false);
  const disconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (token) {
      const newSocket = io(SOCKET_URL, {
        auth: { token, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
        transports: ['websocket'],
        reconnection: true,
        reconnectionAttempts: Infinity, // Keep trying
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
      });

      newSocket.on('connect', () => {
        console.log('Successfully connected to Socket.io');
        setConnected(true);
        setShowOverlay(false);
        if (disconnectTimerRef.current) {
          clearTimeout(disconnectTimerRef.current);
          disconnectTimerRef.current = null;
        }
      });

      newSocket.on('disconnect', (reason) => {
        console.warn('Socket disconnected:', reason);
        setConnected(false);
        
        // Start 3-minute timer
        if (!disconnectTimerRef.current) {
          disconnectTimerRef.current = setTimeout(() => {
            setShowOverlay(true);
          }, OVERLAY_DELAY);
        }
      });

      newSocket.on('connect_error', (err) => {
        setConnected(false);
        if (!disconnectTimerRef.current) {
          disconnectTimerRef.current = setTimeout(() => {
            setShowOverlay(true);
          }, OVERLAY_DELAY);
        }
      });

      // 'notification' (сообщения модерации) обрабатываются в InboxContext —
      // там они сохраняются во «Входящих» и показывают тост. Здесь не дублируем.

      /*
       * Отказы сервера. Раньше событие 'error' не слушал никто, и любой отказ
       * происходил молча: человек нажимал «отправить» или «позвонить», а в
       * ответ — ничего. Именно так выглядела блокировка до этой правки.
       *
       * Показываем только то, что предназначено человеку: у сообщения есть
       * текст. Служебные ошибки без текста в лицо не суём.
       */
      newSocket.on('error', (data: any) => {
        const text = typeof data === 'string' ? data : data?.message;
        if (!text) return;
        addNotification({
          title: data?.blocked ? 'Недоступно' : 'Не удалось выполнить',
          content: text,
          type: 'error'
        });
      });

      newSocket.on('account-banned', (data: any) => {
        addNotification({
          title: 'Блокировка аккаунта',
          content: data.message,
          type: 'error'
        });
        setTimeout(() => logout(), 5000);
      });

      setSocket(newSocket);

      return () => { 
        if (disconnectTimerRef.current) clearTimeout(disconnectTimerRef.current);
        newSocket.close(); 
      };
    }
  }, [token]);

  return (
    <SocketContext.Provider value={{ socket, connected }}>
      <AnimatePresence>
        {showOverlay && <ReconnectingOverlay key="reconnecting" />}
      </AnimatePresence>
      {children}
    </SocketContext.Provider>
  );
};
