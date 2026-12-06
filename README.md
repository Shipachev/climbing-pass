# ClimbPass 3

PWA для абонементов, посещений скалодрома и тренировок. Google-вход по разрешённому email, серверная история, локальная копия IndexedDB и очередь для работы без сети. Один проход расходуется при регистрации посещения; визит сразу сохраняется в истории, без статусов начала и завершения.

## Запуск

Нужны Node.js >=22.12 и MySQL 8. Установить зависимости `npm ci`, подготовить `.env` по `.env.example`, настроить Google OAuth и allowlist согласно [руководству эксплуатации](CONTEXT.md#эксплуатация).

```sh
npm run migrate
node --env-file=.env scripts/allow-user.js user@example.com enable
npm run dev
```

Адрес: http://localhost:4173. Origin должен совпадать с APP_ORIGIN и OAuth redirect URI. Первый вход требует сети. Пользовательских операций с JSON нет; резервирование и восстановление выполняются на сервере.

## Проверки

```sh
npm run check
npm run build
npm test
```

Для интеграции задайте DATABASE_URL отдельной БД с именем, заканчивающимся `_test`, APP_ORIGIN=http://localhost:4173; выполните миграции в ней. `npm run test:integration` проверяет реальные транзакции БД. `npx playwright install chromium` и `npm run test:e2e` проверяют интерфейс, локальную очередь при недоступности API, два устройства и ширины 320–1280px на синтетическом транспорте без MySQL. Реальный Google-вход проверяется отдельно с OAuth credentials; обхода входа в приложении нет.

## Документация

- [Как пользоваться приложением](CONTEXT.md#работа-с-приложением)
- [Устройство и эксплуатация](CONTEXT.md)
- [Состояние и следующий шаг](STATE.md)
- [Принятые решения](DECISIONS.md)
- [История изменений и приёмка](HISTORY.md)

Приложение размещено по адресу [climb-pass.app.shipachev.com](https://climb-pass.app.shipachev.com/).
