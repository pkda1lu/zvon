# <img src="client/public/zvonlogonew.png" width="48" align="center" alt="" /> Звон 3.4.3

Звон объединяет личные и групповые чаты, голосовые каналы и видеозвонки. Соберите друзей на сервере, покажите игру со звуком или откройте мини-приложение прямо во время разговора.

[Скачать для Windows x64](https://github.com/pkda1lu/zvon/releases/download/v3.4.3/Zvon_3.4.3_x64-setup.exe) · [Что нового](docs/releases/v3.4.3.md) · [Все функции](FEATURES.md)

## Итоги 2026

Откройте **Настройки → Итоги 2026**. Звон покажет, сколько времени вы провели в голосе, где общались чаще всего и какая планета стала символом вашего года. После полного просмотра верхняя кнопка исчезнет. Раздел в настройках останется.

На экране Полярной звезды нажмите **Скачать итоги года**, чтобы сохранить вертикальную карточку PNG или 12-секундное видео MP4 с музыкой. Оба формата имеют разрешение 1080 × 1920. Если браузер не поддерживает запись MP4, можно скачать PNG.

## Устройство проекта

| Каталог | Назначение |
| --- | --- |
| [client/src](client/src) | Интерфейс на React и TypeScript, сборка через Vite |
| [client/src-tauri](client/src-tauri) | Клиент для Windows на Rust, Tauri 2 и WebView2 |
| [server](server) | API на Node.js и Express, MongoDB, Socket.IO |
| [bot-example](bot-example) | Пример бота |
| [docs](docs) | Интеграции, сборка и выпуск обновлений |

## Локальный запуск

Понадобятся Git, Node.js 22.12 или новее в ветке 22, npm и MongoDB. Для звонков и отправки писем настройте соответствующие сервисы в окружении сервера.

Склонируйте проект и установите серверные зависимости.

```bash
git clone https://github.com/pkda1lu/zvon.git
cd zvon/server
npm install
cp .env.example .env
```

В `server/.env` задайте `PORT`, `MONGODB_URI` и собственный `JWT_SECRET`. Затем выполните `npm run dev`.

Во втором терминале из корня репозитория запустите веб-клиент.

```bash
cd client
npm install
cp .env.example .env
npm run dev
```

Проверьте, что адрес API в `client/.env` указывает на ваш сервер. Для разработки настольной версии остановите веб-клиент и запустите `npm run tauri:dev` из каталога `client`.

## Сборка для Windows

После настройки [окружения Tauri](docs/desktop-tauri.md) выполните в каталоге `client` команду `npm run tauri:build`. Установщик появится в `client/src-tauri/target/release/bundle/nsis`. Подпись и подготовка файлов автообновления описаны в том же руководстве.

## Для разработчиков

Мини-приложения открываются в изменяемом по размеру окне. Размещайте их по HTTPS и проверьте, что правила `frame-ancestors` и `X-Frame-Options` разрешают встраивание в нужный клиент Звона.

- [Вход через VLyne ID](docs/vlyne-id.md)
- [Интеграция с играми](docs/game-integration.md)
- [Награды](docs/awards.md)
- [Брендинг](BRANDING.md)
- [Участие в разработке](CONTRIBUTING.md)
- [Сообщить об уязвимости](SECURITY.md)

## Лицензия

Код Звона распространяется по [лицензии MIT](LICENSE). Автор проекта — [pkda1lu](https://github.com/pkda1lu). Для [Liquid Glass и шрифта Manrope](client/public/licenses) и [карт планет](client/public/rewind/planets/CREDITS.txt) действуют указанные в проекте условия.
