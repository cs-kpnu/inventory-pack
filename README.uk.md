<div align="center">
  <a href="https://inventorypack.app/">
    <img src="frontend/public/favicon.svg" width="68" height="68" alt="Логотип InventoryPack" />
  </a>

  <h1>InventoryPack</h1>

  <p>
    Веб-система обліку матеріальних цінностей та QR-інвентаризації для<br />
    Кам'янець-Подільського національного університету імені Івана Огієнка.
  </p>

  <p>
    <a href="https://inventorypack.app/"><img src="https://img.shields.io/badge/live-inventorypack.app-10B981?style=flat-square" alt="Продакшн-версія" /></a>
    <img src="https://img.shields.io/badge/.NET-10-202124?style=flat-square" alt=".NET 10" />
    <img src="https://img.shields.io/badge/Angular-22-202124?style=flat-square" alt="Angular 22" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-202124?style=flat-square" alt="Ліцензія MIT" /></a>
  </p>

  <p>
    <a href="README.md">English</a> &middot; <strong>Українська</strong>
  </p>
</div>

---

InventoryPack замінює паперові відомості й ручну звірку таблиць під час університетської інвентаризації. Вивантаження з бухгалтерії імпортуються з Excel, отримують QR-наклейки, перевіряються на місці камерою смартфона або USB-сканером та експортуються у готові порівняльні відомості.

Робоча версія: **[inventorypack.app](https://inventorypack.app/)**

## Як це працює

1. **Імпорт з Excel** — Завантаження `.xlsx`-вивантаження. Рядки проходять валідацію; проблемні або некоректні записи потрапляють на `/rejected` для розбору, а не губляться мовчки.
2. **Реєстрація та маркування** — Фільтрація каталогу за МВО (матеріально відповідальною особою) і субрахунком, реєстрація активів та генерація QR-кодів формату `UA1:` для друку термонаклейок.
3. **Сесія інвентаризації** — Запуск перевірки по конкретній МВО, субрахунку або всьому каталогу з підрахунком знайдених, відсутніх та позапланових позицій.
4. **Сканування на місці** — Зчитування QR-наклейок камерою смартфона чи USB-сканером із миттєвим оновленням статусів у сесії.
5. **Експорт звітів** — Завантаження порівняльних відомостей у форматах `.xlsx`, `.pdf` або `.csv` із фільтрацією розбіжностей, переліком відсутніх QR-міток і сканів поза межами сесії.

## Статус і план

- [x] Імпорт Excel (`.xlsx`) з валідацією, захистом по кількості та сторінкою `/rejected`
- [x] Каталог активів із фільтрами по МВО та субрахунках, реєстрація й генерація QR-кодів
- [x] Авторизація через Google Sign-In (cookie) та ролі `Admin` / `Operator`
- [x] API сесій інвентаризації та список сесій `/inventory`
- [x] Docker + PostgreSQL + автодеплой на `inventorypack.app`
- [x] Живий екран сесії `/inventory/:id` із мобільним QR-сканером
- [x] Експорт звітів інвентаризації (`.xlsx`, `.pdf`, `.csv`)
- [ ] Окремий мобільний режим для польового сканування без бек-офісних дій
- [ ] Офлайн-стійке PWA-сканування з локальною чергою сканів
- [ ] Розширені інструменти живих сесій, детальніші звіти та гнучкіші фільтри каталогу

## Стек

| Рівень | Технології |
| --- | --- |
| Backend | ASP.NET Core (.NET 10, Minimal APIs, Vertical Slice), EF Core, MiniExcel, QuestPDF |
| Frontend | Angular 22, TypeScript 6, Tailwind CSS v4, іконки Lucide, Vitest |
| База даних | SQLite (локально), PostgreSQL / Npgsql (продакшн) |
| Авторизація | Google ID-token, HTTP-only cookies, RBAC (`Admin` / `Operator`) |
| Хостинг | Docker-контейнер на Heroku (`inventorypack.app`) |

## Локальний запуск

### Що потрібно

- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0)
- [Node.js](https://nodejs.org/) (з npm)

### Запуск бекенду

```bash
dotnet run --project InventoryPack --urls http://localhost:8080
```

При першому запуску в режимі `Development`:
- SQLite автоматично створює `InventoryPack/inventory.db` через `EnsureCreatedAsync()` (без EF-міграцій).
- `DevBypassAuthMiddleware` автоматично авторизує запити як `dev.admin@kpnu.edu.ua` (`Admin`), тож для локальної розробки не потрібні ключі Google OAuth.

### Запуск фронтенду

```bash
cd frontend
npm install
npm start
```

Dev-сервер Angular піднімається на `http://localhost:4200` і проксіює запити `/api` на `http://localhost:8080`.

### Білд і тести

```bash
# Білд бекенду (з перевіркою аналізаторів та стилю коду)
dotnet build InventoryPack

# Юніт-тести фронтенду (Vitest)
cd frontend && npm run test -- --watch=false

# Продакшн-білд фронтенду
cd frontend && npm run build
```

## Конфігурація для продакшну

Поза режимом `Development` задаються такі змінні середовища:

| Змінна | Призначення |
| --- | --- |
| `DATABASE_URL` | Рядок підключення до PostgreSQL (якщо не задано — використовується локальний SQLite) |
| `GOOGLE_CLIENT_ID` | Google OAuth 2.0 Client ID для перевірки ID-токенів входу |
| `ADMIN_EMAILS` | Список email-адрес через кому або крапку з комою для ролі `Admin` |
| `OPERATOR_EMAILS` | Список email-адрес через кому або крапку з комою для ролі `Operator` |

## Команда

Розроблено на кафедрі комп'ютерних наук КПНУ імені Івана Огієнка:

- [@w1zard21-dotcom](https://github.com/w1zard21-dotcom) — розробник
- [@Pusyok](https://github.com/Pusyok) — розробник
- [@kosinov-dev](https://github.com/kosinov-dev) — куратор проєкту

## Ліцензія

Проєкт поширюється під ліцензією [MIT](LICENSE).
