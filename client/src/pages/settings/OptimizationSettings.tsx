import React from 'react';
import { useAppearance } from '../../contexts/AppearanceContext';
import { SettingsToggle } from './SettingsUI';

const OptimizationSettings: React.FC = () => {
    const { 
        reduceMotion, setReduceMotion,
        snow, setSnow,
        performanceMode, setPerformanceMode, theme, liquidGlass, setLiquidGlass
    } = useAppearance();

    return (
        <div className="settings-content-inner">
            <h2 className="settings-page-title">Оптимизация</h2>
            <div className="settings-card">
                <div className="settings-row">
                    <div className="settings-row-text">
                        <h3>Лёгкий снег</h3>
                        <p>{reduceMotion || performanceMode
                            ? 'Снег приостановлен настройками анимации или производительности.'
                            : 'По умолчанию снег идёт с декабря по февраль. Ваш выбор сохранится на этом устройстве.'}</p>
                    </div>
                    <SettingsToggle label="Лёгкий снег" checked={snow} onChange={setSnow} />
                </div>
            </div>
            <p className="settings-description">Настройте визуальные эффекты для повышения производительности на слабых устройствах.</p>
            
            <div className="settings-card">
                <div className="settings-row">
                    <div className="settings-row-text">
                        <h3>Liquid Glass</h3>
                        <p>{performanceMode || theme === 'amoled'
                            ? 'Эффект приостановлен. Он доступен в тёмной теме без режима производительности.'
                            : 'Преломление фона и светлые грани панелей, меню и кнопок. Настройка действует на этом устройстве.'}</p>
                    </div>
                    <SettingsToggle label="Liquid Glass" checked={liquidGlass} onChange={setLiquidGlass} />
                </div>
            </div>

            <div className="settings-card">
                <div className="settings-row">
                    <div className="settings-row-text">
                        <h3>Отключить анимации</h3>
                        <p>Убирает плавные переходы и движения интерфейса. Рекомендуется для слабых GPU.</p>
                    </div>
                    <SettingsToggle checked={reduceMotion} onChange={setReduceMotion} />
                </div>
            </div>

            <div className="settings-card">
                <div className="settings-row">
                    <div className="settings-row-text">
                        <h3>Отключить блюр (Performance Mode)</h3>
                        <p>Выключает размытие заднего плана (эффект стекла). Значительно повышает FPS в приложении.</p>
                    </div>
                    <SettingsToggle checked={performanceMode} onChange={setPerformanceMode} />
                </div>
            </div>
        </div>
    );
};

export default OptimizationSettings;
