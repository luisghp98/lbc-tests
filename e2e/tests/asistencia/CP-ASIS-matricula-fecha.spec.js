const { test, expect } = require('@playwright/test');
const { loginViaUI } = require('../../utils/auth');
const { asUser, rest } = require('../../utils/rest');
const { QaCleanup } = require('../../utils/qa');
const { registrarNino } = require('../../utils/wizard');
const { informar } = require('../../utils/informe');

// LBC-2010: la matrícula creada de noche debe quedar con la fecha local del colegio, no con la de UTC.
// El arreglo toma la fecha local del navegador (local_date) y el servidor la acepta si está a un día o menos de la fecha UTC.
// Para no esperar a la noche se fija el reloj del navegador en las 01:30 UTC de hoy: en Nueva York todavía es el día anterior (20:30 o 21:30),
// igual que a partir de las 19:00 locales en invierno. El servidor sigue con su fecha UTC real, que es la de hoy.
test.describe('ASIS: fecha de la matrícula creada de noche (LBC-2010)', { tag: '@asistencia' }, () => {
  test.setTimeout(300_000);
  test.describe.configure({ retries: 0 }); // cada reintento volvería a registrar al niño

  const limpieza = new QaCleanup();
  let headers;

  test.beforeAll(async () => {
    headers = await asUser();
    await limpieza.sweep(headers);
  });

  test.afterAll(async () => {
    headers = await asUser();
    await limpieza.run(headers);
  });

  /** Registra un niño por el wizard con el navegador en esa zona y con el reloj fijado a las 01:30 UTC de hoy; devuelve las fechas guardadas. */
  async function registrarDeNoche(browser, timezoneId) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId });
    try {
      const page = await context.newPage();
      await loginViaUI(page);
      const hoyUtc = new Date().toISOString().slice(0, 10);
      await page.clock.setFixedTime(new Date(`${hoyUtc}T01:30:00Z`));
      const fechaNavegador = await page.evaluate(() => new Date().toLocaleDateString('en-CA'));
      const { id } = await registrarNino(page, limpieza);
      const una = async (tabla, query) => ((await rest(tabla, { headers, query })).json || []);
      const [nino] = await una('children', `id=eq.${id}&select=*`);
      const [matricula] = await una('enrollments', `child_id=eq.${id}&select=*`);
      const facturas = await una('invoices', `child_id=eq.${id}&select=*`);
      const dia = (f) => (f ? String(f).slice(0, 10) : f);
      return {
        hoyUtc, fechaNavegador, nino, matricula, facturas,
        fechas: {
          'children.enrollment_date': dia(nino && nino.enrollment_date),
          'enrollments.enrollment_date': dia(matricula && matricula.enrollment_date),
          'enrollments.start_date': dia(matricula && matricula.start_date),
          'invoices.issue_date': facturas.map((f) => dia(f.issue_date)),
          'invoices.due_date': facturas.map((f) => dia(f.due_date)),
        },
      };
    } finally {
      await context.close();
    }
  }

  test('M-01: de noche en Nueva York (ya es mañana en UTC) la matrícula queda con la fecha local y no con la de UTC', async ({ browser }) => {
    const r = await registrarDeNoche(browser, 'America/New_York');
    const ayer = new Date(Date.parse(`${r.hoyUtc}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
    expect(r.fechaNavegador, 'el reloj simulado del navegador debe estar en el día anterior al de UTC').toBe(ayer);
    informar('ASIS-M-01', `navegador en ${r.fechaNavegador} (NY, de noche); servidor en UTC ${r.hoyUtc}; fechas guardadas: ${JSON.stringify(r.fechas)}`);
    expect(r.matricula, 'el niño debe tener matrícula').toBeTruthy();
    expect(r.fechas['enrollments.start_date'], `enrollments.start_date debe ser la fecha local (${ayer}) y no la de UTC (${r.hoyUtc})`).toBe(ayer);
    expect(r.fechas['enrollments.enrollment_date'], 'enrollments.enrollment_date').toBe(ayer);
    expect(r.fechas['children.enrollment_date'], 'children.enrollment_date').toBe(ayer);
    for (const f of r.fechas['invoices.issue_date']) expect(f, 'invoices.issue_date').toBe(ayer);
  });

  // Informativo: el arreglo toma la fecha del navegador. Con el dispositivo en UTC la matrícula de esa misma noche queda con la fecha de UTC (la de mañana en Nueva York).
  test('M-02 (informativo): con el dispositivo en UTC la matrícula de esa misma noche toma la fecha de UTC', async ({ browser }) => {
    const r = await registrarDeNoche(browser, 'UTC');
    informar('ASIS-M-02', `dispositivo en UTC, navegador en ${r.fechaNavegador}; servidor en UTC ${r.hoyUtc}; fechas guardadas: ${JSON.stringify(r.fechas)}`);
  });
});
