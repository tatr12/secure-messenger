# VØIDEN Messenger

Private encrypted messenger MVP.

## Каналы (v1)

В приложении есть отдельный раздел публичных и приватных каналов:

- публичные каналы доступны в каталоге и поддерживают подписку;
- приватные каналы не показываются в каталоге и доступны только после приглашения;
- создавать и публиковать записи могут владелец и администраторы канала.

Публикации каналов в v1 хранятся на сервере и **не являются E2EE**. Для
сквозного зашифрованного общения используйте личные чаты. Вложения каналов,
реакции и комментарии будут добавляться отдельными этапами с самостоятельной
моделью доступа.

Стек:

Backend:
- Python
- FastAPI
- PostgreSQL
- Redis
- WebSocket
- Alembic

Frontend:
- React
- Vite
- JavaScript

Infrastructure:
- Docker Compose
- Nginx


## Запуск проекта


### 1. Клонирование

git clone git@github.com:tatr12/secure-messenger.git

cd secure-messenger


### 2. Создать env

cp .env.example .env


Заполнить необходимые параметры.


### 3. Запуск backend

docker compose up -d


### 4. Frontend

cd e2ee-frontend

npm install

npm run dev


Frontend:
http://127.0.0.1:5174


Backend:
http://127.0.0.1:8000


## Важно

Не работать напрямую в main.

Создать свою ветку:

git checkout -b feature/my-feature


После изменений:

git add .

git commit -m "description"

git push origin feature/my-feature


Далее создать Pull Request в GitHub.


## Production: TLS и звонки

Для production Nginx требует существующие локальные пути `TLS_CERT_PATH` и
`TLS_KEY_PATH` из `.env`. Ключ сертификата не хранится в репозитории.

Аудио- и видеозвонки требуют HTTPS. Для соединения пользователей из разных
сетей настройте STUN/TURN в `.env`:

- `WEBRTC_STUN_URLS` — список `stun:` / `stuns:` URL через запятую;
- `WEBRTC_TURN_URLS` — список `turn:` / `turns:` URL через запятую;
- `TURN_SHARED_SECRET` — secret для coturn `static-auth-secret`, только в `.env`;
- `TURN_CREDENTIAL_TTL_SECONDS` — срок жизни выдаваемой TURN-подписи.

Сервер выдаёт браузеру только краткоживущие TURN credentials для активной
сессии; shared secret на frontend не передаётся. Проверить локальное окружение
можно командой `scripts/dev-check.sh`.

## Production: готовность и защита авторизации

- `GET /health` — liveness-проверка процесса;
- `GET /health/ready` — readiness-проверка PostgreSQL и Redis; Docker healthcheck
  использует именно её;
- login, регистрация, подтверждение почты и refresh-сессия ограничены Redis по
  IP-адресу. Превышение лимита возвращает `429` и `Retry-After`;
- Redis недоступен — auth-операции временно возвращают `503`, чтобы защита не
  отключалась незаметно.

Значения `AUTH_*_RATE_*` задаются в `.env`. В production backend не должен быть
доступен напрямую извне: Nginx передаёт реальный IP через `X-Real-IP`.
