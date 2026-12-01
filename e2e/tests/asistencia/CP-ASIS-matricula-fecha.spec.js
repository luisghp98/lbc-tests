const { test, expect } = require('@playwright/test');
const { loginViaUI } = require('../../utils/auth');
const { asUser, rest } = require('../../utils/rest');
const { QaCleanup } = require('../../utils/qa');
const { registrarNino } = require('../../utils/wizard');
const { StaffQA } = require('../../utils/staff');
const { informar } = require('../../utils/informe');

// LBC-2010: las fechas de la matrícula (inicio, matrícula e emisión de la factura) salen del día local del colegio (schools.timezone), no del dispositivo.
// Solo si el colegio no tiene zona configurada se usa la fecha del dispositivo. due_date no cambia (inicio del periodo + 30 días).
// No hace falta correrlo de noche: se simula un dispositivo en una zona cuyo día es distinto al del colegio en ese momento.
test.describe('ASIS: fecha de la matrícula según la zona del colegio (LBC-2010)', { tag: '@asistencia' }, () => {
  test.setTimeout(300_000);
  test.describe.configure({ retries: 0 }); // cada reintento volvería a registrar al niño

  const limpieza = new QaCleanup();
  let headers; let colegio; let zonaOriginal;
  const fechaEn = (zona) => new Date().toLocaleDateString('en-CA', { timeZone: zona });
  // Zonas lejanas: una va 18 h por delante de Nueva York y la otra 6 h por detrás; a cualquier hora al menos una cae en otro día.
  const zonaConOtroDia = (zonaColegio) => ['Pacific/Auckland', 'Pacific/Pago_Pago', 'Pacific/Kiritimati'].find((z) => fechaEn(z) !== fechaEn(zonaColegio));
  const colegioPatch = (body) => rest('schools', { method: 'PATCH', headers, query: `id=eq.${colegio}`, body });

  test.beforeAll(async () => {
    headers = await asUser();
    const s = new StaffQA(headers); await s.iniciar();
    colegio = s.schoolId;
    zonaOriginal = (await rest('schools', { headers, query: `id=eq.${colegio}&select=timezone` })).json[0].timezone;
    await limpieza.sweep(headers);
  });

  test.afterAll(async () => {
    headers = await asUser();
    const r = await colegioPatch({ timezone: zonaOriginal });
    console.log(`[MATRICULA] zona del colegio restaurada (${zonaOriginal}): HTTP ${r.status}`);
    await limpieza.run(headers);
    expect((await rest('schools', { headers, query: `id=eq.${colegio}&select=timezone` })).json[0].timezone, 'la zona del colegio queda como estaba').toBe(zonaOriginal);
  });

  /** Registra un niño por el wizard con el navegador en esa zona y devuelve las fechas guardadas. */
  async function registrarDesde(browser, zonaDispositivo) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, timezoneId: zonaDispositivo });
    try {
      const page = await context.newPage();
      await loginViaUI(page);
      const fechaDispositivo = await page.evaluate(() => new Date().toLocaleDateString('en-CA'));
      const { id } = await registrarNino(page, limpieza);
      const una = async (tabla, query) => ((await rest(tabla, { headers, query })).json || []);
      const [nino] = await una('children', `id=eq.${id}&select=*`);
      const [matricula] = await una('enrollments', `child_id=eq.${id}&select=*`);
      const facturas = await una('invoices', `child_id=eq.${id}&select=*`);
      const dia = (f) => (f ? String(f).slice(0, 10) : f);
      return {
        fechaDispositivo, matricula,
        fechas: {
          'enrollments.start_date': dia(matricula && matricula.start_date),
          'enrollments.enrollment_date': dia(matricula && matricula.enrollment_date),
          'children.enrollment_date': dia(nino && nino.enrollment_date),
          'invoices.issue_date': facturas.map((f) => dia(f.issue_date)),
        },
      };
    } finally {
      await context.close();
    }
  }

  const comprobar = (fechas, esperada) => {
    expect(fechas['enrollments.start_date'], 'enrollments.start_date').toBe(esperada);
    expect(fechas['enrollments.enrollment_date'], 'enrollments.enrollment_date').toBe(esperada);
    expect(fechas['children.enrollment_date'], 'children.enrollment_date').toBe(esperada);
    for (const f of fechas['invoices.issue_date']) expect(f, 'invoices.issue_date').toBe(esperada);
  };

  test('M-01: con el dispositivo en otra zona, la matrícula toma el día local del colegio y no el del dispositivo', async ({ browser }) => {
    expect(zonaOriginal, 'el colegio de pruebas debe tener zona horaria configurada').toBeTruthy();
    const zona = zonaConOtroDia(zonaOriginal);
    test.skip(!zona, 'Ninguna zona de prueba tiene hoy un día distinto al del colegio');
    const esperada = fechaEn(zonaOriginal);
    const r = await registrarDesde(browser, zona);
    informar('ASIS-M-01', `colegio en ${zonaOriginal} (${esperada}); dispositivo en ${zona} (${r.fechaDispositivo}); fechas guardadas: ${JSON.stringify(r.fechas)}`);
    expect(r.fechaDispositivo, 'el dispositivo simulado debe estar en otro día').not.toBe(esperada);
    expect(r.matricula, 'el niño debe tener matrícula').toBeTruthy();
    comprobar(r.fechas, esperada);
  });

  // De día el día de Nueva York y el de UTC coinciden: para distinguir "día del colegio" de "día de UTC" se pone al colegio, solo durante la prueba,
  // una zona cuyo día difiere del de UTC, y el dispositivo en UTC.
  test('M-02: la fecha sale de la zona del colegio y no del día de UTC ni del dispositivo (colegio en otra zona)', async ({ browser }) => {
    const zonaColegio = ['Pacific/Auckland', 'Pacific/Pago_Pago'].find((z) => fechaEn(z) !== fechaEn('UTC'));
    const esperada = fechaEn(zonaColegio);
    const poner = await colegioPatch({ timezone: zonaColegio });
    expect(poner.status, `poner la zona del colegio: ${poner.text}`).toBeLessThan(300);
    try {
      const r = await registrarDesde(browser, 'UTC');
      informar('ASIS-M-02', `colegio en ${zonaColegio} (${esperada}); dispositivo en UTC (${r.fechaDispositivo}); fechas guardadas: ${JSON.stringify(r.fechas)}`);
      expect(r.fechaDispositivo, 'el dispositivo (UTC) debe estar en otro día que el colegio').not.toBe(esperada);
      comprobar(r.fechas, esperada);
    } finally {
      await colegioPatch({ timezone: zonaOriginal }); // el colegio no debe quedar con otra zona si algo falla
    }
  });

  test('M-03: si el colegio no tiene zona horaria configurada, se usa la fecha del dispositivo', async ({ browser }) => {
    const zona = zonaConOtroDia(zonaOriginal || 'America/New_York');
    test.skip(!zona, 'Ninguna zona de prueba tiene hoy un día distinto al del colegio');
    const quitar = await colegioPatch({ timezone: null });
    expect(quitar.status, `quitar la zona del colegio: ${quitar.text}`).toBeLessThan(300);
    try {
      const r = await registrarDesde(browser, zona);
      informar('ASIS-M-03', `colegio sin zona; dispositivo en ${zona} (${r.fechaDispositivo}); fechas guardadas: ${JSON.stringify(r.fechas)}`);
      comprobar(r.fechas, r.fechaDispositivo);
    } finally {
      await colegioPatch({ timezone: zonaOriginal }); // el colegio no debe quedar sin zona si algo falla
    }
  });
});
