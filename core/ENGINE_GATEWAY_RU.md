# Core ↔ SAMURAI Engine gateway

## Назначение

Core подписывает короткоживущие Ed25519 assertions для каждого вызова Engine. Приватный ключ остаётся только на сервере Core. Engine хранит только публичные ключи. Для каждого вызова выпускается новый jti; Engine отклоняет повторное использование.

Gateway не принимает произвольные URL или HTTP-методы. Разрешены только задачи Engine: create/read/plan/run/approve/stop. Для task-specific операций assertion содержит task_id.

## Конфигурация Core

В core/.env задаются:

- ENGINE_GATEWAY_API_KEY — отдельный случайный серверный ключ для маршрутов /api/engine/*. Не использовать CORE_API_KEY повторно. Не включать в APK, JS-клиент или браузер.
- SAMURAI_ENGINE_URL — origin Engine. Для удалённого узла обязателен HTTPS; HTTP допускается только для loopback.
- CORE_ENGINE_ED25519_PRIVATE_KEY_FILE — путь к PEM приватному ключу Ed25519 вне Git, права файла 0600.
- CORE_ENGINE_KEY_ID — идентификатор ключа, например core-key-1.
- CORE_ENGINE_ISSUER=samurai-core
- CORE_ENGINE_AUDIENCE=samurai-engine

Создание пары ключей на сервере Core:

```bash
mkdir -p secrets
chmod 700 secrets
openssl genpkey -algorithm ED25519 -out secrets/core-engine-private.pem
chmod 600 secrets/core-engine-private.pem
```

Получить base64url raw public key (вывод безопасно передать администратору Engine):

```bash
node scripts/print-engine-public-key.js
```

Скрипт выводит только публичный ключ. Никогда не копировать приватный PEM в Engine.

## Конфигурация Engine

В .env Engine установить:

```env
SAMURAI_AUTH_MODE=signed_assertion
SAMURAI_AUTH_ISSUER=samurai-core
SAMURAI_AUTH_AUDIENCE=samurai-engine
SAMURAI_AUTH_PUBLIC_KEYS={"core-key-1":"PASTE_BASE64URL_PUBLIC_KEY"}
```

Переключать Engine в signed_assertion только после настройки Core, сверки kid, issuer и audience, а также проверки тестового запроса. В противном случае API будет закрыт для Core.

## Core gateway routes

Все маршруты требуют X-Engine-Gateway-Key:

- GET /api/engine/tasks
- POST /api/engine/tasks
- GET /api/engine/tasks/:id
- GET /api/engine/tasks/:id/events
- POST /api/engine/tasks/:id/plan
- POST /api/engine/tasks/:id/run
- POST /api/engine/tasks/:id/approve с JSON {"approved":true|false}
- POST /api/engine/tasks/:id/stop

Ответы Engine и HTTP status проксируются. Секреты подписи и assertion не возвращаются клиенту.

## Ограничения и остаточная работа

- Это server-to-server gateway. Не встраивать gateway key в Android.
- ENGINE_GATEWAY_API_KEY сейчас даёт доступ к операциям gateway целиком; пользовательская multi-tenant авторизация и делегирование полномочий ещё не реализованы.
- Engine хранит использованные jti в SQLite; для нескольких Engine-инстансов потребуется общий атомарный replay store.
- До production включения нужны CI, тест на совместимость реальных Core/Engine конфигураций и TLS-сетевой маршрут.
- Утверждение платежей, подписок, юридических согласий и других критических действий остаётся отдельным подтверждением в Engine; gateway не должен автоматически подтверждать их.
