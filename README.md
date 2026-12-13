# Arena Info

Локальная система управления компьютерным клубом. Состоит из админского приложения, локального сервера, агентов на игровых компьютерах и необязательной интеграции со SmartShell.

Интерфейс и визуальный стиль взяты из подготовленного макета Figma. Все данные мониторинга и управления передаются только внутри локальной сети.

## Состав проекта

- `src/` — React + Vite + Tailwind интерфейс админки (русский язык, адаптивная вёрстка).
- `server/` — локальный HTTP/WebSocket сервер, API, журнал действий, установщик агента и модуль SmartShell.
- `electron/` — десктопная оболочка для админского компьютера.
- `agent/` — Python-агент для игровых компьютеров Windows: метрики, файлы, питание и удалённый экран.
- `server/smartshell/` — отдельный процесс SmartShell: авторизация, GraphQL-клиент, кэш и операции.

## Быстрый запуск для разработки

Требуется Node.js 20+.

```bash
npm install
npm run dev
```

- Интерфейс: `http://127.0.0.1:12000`
- API: `http://127.0.0.1:12001`
- Демо-режим включается автоматически при запуске через `npm run dev`.

Другие команды:

```bash
npm run dev:server   # только API
npm run dev:web      # только Vite
npm test             # тесты сервера
npm run test:agent   # тесты Python-агента
npm run build        # production-сборка интерфейса
npm run build:agent  # Windows: собрать agent/dist/ArenaAgent.exe
npm run package:dir  # Electron-приложение в release/
npm run package      # установщик Electron (NSIS на Windows)
```

## Запуск админского приложения

```bash
npm run build
npm start
```

`npm start` запускает Electron, который сам поднимает локальный сервер и открывает интерфейс. В production-сборке сервер работает внутри Electron и использует `safeStorage` операционной системы для секретов SmartShell.

Порт по умолчанию — `17001`. Если он занят, сервер автоматически проверяет следующие порты. Порт можно изменить в разделе «Настройки → Общие»; новое значение применяется после перезапуска приложения. Порты ниже `10000`, а также `8000` и `8080` не используются.

## Агент на игровом компьютере

1. Откройте в админке «Настройки → Агент» и скопируйте команду установки.
2. На игровом компьютере запустите PowerShell **от имени администратора** и вставьте команду.
3. Установщик скачает пакет с админского сервера, разместит его в `%ProgramData%\ArenaInfo\Agent`, настроит права и создаст две задачи: `ArenaInfoAgent` — системный агент при старте Windows, и `ArenaInfoAgentSession` — интерактивный помощник при входе пользователя.
4. При первом запуске установщик один раз показывает окно проверки параметров: имя компьютера, IP, MAC, процессор, видеокарта, версия Windows. Имя можно изменить — именно оно будет отображаться в админке.

Как это работает при смене оболочки и релоге:

- Системный агент запускается от `SYSTEM` при старте Windows, не зависит от пользовательской сессии и продолжает мониторинг и соединение с админкой при выходе из SmartShell в стандартную оболочку Windows.
- Интерактивный помощник запускается при входе пользователя и отвечает за захват экрана и ввод. При релоге он автоматически запускается снова и переподключается к системному агенту; системный агент при этом не перезапускается.
- Если пользователь не вошёл в Windows, мониторинг, файлы и команды питания продолжают работать, а удалённый экран временно недоступен — это ожидаемо для защиты рабочего стола.
- Связь между системным агентом и помощником идёт только через loopback `127.0.0.1`; порт по умолчанию `17011`, при занятости выбирается следующий свободный. Порт можно задать параметром `--session-port` (выше `10000`) или `-SessionPort` при установке.

### Сборка ArenaAgent.exe

`ArenaAgent.exe` — это автономный Windows-агент, который установщик скачивает с админского сервера. Собрать его можно **только на Windows**: PyInstaller не выполняет кросс-компиляцию, поэтому на Linux/macOS получится бинарник для текущей ОС, а не `.exe`.

Что нужно на компьютере сборки:

- Windows 10/11 x64.
- Python 3.11+ x64 с Python в `PATH` (при установке включите «Add Python to PATH»).
- PowerShell.
- Интернет для первого `pip install` зависимостей. На игровых компьютерах интернет не нужен.

Сборка из корня репозитория:

```powershell
# Если установлен Node.js и зависимости проекта:
npm run build:agent

# Либо напрямую, без npm:
powershell -NoProfile -ExecutionPolicy Bypass -File agent\build.ps1
```

Если `python` не найден в `PATH`, передайте полный путь к `python.exe`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File agent\build.ps1 -Python "C:\Python311\python.exe"
```

Скрипт создаст `agent\.venv`, установит зависимости из `agent\requirements.txt` и PyInstaller, затем соберёт one-file приложение. Результат:

```text
agent\dist\ArenaAgent.exe
```

Проверка результата:

```powershell
Get-Item agent\dist\ArenaAgent.exe | Select-Object FullName, Length, LastWriteTime
```

Что происходит дальше:

- При запуске сервера из исходников он ищет файл по пути `agent\dist\ArenaAgent.exe` и отдаёт его по адресу `/install/agent.exe`.
- Для Electron-приложения соберите установщик после появления exe: `npm run package`. Файл попадёт в `release\win-unpacked\resources\agent\dist\ArenaAgent.exe` и в установленный пакет.
- В админке откройте «Настройки → Агент». Если сборка найдена, появится ссылка `ArenaAgent.exe`; если написано «ArenaAgent.exe ещё не собран», сервер не видит файл по ожидаемому пути.

Частые проблемы:

- `python : command not found` — Python не добавлен в `PATH`; используйте параметр `-Python` с полным путём.
- PowerShell блокирует скрипт — используйте `-ExecutionPolicy Bypass`, как в командах выше.
- `pip` не может скачать пакеты — на машине сборки нужен интернет или заранее подготовленный локальный wheel-репозиторий.
- Антивирус удаляет собранный exe — добавьте папку сборки в исключения или подпишите `ArenaAgent.exe` сертификатом.
- Предупреждение про `pynvml` при сборке не мешает работе: пакет `nvidia-ml-py` предоставляет модуль `pynvml`.

#### Если `pypi.org` недоступен

Ошибки `ReadTimeoutError` и `Connection broken` означают, что компьютер сборки не может достучаться до PyPI. Это не ошибка кода агента. Проверить доступность можно командой `Test-NetConnection pypi.org -Port 443`. Есть четыре варианта:

1. Собрать через GitHub Actions. В репозитории откройте **Actions → Build ArenaAgent.exe → Run workflow**, дождитесь окончания и скачайте artifact `ArenaAgent-windows-x64`. Windows-раннер GitHub имеет доступ к PyPI, а ваш клубный компьютер — нет. Сборка также запускается автоматически при push изменений в `agent/**`.
2. Собрать офлайн из wheel-файлов. На Windows-компьютере с интернетом выполните:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File agent\download-wheels.ps1
```

Скрипт скачает wheel-файлы в `agent\wheels`. Перенесите папку `agent\wheels` на компьютер без интернета и выполните:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File agent\build.ps1 -WheelDir agent\wheels
```

3. Использовать внутреннее PyPI-зеркало:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File agent\build.ps1 `
  -PipIndexUrl "http://192.168.1.10:8081/repository/pypi/simple" `
  -PipTrustedHost "192.168.1.10"
```

4. Указать корпоративный прокси перед запуском сборки:

```powershell
$env:HTTPS_PROXY = "http://proxy.company.local:3128"
$env:HTTP_PROXY = "http://proxy.company.local:3128"
powershell -NoProfile -ExecutionPolicy Bypass -File agent\build.ps1
```

Скрипт сборки больше не обновляет `pip` без необходимости и повторяет запросы к PyPI с таймаутом 60 секунд. Параметры можно изменить:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File agent\build.ps1 `
  -PipTimeout 120 -PipRetries 10
```

Требования к игровому компьютеру:

- Windows 10/11, Python 3.11+ — если на сервере ещё нет готового `ArenaAgent.exe`.
- Для части датчиков температуры и вентиляторов может потребоваться запущенный LibreHardwareMonitor (WMI-датчики). NVIDIA GPU читается через NVML.
- Для температуры и Package Power процессоров AMD Ryzen нужен драйвер PawnIO. Установщик агента скачивает его с админского сервера (`/install/pawnio.exe`) и ставит автоматически.
- Для удалённого экрана и управления нужна активная интерактивная сессия пользователя; системная задача и задача сессии создаются с максимальными правами.
- В удалённом управлении доступны качество JPEG до `100%` и частота до `60 FPS` (варианты `30` и `60`). Высокие значения заметно увеличивают трафик и нагрузку на сеть.

Установка без мастера (необязательно):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File agent\installer\install-agent.ps1 -Server "http://192.168.1.10:17001" -Key "КЛЮЧ" -Name "PC-01" -NoSetup
```

Агент не требует интернета для работы. Если `ArenaAgent.exe` не собран, установщик использует исходники и Python-зависимости; в полностью изолированной сети заранее соберите exe или подготовьте пакеты Python на игровом компьютере.

## SmartShell

Раздел «Настройки → SmartShell» позволяет указать телефон, пароль и Club ID, проверить подключение, увидеть статус авторизации и информацию о клубе, выполнить синхронизацию или отключить интеграцию.

SmartShell — необязательный модуль:

- приложение и локальные агенты запускаются без него;
- при отключённой интеграции, отсутствии интернета или ошибке API локальный мониторинг и управление продолжают работать;
- данные SmartShell кэшируются в `smartshell-cache.json`, интерфейс показывает время последней успешной синхронизации и признак устаревания;
- фоновый процесс автоматически повторяет синхронизацию и получает токен заново при истечении срока действия.

Используется официальная схема SmartShell: GraphQL endpoint `https://billing.smartshell.gg/api/graphql`, `login`, `hostsOverview`, `myClub`, `myClubs`, а также разрешённые операции `createCommand` и `setHostServiceMode`. Логин и пароль хранятся только в защищённом хранилище ОС; токены не выводятся в интерфейс, журналы и не передаются агентам.

В разделе «Сопоставление компьютеров» локальный агент можно связать с хостом SmartShell по ID, имени, IP или MAC. Аппаратные метрики (CPU, GPU, вентиляторы, диски) всегда берутся только у локального агента и не перезаписываются данными SmartShell.

## Датчики LibreHardwareMonitor

В каталоге `sensors/ArenaSensors` находится небольшой .NET-помощник, который использует `LibreHardwareMonitorLib 0.9.7-pre794` — ту же библиотеку, что и старый `RemMon.exe`. Он запускается агентом как дочерний процесс и отдаёт JSON с:

- названием CPU и GPU;
- температурой CPU, GPU и GPU hotspot;
- загрузкой CPU/GPU;
- потреблением CPU/GPU в ваттах;
- оборотами вентиляторов и процентом ШИМ;
- загрузкой видеопамяти.

Агент автоматически ищет `ArenaSensors.exe` рядом с `ArenaAgent.exe` или в `%ProgramData%\ArenaInfo\Agent`. Если helper отсутствует или не запускается, агент продолжает работать на встроенных датчиках (`psutil`, NVML, WMI).

Сборка helper’а:

```powershell
dotnet publish sensors\ArenaSensors\ArenaSensors.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o sensors\ArenaSensors\dist
```

GitHub Actions собирает `ArenaSensors.exe` вместе с `ArenaAgent.exe`. Установщик скачивает оба файла с `/install/agent.exe` и `/install/sensors.exe`.

Для AMD Ryzen helper использует драйвер PawnIO: сначала пытается открыть PawnIO, затем HAWK. Установщик агента автоматически скачивает `PawnIO_setup.exe` с `/install/pawnio.exe` и запускает его с параметром `-install`. Официальный установщик: https://pawnio.eu/ (исходники: https://github.com/namazso/PawnIO, GPLv2).

## SmartShell overlay (Tampermonkey)

Скрипт `extension/arena-smartshell.user.js` добавляет в hover-карточку компьютера на карте клуба SmartShell метрики Arena и кнопки управления.

Установка:

1. Запустите Arena Core на компьютере, где выполнен вход в SmartShell.
2. Откройте в Tampermonkey ссылку `http://127.0.0.1:<порт>/extension/arena-smartshell.user.js` или установите файл `extension/arena-smartshell.user.js` вручную.
3. При необходимости откройте меню Tampermonkey → «Arena: настроить подключение» и укажите адрес Core и токен расширения.
4. Откройте карту клуба SmartShell и наведите курсор на карточку ПК.

Скрипт сопоставляет `data-id` карточки с `smartShellHostId` локального компьютера, а при его отсутствии — по имени хоста и номеру карточки. Кнопка RustDesk использует `rustdesk.path` и `rustdesk.args` из настроек Core; `{id}` заменяется на RustDesk ID компьютера. Кнопка Wake-on-LAN отправляет magic packet на сохранённый MAC-адрес.

## Безопасность и сеть

- По умолчанию админский API доступен только с localhost. Для доступа с других компьютеров включите соответствующий пункт в настройках и передавайте admin-token (поле `adminToken` в `settings.json`).
- WebSocket админки проверяет Origin; сторонние веб-страницы не получают доступ к API.
- Агенты подключаются по отдельному ключу; ключ можно перевыпустить в настройках агента.
- Пароль и телефон SmartShell не записываются в `settings.json`; токены и учётные данные лежат в зашифрованном хранилище.
- Для работы агентов на игровых компьютерах админский компьютер должен принимать входящие подключения на выбранном порту (разрешите его в брандмауэре Windows).

## Где хранятся данные

- Electron: каталог `app.getPath("userData")` (обычно `%APPDATA%\Arena Info`).
- Сервер без Electron: `~/.arena-info` или `ARENA_DATA_DIR`.
- Агент: `%ProgramData%\ArenaInfo\Agent` (`config.json`, `bootstrap.json`, `agent.log`).
- Журналы действий: `logs/` внутри каталога данных; фильтрация по дням доступна на странице «Логи».

## Тесты

```bash
npm test
npm run test:agent
npx tsc --noEmit
```

Серверные тесты проверяют локальный API, WebSocket агента, метрики, переименование, сопоставление SmartShell, журналы, установщик, CORS/Origin и обработку ошибок GraphQL. Тесты агента проверяют конфигурацию, файловые операции, протокол и метрики.
