const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const X = require('../app/js/core/xlsx.js');
const E = require('../app/js/core/estadoCuenta.js');
const B = require('../app/js/core/estadoBancario.js');

const leer = (nombre) => {
  const b = fs.readFileSync(path.join(__dirname, 'fixtures', nombre));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};

test('leerXlsx lee la primera hoja con textos compartidos y números', async () => {
  const filas = await X.leerXlsx(leer('estado_tarjeta_a_la_fecha.xlsx'));
  assert.equal(filas.length, 12);
  assert.deepEqual([...filas[0]], ['', '5400-00**-****-2222', '', '']);
  assert.deepEqual([...filas[2]], [46331, 'SUPER DE PRUEBA\\ SAN JOSE\\ CRI', '10,000.00 CRC', '']);
  assert.equal(filas[11][2], 107904.1);
  assert.equal(X.fechaExcel(46331), '2026-11-05');
  await assert.rejects(X.leerXlsx(new ArrayBuffer(10)), /no es un Excel/);
});

test('estado de la tarjeta "a la fecha" (Excel)', async () => {
  const ec = E.parsearEstadoCuentaXlsx(await X.leerXlsx(leer('estado_tarjeta_a_la_fecha.xlsx')), { diaCorte: 6 });
  assert.equal(ec.parcial, true);
  assert.equal(ec.hasta, '2026-11-27');
  assert.equal(ec.clave, '2026-12');
  assert.equal(ec.mesEstado, 'DIC-2026');
  assert.deepEqual({ ...ec.periodo }, { inicio: '2026-11-07', fin: '2026-12-06' });
  const [t] = ec.tarjetas;
  assert.deepEqual([t.tarjeta, t.marca, t.cargos.length, t.pagos.length], ['2222', 'MASTERCARD', 8, 2]);
  assert.deepEqual(t.pagos.map((p) => [p.monto, p.moneda]), [[200, 'USD'], [500000, 'CRC']]);
  const por = (txt) => t.cargos.find((c) => c.descripcion.includes(txt));
  assert.equal(por('QUESO').comercio, 'LA ARTESANIA DEL QUESO');
  assert.equal(por('QUESO').descripcion, 'LA ARTESANIA DEL QUESOSAN JOSE CRI');
  assert.deepEqual([por('AMAZON').monto, por('AMAZON').moneda], [139, 'USD']);
  assert.equal(por('IVA').seccion, 'otros cargos');
  assert.deepEqual([por('DEVOLUCION').esCredito, por('DEVOLUCION').seccion], [true, 'notas de crédito']);
  assert.deepEqual([por('SAMSUNG').monto, por('SAMSUNG').moneda, por('SAMSUNG').comercio], [107904.1, 'CRC', 'SLC SAMSUNG CUOTA:01/24']);
  assert.deepEqual({ ...t.totales.compras }, { CRC: 10000 + 5300 + 1500 + 10000 - 2500 + 107904.1, USD: 139 });
  assert.deepEqual({ ...t.totales.otrosCargos }, { CRC: 195, USD: 0 });
  assert.equal(new Set(t.cargos.map((c) => c.id)).size, 8, 'ids únicos');
});

test('conciliar el estado "a la fecha" y luego el del cierre no duplica lo agregado', async () => {
  const ec = E.parsearEstadoCuentaXlsx(await X.leerXlsx(leer('estado_tarjeta_a_la_fecha.xlsx')), { diaCorte: 6 });
  const movs = [
    { id: 'q', fecha: '2026-11-07T10:00', tipo: 'gasto', comercio: 'LA ARTESANIA DEL QUESO', monto: 5300, moneda: 'CRC', tarjeta: 'MASTER 2222' },
    { id: 'nueva', fecha: '2026-11-28T10:00', tipo: 'gasto', comercio: 'COMPRA RECIENTE', monto: 999, moneda: 'CRC', tarjeta: 'MASTER 2222' },
    { id: 'vieja', fecha: '2026-11-12T10:00', tipo: 'gasto', comercio: 'NO ESTA', monto: 1234, moneda: 'CRC', tarjeta: 'MASTER 2222' }
  ];
  const c = E.conciliar(ec, movs);
  assert.deepEqual(c.coinciden.map((x) => x.movimiento.id), ['q']);
  assert.deepEqual(c.soloApp.map((x) => [x.movimiento.id, x.pendiente, x.proximoEstado]), [['nueva', true, false], ['vieja', false, false]]);
  const samsung = c.soloEstado.find((x) => /SAMSUNG/.test(x.cargo.descripcion)).cargo.id;
  const ap = E.aplicarConciliacion(ec, c, movs, [samsung], {});
  const agregado = ap.movimientos.find((m) => m.id === samsung);
  assert.equal(agregado.fuente, 'Estado de cuenta (a la fecha)');
  assert.equal(agregado.periodo, '2026-12');

  // El estado del cierre (otros ids, con referencia) reconoce lo que se agregó desde el Excel
  const cierre = JSON.parse(JSON.stringify(ec));
  delete cierre.parcial;
  cierre.tarjetas[0].cargos.forEach((x, i) => { x.id = 'ec-2222-' + i; x.referencia = '00000' + i; });
  const c2 = E.conciliar(cierre, ap.movimientos);
  assert.ok(c2.coinciden.some((x) => x.movimiento.id === samsung));
  assert.ok(!c2.soloEstado.some((x) => /SAMSUNG/.test(x.cargo.descripcion)));
});

test('"Transacciones del mes" de la cuenta (PDF a la fecha)', () => {
  const eb = B.parsearEstadoBancario(require('./fixtures/transacciones_del_mes.js'));
  assert.deepEqual(
    [eb.parcial, eb.clave, eb.fechaCorte, eb.cuenta, eb.moneda, eb.nombre],
    [true, '2026-10', '2026-10-20', '1234', 'CRC', 'Cuenta en colones ···1234 · Octubre 2026 (al 20/10)']);
  assert.equal(eb.lineas.length, 8, 'las páginas repiten el encabezado, no las líneas');
  assert.deepEqual([eb.saldoAnterior, eb.saldoFinal], [1000000, 635550]);
  assert.deepEqual([eb.cantidadDebitos, eb.totalDebitos, eb.cantidadCreditos, eb.totalCreditos], [6, 1471850, 3, 1107400]);
  const c = B.conciliarBanco(eb, []);
  assert.equal(c.resumen.cuadra, true);

  const l = (ref) => eb.lineas.find((x) => x.referencia === ref);
  assert.deepEqual([l('966000004').esCredito, l('966000004').monto, l('966000004').fecha], [true, 7400, '2026-10-08']);
  const k = (ref) => { const s = B.clasificarLinea(l(ref), {}); return [s.tipo, s.categoria, s.descripcion]; };
  assert.deepEqual(k('70099'), ['transferencia', 'Pago de tarjeta', 'Pago tarjeta ****222']);
  assert.deepEqual(k('966000004'), ['ingreso', 'Transferencias recibidas', 'SINPE Móvil recibido: Pizza Prue']);
  assert.deepEqual(k('301000007'), ['ingreso', 'Transferencias recibidas', 'Traslado recibido: SINPE PERSONA DE']);
  assert.deepEqual(k('666000003'), ['gasto', 'SINPE y transferencias', 'Transferencia (débito): ARI-DEBITO EN TI']);
  assert.deepEqual(k('966000002'), ['gasto', 'SINPE y transferencias', 'SINPE Móvil enviado: Huevos A']);

  // Lo agregado desde este reporte se reconoce en el estado oficial, aunque la referencia traiga ceros
  const ap = B.aplicarConciliacionBanco(eb, c, [], c.soloBanco.map((x) => x.linea.id));
  const oficial = JSON.parse(JSON.stringify(eb));
  delete oficial.parcial;
  oficial.lineas.forEach((x) => { x.id = x.id.replace('-70099-', '-000070099-'); });
  const c2 = B.conciliarBanco(oficial, ap.movimientos);
  assert.equal(c2.soloBanco.length, 0);
  assert.equal(c2.coinciden.length, 8);
});
