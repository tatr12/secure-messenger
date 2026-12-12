# VØIDEN Messenger

Private encrypted messenger MVP.

## Каналы (v1)

В приложении есть отдельный раздел публичных и приватных каналов:

- публичные каналы доступны в каталоге и поддерживают подписку;
- приватные каналы не показываются в каталоге и доступны только после приглашения;
- создавать и публиковать записи могут владелец и администраторы канала.

Публикации каналов в v1 хранятся на сервере и **не являются E2EE**. Для
сквозного зашифрованного общения используйте личные чаты. Публикации поддерживают реакции и одно фото. Фото можно перетащить с устройства или из открытого личного чата в черновик канала. После публикации оно доступно читателям канала.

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


## Локальная разработка

Используйте Docker Compose из корня проекта и Node.js 22.12+ (или 24 LTS).
Для локальных тестов Python нужен Python 3.12. При первом запуске скопируйте
`.env.example` в `.env`, задайте пароль PostgreSQL и тот же пароль в
`DATABASE_URL`. Для новой установки сгенерируйте приватный
`JWT_SECRET_KEY` командой `openssl rand -hex 32`. Для существующего
окружения сохраните действующий `.env`.

```sh
make start
cd e2ee-frontend
npm ci
npm run dev
```

- Frontend и ссылки из Mailpit: [127.0.0.1:5174](http://127.0.0.1:5174/).
- Backend readiness: [127.0.0.1:8000/health/ready](http://127.0.0.1:8000/health/ready).
- Почта разработки: [Mailpit](http://127.0.0.1:8026/).
- Из корня проекта: `make status`, `make backend-logs`, `make stop`.
  Backend запускает Alembic перед Uvicorn. Проверка ревизии:
  `docker compose exec -T backend alembic current`.

Используйте один origin во всех браузерных профилях. Старый Vite на 5173
или браузерный origin `localhost` хранят отдельные локальные данные. При
сбое доставки письма повторите регистрацию с тем же логином, email и
паролем. Ссылка действует 15 минут. После истечения срока тот же процесс
создаёт новую ссылку. После перезагрузки приложения введите пароль, чтобы
разблокировать ключи для истории.

### Проверки

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements/dev.txt
make check
cd e2ee-frontend
npm run lint && npm test && npm run build
```

Для smoke test нужны Chrome и отдельное тестовое окружение.

```sh
.venv/bin/python -m pip install playwright
.venv/bin/python scripts/smoke-browser.py --origin http://127.0.0.1:5174 --mailpit http://127.0.0.1:8026
```

Укажите адреса отдельного тестового окружения. Полный сценарий в Chrome
регистрирует три учётные записи, создаёт сообщения, вложения и каналы и
расходует обычную квоту регистрации. Камера и микрофон синтетические.

Для отдельной проверки через WebKit:

```sh
.venv/bin/python -m playwright install webkit
.venv/bin/python scripts/smoke-browser.py --browser webkit --origin http://127.0.0.1:5174 --mailpit http://127.0.0.1:8026
```

Этот сценарий проверяет вход, расшифровку фото, сигнал воспроизведения голосового
и перенос фото из диалога в черновик канала с последующей публикацией. Для
проверки системного Safari и реального телефона используйте отдельные устройства.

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
сессии; shared secret на frontend не передаётся. Для проверки отдельного
стека TLS и мониторинга используйте `scripts/dev-check.sh`.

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
