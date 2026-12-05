# Настройка и развёртывание

Инструкция предназначена для нового отдельного экземпляра. Не применяйте её к существующему боту или рабочей базе.

## База данных

Создайте пустой проект Supabase. В SQL Editor примените файлы целиком в указанном порядке:

1. [db/setup.sql](../db/setup.sql)
2. [db/memory.sql](../db/memory.sql)
3. [db/memory-summaries.sql](../db/memory-summaries.sql)
4. [db/social-memory.sql](../db/social-memory.sql)
5. [db/social-memory-budget.sql](../db/social-memory-budget.sql)
6. [db/social-memory-private-answers.sql](../db/social-memory-private-answers.sql)
7. [db/portfolio-safety.sql](../db/portfolio-safety.sql)
8. [db/self-hosted-memory.sql](../db/self-hosted-memory.sql)
9. [db/release-hardening.sql](../db/release-hardening.sql)

Нужен канонический HTTPS-адрес *.supabase.co, publishable key (или legacy anon key) и JWT с подписанным claim role=team_assistant_runtime. Роль создаётся последним SQL-файлом. Service-role/secret key для runtime не используется; последняя миграция отзывает у роли service_role доступ к таблицам и RPC приложения. Проверьте RLS и права RPC. База привязывается к конфигурации экземпляра; изменение привязанных настроек требует новой БД или отдельно проверенной миграции. Последний SQL-файл отзывает стандартные grants на будущие таблицы и sequences в public и прямые grants на будущие функции для anon/authenticated/service_role. PostgreSQL по умолчанию выдаёт EXECUTE на новые функции роли PUBLIC; для каждой новой функции в public явно выполняйте `REVOKE EXECUTE FROM PUBLIC, anon, authenticated, service_role`, затем выдавайте только необходимые права runtime-роли. Новым таблицам включайте RLS.

## Выдача ограниченного JWT

Предпочтительный вариант — асимметричный ключ ES256. На доверенной локальной машине выполните `supabase gen signing-key --algorithm ES256`, импортируйте созданный ключ в Supabase как новый standby signing key, затем активируйте его согласно [официальной инструкции](https://supabase.com/docs/guides/auth/signing-keys). Не передавайте приватную часть ключа приложению или хостингу. Для выпуска ограниченного токена используйте CLI-команду `supabase gen bearer-jwt --role team_assistant_runtime` из той среды, где доступен приватный ключ. Заголовок ES256/RS256 должен содержать `kid` активного ключа. Payload обязан содержать `role=team_assistant_runtime` и `exp` не более чем через 7 суток; `iat` допускается, но не обязателен. Приложение отвергает другие роли, неподдерживаемые алгоритмы и токены с более длинным сроком.

Legacy HS256 — совместимость, не рекомендуемый вариант для новых проектов. Только если проект ещё использует legacy JWT secret, можно выполнить `JWT_SIGNING_SECRET=... JWT_HOURS=24 node scripts/mint-runtime-jwt.mjs` на доверенной локальной машине. Не передавайте signing secret приложению или хостингу. Не публикуйте выданный JWT. Для новых signing keys используйте ES256 и Supabase CLI.

Передайте только готовый JWT в SUPABASE_RUNTIME_JWT и публичный ключ API в SUPABASE_PUBLISHABLE_KEY. Не используйте service_role или ключи sb_secret_. Обновляйте JWT до истечения срока; смена JWT не меняет привязку БД. Проверка роли и срока в приложении не проверяет подпись — подпись проверяет Data API. На реальном проекте отдельно подтвердите, что JWT работает только с ролью team_assistant_runtime и не имеет прав на другие ресурсы. Если signing key недоступна, настройка live-режима не завершена; не обходите ограничение service-role ключом.

## Параметры окружения

Скопируйте [.env.example](../.env.example) в .env. Все секреты должны оставаться на сервере.

| Переменная | Назначение |
| --- | --- |
| APP_MODE | demo (по умолчанию), synthetic-live или self-hosted |
| SYNTHETIC_LIVE_MODE / SYNTHETIC_DATA_ONLY | Обе true для synthetic-live. Это подтверждение оператора, а не автоматическая проверка содержимого сообщений; используйте отдельные ресурсы с искусственными данными. |
| SELF_HOSTED_ACKNOWLEDGE_DATA_TRANSFER | Подтверждение условий передачи данных для self-hosted |
| ALLOW_EXTERNAL_AI | Разрешение вызовов Gemini |
| GEMINI_API_KEY / GEMINI_MODEL | Основной ключ и доступная ему модель |
| GEMINI_BACKUP_API_KEY / GEMINI_BACKUP_MODEL | Необязательный резерв |
| AI_DAILY_LIMIT | Общая суточная квота вызовов Gemini, включая embeddings, по умолчанию 1000 |
| TELEGRAM_BOT_TOKEN / TELEGRAM_BOT_USERNAME | Токен и имя своего бота |
| TELEGRAM_CHAT_ID / TELEGRAM_THREAD_ID | Разрешённая группа и тема |
| TELEGRAM_ALLOWED_USER_IDS | Числовые ID отправителей через запятую |
| TELEGRAM_OWNER_USER_IDS / TELEGRAM_RESPECTFUL_USER_IDS | Подмножества разрешённых ID |
| TELEGRAM_PARTICIPANT_NAMES_JSON | Словарь ID → отображаемое имя |
| ALLOW_PRIVATE_CHAT | Личные диалоги для разрешённых участников |
| TELEGRAM_MEDIA_ENABLED | Явное разрешение отправлять медиа в Gemini |
| ASSISTANT_NAME / ASSISTANT_PERSONA | Имя и стиль professional, friendly или technical |
| ASSISTANT_CUSTOM_PROMPT / ASSISTANT_MENTION_ALIASES | Пользовательский промпт и варианты обращения в self-hosted |
| TEAM_GITHUB_REPOSITORY | Один репозиторий owner/repo |
| ALLOW_REPOSITORY_CONTENT | Разрешение чтения по запросу владельца |
| ALLOW_PRIVATE_REPOSITORY / GITHUB_READ_TOKEN | Приватное чтение с токеном минимальных прав одного репозитория |
| ALLOW_PRIVATE_SOURCE_TO_AI / REPOSITORY_AI_PATH_PREFIXES | Дополнительное разрешение и список допустимых путей для передачи приватных исходников в AI; по умолчанию отключено |
| GITHUB_NOTIFICATION_USER_ID | Разрешённый владелец, получатель приватных уведомлений |
| ALLOW_PRIVATE_GITHUB_AI_NOTIFICATIONS | Пояснение фиксированных метаданных приватных событий без инструментов и токена GitHub |
| MEMORY_ENABLED | Заметки и история |
| MEMORY_SEMANTIC / MEMORY_SUMMARY | Личный семантический поиск и сводки |
| MEMORY_QUERY_DAILY_LIMIT / MEMORY_INDEX_DAILY_LIMIT / MEMORY_SUMMARY_DAILY_LIMIT | Дополнительные квоты памяти, помимо общего лимита AI |
| SOCIAL_MEMORY_ENABLED / SOCIAL_DAILY_LIMIT / SOCIAL_TIME_ZONE | Общая социальная память, лимит и часовой пояс |
| SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY / SUPABASE_RUNTIME_JWT | URL выделенной БД, публичный API key и ограниченный JWT |
| GITHUB_WEBHOOK_SECRET / TELEGRAM_WEBHOOK_SECRET / TICK_SECRET | Три разных случайных секрета не короче 24 символов |
| RETENTION_DAYS | Хранение 1–30 дней, по умолчанию 30 |
| PORT | HTTP-порт, по умолчанию 3000 |

Для каждого секрета отдельно выполните:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

## Запуск

- Node.js 22.16+ (22–24). Установка: `npm ci --ignore-scripts`. Запуск с переменными хостинга: `npm start`; локально: `node --env-file=.env --experimental-strip-types src/server.ts`.
- Разместите за HTTPS reverse proxy с ограничением размера тела, числа соединений и частоты запросов. Это обязательный внешний уровень защиты.
- GitHub: JSON webhook на https://YOUR_HOST/webhooks/github с HMAC-секретом. Подпишитесь на нужные события PR, Issues, Push и CI.
- Telegram: setWebhook на https://YOUR_HOST/webhooks/telegram, secret_token из конфигурации, allowed_updates=["message"]. Получатели личных сообщений должны сначала написать боту.
- POST /tick требует Authorization: Bearer и TICK_SECRET. Worker работает периодически.
- GET /health проверяет конфигурацию, но не подтверждает доступность провайдеров.

## Подключение рабочих ресурсов

До подключения рабочих ресурсов используйте искусственные данные в отдельной среде. Проверьте подписи, чужого отправителя, чат и тему, личную доставку, отсутствие чужой памяти, запрет приватного GitHub в группе, квоты, повторные попытки, очистку и отсутствие внешних запросов в деморежиме.

Оператор отвечает за согласие участников, законность передачи данных и условия API. Gemini может получать текстовый контекст и медиа целиком. Редакция текста не является гарантией DLP. Общую тему могут читать не только разрешённые отправители. Runtime не принимает service role; доверенная роль приложения имеет доступ только к выделенным таблицам и RPC, а не к произвольной БД. Журнал защиты от повторов хранит ID и ключевые HMAC 90 дней без тел событий. Старая подписанная доставка после этого срока не гарантированно распознаётся; внешние ограничения обязательны. Не используйте рабочие секреты и конфиденциальные данные при первоначальной настройке.
