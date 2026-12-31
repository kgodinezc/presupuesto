const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const E = require('../app/js/core/estadoCuenta.js');

const filas = fs.readFileSync(path.join(__dirname, 'fixtures/banca_en_linea_filas.txt'), 'utf8').split('\n');
const banca = () => E.parsearEstadoCuentaLinea(filas, { diaCorte: 6 });

test('página de la tarjeta en Banca en Línea (PDF)', () => {
  const ec = banca();
  assert.deepEqual([ec.parcial, ec.formato, ec.consulta, ec.clave, ec.hasta], [true, 'banca', '2026-12-31', '2027-01', '2026-12-28']);
  assert.equal(ec.tarjetas.length, 1, 'el número que se repite sobre los movimientos no crea otra tarjeta');
  const [t] = ec.tarjetas;
  assert.deepEqual([t.tarjeta, t.marca, t.cargos.length], ['2222', 'MASTERCARD', 4]);
  assert.deepEqual({ ...t.saldoActual }, { CRC: 150000, USD: 20, fecha: '2026-12-31T17:25' });
  assert.equal(t.fechaLimitePago, '2027-01-21');
  assert.deepEqual(t.pagos.map((p) => [p.fecha, p.monto, p.moneda]), [['2026-12-08', 100000, 'CRC']]);
  assert.equal(t.cargos.find((c) => /SUPER/.test(c.descripcion)).comercio, 'SUPER DE PRUEBA');
  assert.equal(t.cargos.find((c) => /^IVA/.test(c.descripcion)).seccion, 'otros cargos');
  // Otro formato no se confunde con este
  assert.equal(E.parsearEstadoCuentaLinea(['Fecha | Referencia | Codigó | Descripción'], {}).tarjetas.length, 0);
});

test('saldo actual con base en Banca en Línea: suma lo que el banco aún no procesa', () => {
  const movs = [
    { id: 'a', fecha: '2026-12-12T09:00', tipo: 'gasto', comercio: 'SUPER DE PRUEBA', monto: 30000, moneda: 'CRC', tarjeta: 'MASTER 2222' },
    { id: 'b', fecha: '2026-12-31T19:40', tipo: 'gasto', comercio: 'RESTAURANTE', monto: 12000, moneda: 'CRC', tarjeta: 'MASTER 2222' },
    { id: 'c', fecha: '2026-12-31T20:00', tipo: 'gasto', comercio: 'AMAZON', monto: 15, moneda: 'USD', tarjeta: 'MASTER 2222' },
    { id: 'x', fecha: '2026-12-31T20:00', tipo: 'gasto', comercio: 'OTRA', monto: 999, moneda: 'CRC', tarjeta: 'VISA 1111' }
  ];
  const [s] = E.saldosTarjetas([banca()], movs, { diaCorte: 6 });
  assert.deepEqual([s.tarjeta, s.base.tipo, s.base.fecha], ['2222', 'banca', '2026-12-31T17:25']);
  assert.deepEqual({ ...s.compras }, { CRC: 12000, USD: 15, cantidad: 2 });
  assert.deepEqual({ ...s.saldo }, { CRC: 162000, USD: 35 });
});

test('saldo actual con base en el estado del cierre: compras y pagos posteriores, sin contar dos veces un pago', () => {
  const cierre = {
    clave: '2026-12', fechaCorte: '2026-12-06', parcial: false,
    tarjetas: [{ tarjeta: '2222', marca: 'MASTERCARD', pagoContado: { CRC: 200000, USD: 50 }, fechaLimitePago: '2026-12-21', cargos: [], pagos: [] }]
  };
  const movs = [
    { id: 'antes', fecha: '2026-12-05T10:00', tipo: 'gasto', monto: 5000, moneda: 'CRC', tarjeta: 'MASTER 2222' },
    { id: 'pasa', fecha: '2026-12-05T18:00', tipo: 'gasto', monto: 7000, moneda: 'CRC', tarjeta: 'MASTER 2222', periodo: '2027-01' },
    { id: 'nueva', fecha: '2026-12-10T10:00', tipo: 'gasto', monto: 40000, moneda: 'CRC', tarjeta: 'MASTER 2222' },
    { id: 'dev', fecha: '2026-12-11T10:00', tipo: 'reembolso', monto: 1000, moneda: 'CRC', tarjeta: 'MASTER 2222' },
    { id: 'usd', fecha: '2026-12-12T10:00', tipo: 'gasto', monto: 10, moneda: 'USD', tarjeta: 'Tarjeta 2222' },
    { id: 'pago', fecha: '2026-12-16T12:00', tipo: 'transferencia', categoria: 'Pago de tarjeta', descripcion: 'Pago tarjeta ****222', monto: 150000, moneda: 'CRC' },
    { id: 'otro', fecha: '2026-12-16T12:00', tipo: 'transferencia', categoria: 'Pago de tarjeta', descripcion: 'Pago tarjeta ****1111', monto: 9999, moneda: 'CRC' }
  ];
  // Un Excel "a la fecha" trae el mismo pago (ya contado) y otro en dólares
  const parcial = { clave: '2027-01', parcial: true, tarjetas: [{ tarjeta: '2222', pagos: [
    { fecha: '2026-12-15', monto: 150000, moneda: 'CRC' }, { fecha: '2026-12-20', monto: 50, moneda: 'USD' }] }] };
  const [s] = E.saldosTarjetas([cierre, parcial], movs, { diaCorte: 6 });
  assert.deepEqual([s.base.tipo, s.base.CRC, s.base.USD, s.fechaLimitePago], ['cierre', 200000, 50, '2026-12-21']);
  assert.deepEqual({ ...s.compras }, { CRC: 7000 + 40000 - 1000, USD: 10, cantidad: 4 });
  assert.deepEqual({ ...s.pagos }, { CRC: 150000, USD: 50, cantidad: 2 });
  assert.deepEqual({ ...s.saldo }, { CRC: 200000 + 46000 - 150000, USD: 10 });

  // Con una consulta de Banca en Línea más reciente, esa pasa a ser la base
  const s2 = E.saldosTarjetas([cierre, banca()], movs, { diaCorte: 6 })[0];
  assert.equal(s2.base.tipo, 'banca');
});
