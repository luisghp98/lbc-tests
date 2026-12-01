# LBC Tests

Suite de pruebas End-to-End para la plataforma **Little Buddy Care (LBC)**, escrita con [Playwright](https://playwright.dev/).

## Requisitos

- Node.js 18+
- npm

## Instalación

```bash
npm install
npx playwright install
```

## Configuración

Copiá `.env.example` a `.env` y completá los valores:

```bash
cp .env.example .env
```

El `.env` define el usuario con el que la suite inicia sesión, el entorno (`BASE_URL`, `API_BASE_URL`, `API_KEY`) y, opcionalmente, las credenciales de la matriz de roles. El colegio, el campus y el aula de trabajo se resuelven automáticamente a partir de la sesión de ese usuario — no hace falta fijar ningún identificador a mano salvo que el usuario tenga acceso a más de un colegio.

`.env` está excluido del control de versiones; nunca debe commitearse.

## Ejecución

```bash
# Toda la suite
npx playwright test

# Un archivo puntual
npx playwright test e2e/tests/billing/CP-746-01-to-20-billing.spec.js

# Filtrando por tag
npx playwright test --grep @billing
```

Playwright genera un reporte HTML en `playwright-report/` y un resumen en `test-results.json`.

## Organización del proyecto

```
e2e/
  pages/      Page Objects: uno por módulo de la aplicación
  tests/      Specs, agrupados por dominio funcional
  utils/      Autenticación, cliente de API y helpers compartidos
```

### Specs (`e2e/tests/`)

Los archivos de test se agrupan en una carpeta por dominio funcional, no por tipo de prueba:

| Carpeta | Módulo |
|---|---|
| `billing/` | Facturación: facturas, pagos, cargos |
| `onboarding/` | Alta de niños |
| `classrooms/` | Configuración de aulas |
| `families/` | Familias |
| `permissions/` | Control de acceso por rol |

Dentro de cada carpeta, un archivo puede agrupar varios casos relacionados (por ejemplo, todo el flujo de un módulo en un único `describe`). Cada caso se identifica con un código `CP-<módulo>-<número>` en el título del test, que es lo que aparece en los reportes y permite rastrear el caso hasta su origen (historia de usuario o ticket).

Todo spec sigue el mismo patrón de arranque: un `beforeAll` abre un contexto y una página compartida, inicia sesión una sola vez con `loginViaUI`, e instancia el o los Page Objects que va a usar. Los tests dentro del mismo `describe` reutilizan esa sesión en vez de loguearse cada uno por su cuenta.

### Page Objects (`e2e/pages/`)

Cada Page Object encapsula la interacción con un módulo de la aplicación: navegación, localización de elementos y — cuando aplica — llamadas directas a la API para preparar datos o verificar resultados sin depender de la UI. Son clases simples (`constructor(page)`), sin estado propio más allá de la página de Playwright que reciben.

| Archivo | Cubre |
|---|---|
| `BillingPage.js` | Facturas, pagos y cargos |
| `OnboardingPage.js` | Wizard de alta de niños |
| `ClassroomPage.js` | Aulas |
| `SettingsPage.js` | Configuración de la escuela |

### Utilidades (`e2e/utils/`)

| Archivo | Responsabilidad |
|---|---|
| `auth.ts` | Login por UI y por API. Es el único lugar que conoce el formulario de login y el endpoint de autenticación. |
| `api.ts` | Cliente REST autenticado contra la API (PostgREST/Supabase): agrega los headers de autorización y expone `apiGet`/`apiPost`/`apiPatch`/`apiDelete`. |
| `school.ts` | Resuelve el colegio, campus y aula de trabajo a partir de la sesión del usuario autenticado (ver más abajo). |
| `helpers.ts` | Helpers de UI de uso transversal: localizar un modal, un toast, un campo de formulario por su label, esperar una respuesta de red puntual. |

### Resolución automática de colegio

Ningún test tiene el identificador de un colegio, campus o aula escrito a mano. `school.ts` los resuelve consultando la API con la sesión del usuario definido en `.env`: como las políticas de acceso ya acotan las respuestas a los datos de ese usuario, alcanza con pedir "el colegio del usuario actual" para obtener el correcto. El resultado se cachea durante toda la corrida.

Esto significa que para correr la suite contra otro colegio no hay que tocar ningún archivo de test: basta con cambiar `USER`/`PASSWORD` en `.env`. Si una cuenta tiene acceso a más de un colegio, se puede fijar explícitamente con `SCHOOL_ID` (y opcionalmente `CAMPUS_ID`) en el mismo archivo.

### Datos de prueba

Los tests que necesitan una factura, un cargo o un pago para trabajar los crean por API antes de interactuar con la UI, y los eliminan por API al finalizar — no dependen de datos preexistentes en el ambiente ni los dejan como residuo.

## Pruebas de onboarding (LBC-1702)

Carpeta `e2e/tests/onboarding/`. Comprueban que se genera la factura de onboarding, pero no su pago: los pagos pertenecen al módulo de billing.

| Archivo | Qué cubre |
|---|---|
| `CP-ONB-wizard.spec.js` | Registro completo por el wizard (foto, familiar nuevo, medicación, aula, matrícula), tipo de enrolamiento asociado, medicación guardada, selector de fechas, formatos y tope de la foto, ACH disponible en el paso 2, aulas cerradas sin personal y secciones del detalle del niño. |
| `CP-ONB-api-seguridad.spec.js` | Llamadas directas a la API, sin formulario: sin sesión, token inválido, datos que el formulario valida, escuela ajena y permisos por rol. Etiqueta `@seguridad`. |

**Ejecutar en local**

```bash
npx playwright test e2e/tests/onboarding                          # todo
npx playwright test e2e/tests/onboarding --grep-invert @seguridad # sin las de seguridad
```

**Datos de prueba y limpieza.** Los niños llevan el apellido `QA-Lbc-…` y las aulas `QA-1702-…`. Cada prueba retira lo que crea (el niño, su matrícula en el aula y la asignación de personal) y al empezar hay un barrido de restos de corridas interrumpidas. Las matrículas activas ocupan cupo y activan el ratio, por eso siempre se retiran.

**GitHub Actions.** El workflow `E2E onboarding (preprod)` es manual (*Run workflow*). Necesita tres secretos del repositorio (no variables): `LBC_USER`, `LBC_PASSWORD` y `LBC_API_KEY`. Tiene dos entradas opcionales: `grep` (filtra pruebas) y `grep_invert` (por defecto excluye `@seguridad`). Algunas pruebas solo se ejecutan en CI (`test.fixme(!process.env.CI)`) porque dependen de una conexión estable. El workflow no sube artefactos.

## Pruebas de asistencia (LBC-825)

Carpeta `e2e/tests/asistencia/`. Comprueban los cargos por asistencia (late check-in, early check-in y late check-out), el forzamiento de ratio activo e inactivo y el cambio de aula. Solo se ejecutan en GitHub Actions (`CI=true`).

| Archivo | Qué cubre |
|---|---|
| `CP-ASIS-cargos.spec.js` | A (late check-in), B (early check-in), C (late check-out) y G-01 (gracia con tarifa por minuto): tarifa fija, por minuto y combinada, gracia, política desactivada y desglose del cargo. D-01 (check-in en un día que no está en el tipo de enrolamiento) edita por la interfaz web el horario del tipo "Solo Mañana" (sin matrículas activas) quitándole el día de hoy, registra un niño con ese tipo, comprueba que el check-in se rechaza sin cargo y restaura el horario; corre cualquier día |
| `CP-ASIS-forzamiento.spec.js` | E (forzamiento activo/inactivo en el check-in), F (cambio de aula) y D-02 (la gracia se mide con el horario del niño, no el del aula). E-04 lee del servidor la ventana de trabajo del día (cambia por día: el sábado cierra más temprano) y solo corre mientras la hora actual cae dentro de ella (la presencia del personal y de los niños solo se cuenta con el colegio abierto); se omite si hoy no hay ventana (colegio cerrado) o si la hora actual queda fuera. |
| `CP-ASIS-matricula-fecha.spec.js` | LBC-2010: la fecha de la matrícula (inicio, matrícula y emisión de la factura) sale de la zona del colegio y, si el colegio no tiene zona, de la del dispositivo. M-01 (dispositivo en otra zona), M-02 (colegio puesto temporalmente en una zona cuyo día difiere del de UTC, para distinguir el día del colegio del de UTC) y M-03 (colegio sin zona). Cambia la zona del colegio por unos segundos y la restaura al terminar. No hace falta correrla de noche. |

**Cómo se simula la hora.** `fn_manual_check_in_child` y `fn_manual_check_out_child` aceptan `p_entry_time` y `p_exit_time` (con el desfase de Nueva York); los cargos usan esa hora. Solo se acepta el día de hoy en la zona del colegio, así que las horas se calculan relativas al horario contratado de hoy (cambia por día en el tipo Full Time). La API no deja crear tipos de matrícula.

**Datos y configuración.** El niño QA se registra por el wizard; entre casos se borran su asistencia y cargos. Cada caso fija la política de la escuela (`school_settings`) y el forzamiento (`schools.settings.enforce_child_ratio`); ambos se restauran al terminar. Las aulas `QA-1702-Origen` y `QA-1702-Destino` llevan el ratio *Small Infants* (máx. 4 niños por personal) y personal asignado. Si una ejecución se corta a mitad, hay que comprobar que `Enforzar ratio niño` y las políticas de asistencia sigan como estaban.

```bash
gh workflow run e2e-onboarding.yml -f carpeta=asistencia                          # toda la carpeta
gh workflow run e2e-onboarding.yml -f carpeta=asistencia -f grep="cargos por asistencia"
gh workflow run e2e-onboarding.yml -f carpeta=asistencia -f grep="forzamiento y cambio de aula"
```

## Pruebas de asistencia del staff (LBC-1896)

Carpeta `e2e/tests/asistencia-staff/`. Comprueban el clock-in y el clock-out con el horario del staff, los breaks, el forzamiento del ratio (activo e inactivo), el cambio de aula del staff y la regla del día configurado. Son solo de API (no abren el navegador) y se pueden ejecutar en local o en GitHub Actions.

| Archivo | Qué cubre |
|---|---|
| `CP-STAFF-asistencia.spec.js` | A (clock-in/out y horario del staff, con y sin horario propio), B (breaks), C (forzamiento del ratio en clock-in, clock-out y break), D (cambio de aula: no crea otro clock-in, conserva la hora y las asignaciones, deja traza y cuenta al staff en el aula nueva), E (día configurado) y los exploratorios X-01 a X-03. |

**Ejecutar**

```bash
npx playwright test e2e/tests/asistencia-staff                                        # local
gh workflow run e2e-onboarding.yml -f carpeta=asistencia-staff                        # GitHub Actions
```

**Docente de prueba.** Todo se hace con un único docente (`STAFF_QA_ID`, por defecto `3fd488ed-…`, tipo *teacher* y sin horario de trabajo propio). Al empezar la suite comprueba que no tiene horario propio ni una asistencia real de hoy; si la tiene, se detiene sin tocar nada. Le guarda un horario temporal de hoy con `fn_save_staff_work_schedule` y al terminar lo deja **sin horario** (borrado lógico de sus filas y descansos), como estaba.

**Horario y día.** La ventana de trabajo se calcula con las horas del colegio de hoy (el horario del staff debe estar dentro de ellas): de una hora después de la apertura a una hora antes del cierre. Si la escuela está cerrada (domingo), la suite se omite. La hora se simula con `p_local_time` y `p_entry_time`; el registro real solo acepta el día de hoy en la zona del colegio.

**Aulas y niños.** Las aulas `QA-1702-St…` (prefijo compartido con las otras suites) llevan el ratio *Small Infants* (máx. 4 niños por personal) y el docente asignado; los niños `QA-Lbc-…` se retiran al final. El forzamiento del staff es `schools.settings.enforce_staff_ratio` y el de niños `enforce_child_ratio`; se restauran al terminar. Si una corrida se corta, hay que comprobar que ambos sigan activos y que el docente no tenga horario propio.

**Breaks y hora.** La base rechaza un break que empieza en el futuro (`staff_break_in_future`, arreglo de la LBC-2009) y los casos B-01 a B-07 usan horas fijas del día: se omiten si la hora del colegio es anterior al inicio del horario del staff más 130 minutos (con el colegio abriendo a las 07:00, antes de las 10:10).

**Límite conocido.** Con la sesión de administrador el clock-out no se completa: el aula exige cerrar su registro de asistencia desde la app del staff y la base responde `classroom_attendance_register_pending`. Por eso A-05, A-06 y D-05 comprueban la validación del horario, que la asistencia sigue abierta y el aula a la que apunta el rechazo. La bitácora de eventos (`staff_event_logs`) no es legible con este usuario.
