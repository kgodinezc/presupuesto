/**
 * Estado de cuenta de tarjeta de crédito (PDF de BAC Credomatic) y conciliación.
 *
 * 1. agruparFilas(items): convierte los fragmentos de texto de pdf.js
 *    ({str, x, y}) en filas "celda | celda | …", en orden de lectura.
 * 2. parsearEstadoCuenta(filas): extrae por tarjeta el periodo, pagos, compras,
 *    otros cargos (p. ej. IVA de servicios digitales), notas de crédito,
 *    intereses y totales.
 * 3. conciliar(estado, movimientos): compara cada cargo del estado con los
 *    movimientos registrados (monto, moneda, fecha ±3 días y tarjeta).
 */
(function (root) {
  'use strict';

  var enNode = typeof module !== 'undefined' && module.exports;
  var Parser = enNode ? require('./parser.js') : root.Presupuesto;
  var Cat = enNode ? require('./categorias.js') : root.Presupuesto;
  var Res = enNode ? require('./resumen.js') : root.Presupuesto;

  var MESES = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8,
    SET: 9, SEP: 9, OCT: 10, NOV: 11, DIC: 12 };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function redondear(n) { return Math.round(n * 100) / 100; }

  /** "6-SET-26" -> "2026-09-06" */
  function fechaEC(txt) {
    var m = String(txt).match(/(\d{1,2})-([A-Z]{3})-(\d{2,4})/i);
    if (!m || !MESES[m[2].toUpperCase()]) return '';
    var anio = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return anio + '-' + pad(MESES[m[2].toUpperCase()]) + '-' + pad(+m[1]);
  }

  /** "1,125,758.43-" -> -1125758.43 */
  function montoEC(txt) {
    var s = String(txt).trim();
    var neg = /-$/.test(s) || /^\(.*\)$/.test(s);
    var n = Parser.parsearMonto(s.replace(/[()-]/g, ''));
    return neg ? -n : n;
  }

  /** Agrupa fragmentos de pdf.js en filas (misma línea si |Δy| ≤ 2). */
  function agruparFilas(items) {
    var filas = [];
    items.forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var fila = null;
      for (var i = 0; i < filas.length; i++) {
        if (filas[i].pagina === it.pagina && Math.abs(filas[i].y - it.y) <= 2) { fila = filas[i]; break; }
      }
      if (!fila) { fila = { pagina: it.pagina || 1, y: it.y, celdas: [] }; filas.push(fila); }
      fila.celdas.push(it);
    });
    filas.sort(function (a, b) { return a.pagina - b.pagina || b.y - a.y; });
    return filas.map(function (f) {
      return f.celdas.sort(function (a, b) { return a.x - b.x; })
        .map(function (c) { return c.str.trim(); }).join(' | ');
    });
  }

  /**
   * Nombre del comercio a partir de la descripción del estado:
   * "AUTO MERCADO CENTRO_ SAN | JOSE_ CRI" -> "AUTO MERCADO CENTRO"
   * "LA ARTESANIA DEL QUESOSAN | JOSE_ CRI" -> "LA ARTESANIA DEL QUESO" (campo de 22 caracteres)
   */
  function comercioEC(desc) {
    var unido = desc.replace(/\s*\|\s*/g, '');
    var guion = unido.indexOf('_');
    var base = guion >= 0 ? unido.slice(0, guion) : unido;
    if (guion >= 0 && base.length > 22) base = base.slice(0, 22);
    return base.trim();
  }

  // ref | fecha | descripción… | CRC/USD | monto[-]
  var RE_TX = /^(\d{8,})\s*\|\s*(\d{1,2}-[A-Z]{3}-\d{2})\s*\|\s*(.+?)\s*\|\s*(CRC|USD)\s*\|\s*([\d,]*\.\d{2})(-?)\s*$/i;
  // ref | fecha | PAGO … | monto- [| interés-]
  var RE_PAGO = /^(\d{8,})\s*\|\s*(\d{1,2}-[A-Z]{3}-\d{2})\s*\|\s*([^|]*PAGO[^|]*)\|\s*([\d,]*\.\d{2})-/i;
  var RE_CUATRO = /\|\s*([\d,]*\.\d{2}-?)\s*\|\s*([\d,]*\.\d{2}-?)\s*\|\s*([\d,]*\.\d{2}-?)\s*\|\s*([\d,]*\.\d{2}-?)\s*$/;
  var RE_DOS = /\|\s*([\d,]*\.\d{2}-?)\s*\|\s*([\d,]*\.\d{2}-?)\s*$/;

  function nuevaTarjeta(ultimos4) {
    return {
      tarjeta: ultimos4, marca: '', fechaCorte: '', mesEstado: '', periodo: { inicio: '', fin: '' },
      pagoContado: { CRC: 0, USD: 0 }, pagoMinimo: { CRC: 0, USD: 0 }, fechaLimitePago: '',
      saldoAnterior: { CRC: 0, USD: 0 },
      pagos: [], cargos: [],
      totales: { compras: { CRC: 0, USD: 0 }, otrosCargos: { CRC: 0, USD: 0 },
        pagos: { CRC: 0, USD: 0 }, intereses: { CRC: 0, USD: 0 }, interesesPeriodo: { CRC: 0, USD: 0 } }
    };
  }

  /** Asigna moneda a los pagos: el subconjunto que suma el total en USD son dólares. */
  function asignarMonedaPagos(t, montosPagos) {
    var objetivo = t.totales.pagos.USD;
    var n = montosPagos.length;
    var usd = {};
    if (objetivo > 0 && n <= 16) {
      for (var mask = 1; mask < (1 << n); mask++) {
        var suma = 0;
        for (var i = 0; i < n; i++) if (mask & (1 << i)) suma += montosPagos[i].monto;
        if (Math.abs(suma - objetivo) < 0.01) {
          for (var j = 0; j < n; j++) if (mask & (1 << j)) usd[j] = true;
          break;
        }
      }
    }
    t.pagos = montosPagos.map(function (p, i) {
      return { referencia: p.referencia, fecha: p.fecha, descripcion: p.descripcion,
        monto: p.monto, moneda: usd[i] ? 'USD' : 'CRC' };
    });
  }

  /**
   * @param {string[]} filas filas de texto ("celda | celda")
   * @return {{tarjetas: Array, fechaCorte: string, mesEstado: string}}
   */
  function parsearEstadoCuenta(filas) {
    var tarjetas = [];
    var t = null, seccion = null, pagosTmp = [], ocurrencias = {};

    function cerrar() { if (t) { asignarMonedaPagos(t, pagosTmp); tarjetas.push(t); } pagosTmp = []; }

    filas.forEach(function (fila) {
      var l = String(fila).trim();
      var m;

      if ((m = l.match(/^Marca de tarjeta:\s*\|\s*([^|]+)/i))) {
        cerrar();
        t = nuevaTarjeta('');
        t.marca = m[1].trim();
        seccion = null;
        return;
      }
      if (!t) return;

      if ((m = l.match(/^N[uú]mero de cuenta:\s*\|\s*\**(\d{4})/i))) { t.tarjeta = m[1]; return; }
      if ((m = l.match(/^Fecha de corte:\s*\|\s*(\d{1,2}-[A-Z]{3}-\d{2})/i))) { t.fechaCorte = fechaEC(m[1]); return; }
      if ((m = l.match(/^Fecha l[ií]mite pago de contado:\s*\|\s*(\d{1,2}-[A-Z]{3}-\d{2})/i))) { t.fechaLimitePago = fechaEC(m[1]); return; }
      if ((m = l.match(/^Mes y a[nñ]o del estado de cuenta:\s*\|\s*([A-Z]{3}-\d{4})/i))) { t.mesEstado = m[1].toUpperCase(); return; }
      if ((m = l.match(/PAGO DE CONTADO\s*\|\s*En Colones\s*\|\s*([\d,.]+)\s*\|\s*En D[oó]lares\s*\|\s*([\d,.]+)/i))) {
        t.pagoContado = { CRC: montoEC(m[1]), USD: montoEC(m[2]) }; return;
      }
      if ((m = l.match(/^Total pago m[ií]nimo\s*\|\s*([\d,.]+)\s*\|\s*([\d,.]+)/i))) {
        t.pagoMinimo = { CRC: montoEC(m[1]), USD: montoEC(m[2]) }; return;
      }
      if (/^Saldo Anterior \d/i.test(l) && (m = l.match(RE_CUATRO))) {
        t.saldoAnterior = { CRC: montoEC(m[1]), USD: montoEC(m[3]) }; return;
      }

      if (/^A\) Detalle de pago/i.test(l)) { seccion = 'pagos'; return; }
      if (/^B\) Detalle de compras/i.test(l)) { seccion = 'compras'; return; }
      if (/^C\) Detalle de intereses/i.test(l)) { seccion = 'intereses'; return; }
      if (/^D\) Detalle de otros cargos/i.test(l)) { seccion = 'otros'; return; }
      if (/^E\) Detalle de productos/i.test(l)) { seccion = 'otros'; return; }
      if (/^F\) Cargos por gesti/i.test(l)) { seccion = 'otros'; return; }
      if (/^G\) Otras notas de cr/i.test(l)) { seccion = 'creditos'; return; }
      if (/^Saldos al corte/i.test(l)) { seccion = null; return; }

      if (seccion === 'pagos') {
        if ((m = l.match(RE_PAGO))) {
          pagosTmp.push({ referencia: m[1], fecha: fechaEC(m[2]), descripcion: m[3].trim(), monto: montoEC(m[4] + '-') * -1 });
        } else if (/^Total de pagos recibidos/i.test(l) && (m = l.match(RE_CUATRO))) {
          t.totales.pagos = { CRC: -montoEC(m[1]) || 0, USD: -montoEC(m[3]) || 0 };
        }
        return;
      }

      if (seccion === 'compras' || seccion === 'otros' || seccion === 'creditos') {
        if ((m = l.match(RE_TX))) {
          var monto = montoEC(m[5] + m[6]);
          var clave = [t.tarjeta, m[1], m[2], m[5], m[6]].join('|');
          ocurrencias[clave] = (ocurrencias[clave] || 0) + 1;
          t.cargos.push({
            id: 'ec-' + t.tarjeta + '-' + m[1] + '-' + fechaEC(m[2]) + '-' + m[5].replace(/,/g, '') + (m[6] ? 'n' : '') +
              (ocurrencias[clave] > 1 ? '-' + ocurrencias[clave] : ''),
            referencia: m[1],
            fecha: fechaEC(m[2]),
            descripcion: m[3].replace(/\s*\|\s*/g, ' ').replace(/_/g, ' ').replace(/\s+/g, ' ').trim(),
            comercio: comercioEC(m[3]),
            moneda: m[4].toUpperCase(),
            monto: Math.abs(monto),
            esCredito: monto < 0 || seccion === 'creditos',
            seccion: seccion === 'otros' ? 'otros cargos' : (seccion === 'creditos' ? 'notas de crédito' : 'compras'),
            tarjeta: t.tarjeta
          });
        } else if ((m = l.match(/^Total de compras del periodo \(del (\S+) al (\S+)\)/i))) {
          t.periodo = { inicio: fechaEC(m[1]), fin: fechaEC(m[2]) };
          var d = l.match(RE_DOS);
          if (d) t.totales.compras = { CRC: montoEC(d[1]), USD: montoEC(d[2]) };
        } else if (/^Total por concepto otros cargos/i.test(l) && (m = l.match(RE_DOS))) {
          t.totales.otrosCargos = { CRC: montoEC(m[1]), USD: montoEC(m[2]) };
        }
        return;
      }

      if (seccion === 'intereses') {
        if (/^Monto por intereses corrientes del periodo actual/i.test(l) && (m = l.match(RE_DOS))) {
          t.totales.interesesPeriodo = { CRC: montoEC(m[1]), USD: montoEC(m[2]) };
        } else if (/^Total por concepto de intereses/i.test(l) && (m = l.match(RE_DOS))) {
          t.totales.intereses = { CRC: montoEC(m[1]), USD: montoEC(m[2]) };
        }
      }
    });
    cerrar();

    tarjetas = tarjetas.filter(function (x) { return x.tarjeta; });
    var principal = tarjetas[0] || {};
    return {
      clave: String(principal.fechaCorte || '').slice(0, 7),
      fechaCorte: principal.fechaCorte || '',
      mesEstado: principal.mesEstado || '',
      periodo: principal.periodo || { inicio: '', fin: '' },
      tarjetas: tarjetas
    };
  }

  // ------------------------------------------------------------ Estado "a la fecha" (Excel)

  var MESES_EC = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SET', 'OCT', 'NOV', 'DIC'];

  /** Celda de fecha: número de serie de Excel o "dd/mm/aaaa". */
  function fechaCelda(v) {
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000).toISOString().slice(0, 10);
    }
    var m = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    return m ? m[3] + '-' + pad(+m[2]) + '-' + pad(+m[1]) : '';
  }

  /** "18,500.00 CRC", "-1,706.27 USD" o un número -> { monto, moneda } */
  function montoCelda(v, monedaColumna) {
    if (typeof v === 'number') return { monto: v, moneda: monedaColumna };
    var s = String(v || '').trim();
    var m = s.match(/^(-?)\s*([\d,]*\.?\d+)\s*(CRC|USD)?$/i);
    if (!m) return null;
    return { monto: (m[1] ? -1 : 1) * parseFloat(m[2].replace(/,/g, '')), moneda: (m[3] || monedaColumna).toUpperCase() };
  }

  /** "LA ARTESANIA DEL QUESOSAN JOSE\ CRI" -> "LA ARTESANIA DEL QUESO" (campo de 22 caracteres) */
  function comercioXlsx(desc) {
    var s = String(desc || '');
    var barra = s.indexOf('\\');
    if (barra < 0) return s.trim();
    var base = s.slice(0, barra);
    if (base.length > 22) base = base.slice(0, 22);
    return base.trim();
  }

  /**
   * Estado de cuenta "a la fecha" (Excel de BAC, antes del corte): por tarjeta, una fila con el número
   * enmascarado ("4000-00**-****-1111"), otra con el nombre y luego fecha | descripción | colones | dólares.
   * Los montos negativos son pagos ("PAGO RECIBIDO…") o notas de crédito. Es un estado parcial: el periodo
   * sale del día de corte y de la última fecha; el estado de cuenta del cierre lo reemplaza al cargarlo.
   * @param {Array<Array>} filas filas de la hoja (ver leerXlsx)
   * @param {{diaCorte?:number}} opciones
   */
  function parsearEstadoCuentaXlsx(filas, opciones) {
    var diaCorte = (opciones && opciones.diaCorte) || 0;
    var tarjetas = [], t = null, ocurrencias = {}, hasta = '';
    filas.forEach(function (fila) {
      var celdas = fila.map(function (c) { return c == null ? '' : c; });
      var textos = celdas.map(function (c) { return String(c).trim(); });
      var tarjeta = null;
      textos.forEach(function (s) {
        var m = s.match(/^(\d)\d{3}[-\s]?[\d*]{2}\*{2}[-\s]?\*{4}[-\s]?(\d{4})$/);
        if (m) tarjeta = { ultimos4: m[2], marca: m[1] === '4' ? 'VISA' : (m[1] === '5' ? 'MASTERCARD' : '') };
      });
      if (tarjeta) {
        t = nuevaTarjeta(tarjeta.ultimos4);
        t.marca = tarjeta.marca;
        tarjetas.push(t);
        return;
      }
      if (!t) return;
      var fecha = fechaCelda(celdas[0]);
      var desc = textos[1] || '';
      if (!fecha || !desc) return;
      var importe = null;
      for (var i = 2; i < celdas.length && !importe; i++) {
        if (textos[i] !== '') importe = montoCelda(celdas[i], i === 3 ? 'USD' : 'CRC');
      }
      if (!importe || !importe.monto) return;
      if (fecha > hasta) hasta = fecha;
      var monto = Math.abs(importe.monto);
      if (importe.monto < 0 && /^PAGO\b/i.test(desc)) {
        t.pagos.push({ referencia: '', fecha: fecha, descripcion: desc, monto: monto, moneda: importe.moneda });
        t.totales.pagos[importe.moneda] = redondear(t.totales.pagos[importe.moneda] + monto);
        return;
      }
      var esCredito = importe.monto < 0;
      var seccion = /^IVA\b/i.test(desc) ? 'otros cargos' : (esCredito ? 'notas de crédito' : 'compras');
      var base = 'ecx-' + t.tarjeta + '-' + fecha + '-' + monto.toFixed(2) + (esCredito ? 'n' : '');
      ocurrencias[base] = (ocurrencias[base] || 0) + 1;
      t.cargos.push({
        id: base + (ocurrencias[base] > 1 ? '-' + ocurrencias[base] : ''),
        referencia: '',
        fecha: fecha,
        descripcion: desc.replace(/\\/g, ' ').replace(/\s+/g, ' ').trim(),
        comercio: comercioXlsx(desc),
        moneda: importe.moneda,
        monto: monto,
        esCredito: esCredito,
        seccion: seccion,
        tarjeta: t.tarjeta
      });
      var tot = seccion === 'otros cargos' ? t.totales.otrosCargos : t.totales.compras;
      tot[importe.moneda] = redondear(tot[importe.moneda] + (esCredito ? -monto : monto));
    });

    var clave = hasta ? Res.periodoDe(hasta, diaCorte) : '';
    var periodo = clave ? Res.rangoPeriodo(clave, diaCorte) : { inicio: '', fin: '' };
    var mesEstado = clave ? MESES_EC[+clave.slice(5, 7) - 1] + '-' + clave.slice(0, 4) : '';
    tarjetas.forEach(function (x) { x.fechaCorte = periodo.fin; x.mesEstado = mesEstado; x.periodo = periodo; });
    return {
      parcial: true,
      hasta: hasta,
      clave: clave,
      fechaCorte: periodo.fin,
      mesEstado: mesEstado,
      periodo: periodo,
      tarjetas: tarjetas.filter(function (x) { return x.cargos.length || x.pagos.length; })
    };
  }

  // ------------------------------------------------------------ "Banca en Línea" (PDF impreso, antes del corte)

  var MESES_LARGOS = { ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6, JULIO: 7, AGOSTO: 8,
    SETIEMBRE: 9, SEPTIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12 };

  /**
   * Página "Tarjeta de crédito" de Banca en Línea impresa en PDF: número de tarjeta, saldo en colones y en
   * dólares a la fecha de la consulta, fecha de pago de contado y los movimientos procesados después del
   * último corte (fecha | concepto | monto CRC o USD). Se interpreta como el Excel "a la fecha" y además
   * guarda el saldo de la tarjeta, que sirve de base para el saldo actual.
   * @param {string[]} filas filas de texto ("celda | celda"), ver agruparFilas
   * @param {{diaCorte?:number}} opciones
   */
  function parsearEstadoCuentaLinea(filas, opciones) {
    if (!filas.some(function (f) { return /movimientos recientes/i.test(f); }) ||
        !filas.some(function (f) { return /^Fecha\s*\|\s*Concepto\s*\|\s*Monto colones/i.test(f); })) {
      return { parcial: true, tarjetas: [], clave: '' };
    }
    var pseudo = [], vistas = {}, saldo = { CRC: 0, USD: 0 }, consulta = '', hora = '', limite = '', ultimos = '';
    filas.forEach(function (f) {
      var celdas = String(f).split(/\s*\|\s*/), m;
      if ((m = f.match(/N[uú]mero de tarjeta:\s*\|\s*([\d*-]+)/i))) {
        ultimos = m[1].slice(-4);
        if (!vistas[ultimos]) { vistas[ultimos] = true; pseudo.push(['', m[1]]); }
        return;
      }
      if ((m = f.match(/Saldo en colones:\s*\|\s*(-?[\d,.]+)/i))) { saldo.CRC = parseFloat(m[1].replace(/,/g, '')); return; }
      if ((m = f.match(/Saldo en d\S*lares:\s*\|\s*(-?[\d,.]+)/i))) { saldo.USD = parseFloat(m[1].replace(/,/g, '')); return; }
      if ((m = f.match(/^Fecha\s*:\s*\|\s*(\d{1,2}\/\d{1,2}\/\d{4})/i))) { consulta = fechaCelda(m[1]); return; }
      if (!hora && (m = f.match(/^\d{1,2}\/\d{1,2}\/\d{2},\s*(\d{1,2}):(\d{2})\s*([AP])M/i))) {
        var h = +m[1] % 12 + (m[3].toUpperCase() === 'P' ? 12 : 0);
        hora = pad(h) + ':' + m[2];
        return;
      }
      if ((m = f.match(/Fecha de pago de contado.*?(\d{1,2})\s+([a-záéíóú]+)\s*$/i))) { limite = m[1] + ' ' + m[2]; return; }
      // Movimiento: fecha | concepto… | monto CRC/USD
      var ultima = celdas[celdas.length - 1] || '';
      var mm = ultima.match(/^(-?[\d,]*\.?\d+)\s*(CRC|USD)$/i);
      if (celdas.length >= 3 && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(celdas[0]) && mm) {
        var usd = mm[2].toUpperCase() === 'USD';
        pseudo.push([celdas[0], celdas.slice(1, -1).join(' '), usd ? '' : ultima, usd ? ultima : '']);
      }
    });
    var ec = parsearEstadoCuentaXlsx(pseudo, opciones);
    ec.formato = 'banca';
    ec.consulta = consulta;
    var fechaLimite = '';
    if (limite && consulta) {
      var p = limite.split(' '), mes = MESES_LARGOS[Cat.normalizarTexto(p[1])];
      if (mes) {
        var anio = +consulta.slice(0, 4) + (mes < +consulta.slice(5, 7) ? 1 : 0);
        fechaLimite = anio + '-' + pad(mes) + '-' + pad(+p[0]);
      }
    }
    ec.tarjetas.forEach(function (t) {
      if (t.tarjeta !== ultimos) return;
      t.saldoActual = { CRC: saldo.CRC, USD: saldo.USD, fecha: consulta ? consulta + 'T' + (hora || '23:59') : '' };
      t.fechaLimitePago = fechaLimite;
    });
    return ec;
  }

  // ------------------------------------------------------------ Saldo actual de las tarjetas

  /** ¿La descripción del pago ("Pago tarjeta ****9037" o recortada "****903") es de esta tarjeta? */
  function pagoDeTarjeta(descripcion, ultimos4Tarjeta) {
    var m = String(descripcion || '').match(/(\d{3,4})\D*$/);
    if (!m) return false;
    return m[1].length === 4 ? m[1] === ultimos4Tarjeta : ultimos4Tarjeta.indexOf(m[1]) === 0;
  }

  /**
   * Saldo de cada tarjeta para cancelarla hoy, en colones y en dólares:
   *   saldo base (el de Banca en Línea a la fecha de la consulta, o el pago de contado del último estado del cierre)
   *   + compras registradas en la app (correos) que el banco no había incluido en ese saldo
   *   − pagos a la tarjeta registrados después (estado bancario o estado "a la fecha").
   * @param {Array} estados estados de cuenta de tarjeta cargados
   * @param {Array} movimientos
   * @param {{diaCorte?:number}} opciones
   */
  function saldosTarjetas(estados, movimientos, opciones) {
    var diaCorte = (opciones && opciones.diaCorte) || 0;
    var bases = {};
    estados.forEach(function (ec) {
      ec.tarjetas.forEach(function (t) {
        var b = null;
        if (t.saldoActual && t.saldoActual.fecha) {
          b = { tipo: 'banca', fecha: t.saldoActual.fecha, CRC: t.saldoActual.CRC, USD: t.saldoActual.USD };
        } else if (!ec.parcial && ec.fechaCorte) {
          b = { tipo: 'cierre', fecha: ec.fechaCorte + 'T23:59', CRC: t.pagoContado.CRC, USD: t.pagoContado.USD };
        }
        if (!b) return;
        b.ec = ec; b.t = t;
        if (!bases[t.tarjeta] || b.fecha > bases[t.tarjeta].fecha) bases[t.tarjeta] = b;
      });
    });

    return Object.keys(bases).sort().map(function (k) {
      var b = bases[k];
      // Compras de la app que el saldo base todavía no incluye
      var pendientes;
      if (b.tipo === 'banca') {
        pendientes = conciliar(b.ec, movimientos).soloApp.map(function (x) { return x.movimiento; })
          .filter(function (m) { return ultimos4(m.tarjeta) === k; });
      } else {
        pendientes = movimientos.filter(function (m) {
          return ultimos4(m.tarjeta) === k && (m.tipo === 'gasto' || m.tipo === 'reembolso') &&
            Res.periodoMovimiento(m, diaCorte) > b.ec.clave;
        });
      }
      pendientes = pendientes.filter(function (m) { return !m.excluir; });
      var compras = { CRC: 0, USD: 0, cantidad: pendientes.length };
      pendientes.forEach(function (m) {
        var mon = m.moneda === 'USD' ? 'USD' : 'CRC';
        compras[mon] += (m.tipo === 'reembolso' ? -1 : 1) * m.monto;
      });

      // Pagos después del saldo base: del estado bancario y, con base en el cierre, de los estados "a la fecha"
      var lista = movimientos.filter(function (m) {
        return m.tipo === 'transferencia' && m.categoria === 'Pago de tarjeta' && !m.excluir &&
          pagoDeTarjeta(m.descripcion, k) && String(m.fecha) > b.fecha;
      }).map(function (m) { return { fecha: String(m.fecha).slice(0, 10), monto: m.monto, moneda: m.moneda === 'USD' ? 'USD' : 'CRC' }; });
      if (b.tipo === 'cierre') {
        estados.forEach(function (ec) {
          if (!ec.parcial) return;
          ec.tarjetas.forEach(function (t) {
            if (t.tarjeta !== k) return;
            t.pagos.forEach(function (p) {
              if (p.fecha + 'T23:59' <= b.fecha) return;
              var repetido = lista.some(function (q) {
                return q.moneda === p.moneda && Math.abs(q.monto - p.monto) < 0.01 && diasEntre(q.fecha, p.fecha) <= 3;
              });
              if (!repetido) lista.push({ fecha: p.fecha, monto: p.monto, moneda: p.moneda });
            });
          });
        });
      }
      var pagos = { CRC: 0, USD: 0, cantidad: lista.length };
      lista.forEach(function (p) { pagos[p.moneda] += p.monto; });

      return {
        tarjeta: k,
        marca: b.t.marca || '',
        base: { tipo: b.tipo, fecha: b.fecha, CRC: b.CRC, USD: b.USD },
        compras: { CRC: redondear(compras.CRC), USD: redondear(compras.USD), cantidad: compras.cantidad },
        pagos: { CRC: redondear(pagos.CRC), USD: redondear(pagos.USD), cantidad: pagos.cantidad },
        saldo: { CRC: redondear(b.CRC + compras.CRC - pagos.CRC), USD: redondear(b.USD + compras.USD - pagos.USD) },
        fechaLimitePago: b.t.fechaLimitePago || ''
      };
    });
  }

  // ------------------------------------------------------------ Conciliación

  function diasEntre(a, b) {
    return Math.abs(Date.parse(String(a).slice(0, 10)) - Date.parse(String(b).slice(0, 10))) / 86400000;
  }

  function restarDias(fecha, n) {
    return new Date(Date.parse(String(fecha).slice(0, 10) + 'T12:00:00Z') - n * 86400000).toISOString().slice(0, 10);
  }

  function ultimos4(tarjeta) {
    var m = String(tarjeta || '').match(/(\d{4})\s*$/);
    return m ? m[1] : '';
  }

  function parecido(a, b) {
    var x = Cat.claveComercio(a), y = Cat.claveComercio(b);
    if (!x || !y) return 0;
    if (x.indexOf(y) === 0 || y.indexOf(x) === 0) return 1;
    var px = x.split(' '), py = y.split(' ');
    var comunes = px.filter(function (p) { return p.length > 2 && py.indexOf(p) >= 0; }).length;
    return comunes / Math.max(px.length, py.length);
  }

  /**
   * @param {Object} estado resultado de parsearEstadoCuenta
   * @param {Array} movimientos movimientos de la app
   * @param {{toleranciaDias?:number}} opciones
   * @return {{coinciden:Array, soloEstado:Array, soloApp:Array, pagos:Array, resumen:Object}}
   */
  function conciliar(estado, movimientos, opciones) {
    var tol = (opciones && opciones.toleranciaDias) || 3;
    var tarjetas = estado.tarjetas.map(function (t) { return t.tarjeta; });
    var periodo = estado.periodo;
    var usados = {};

    // Compras con las tarjetas de este estado en el periodo (con holgura para la fecha de registro).
    // SINPE, transferencias y gastos en efectivo no pasan por la tarjeta: se concilian con el estado bancario.
    var candidatos = movimientos.filter(function (m) {
      if (m.tipo !== 'gasto' && m.tipo !== 'reembolso') return false;
      if (m.fuente === 'Estado de cuenta') return false;
      if (tarjetas.indexOf(ultimos4(m.tarjeta)) < 0) return false;
      // Ya asignado a otro estado de cuenta (p. ej. pasó al periodo siguiente)
      if (m.periodo && m.periodo !== estado.clave) return false;
      var f = String(m.fecha).slice(0, 10);
      return f >= periodo.inicio && f <= periodo.fin || (diasEntre(f, periodo.inicio) <= tol && f < periodo.inicio);
    });

    var coinciden = [], soloEstado = [];
    estado.tarjetas.forEach(function (t) {
      t.cargos.forEach(function (c) {
        // Ya se agregó desde este estado de cuenta en una conciliación anterior
        var previo = movimientos.filter(function (m) { return m.id === c.id; })[0];
        if (previo) { coinciden.push({ cargo: c, movimiento: previo, agregadoDelEstado: true }); return; }
        var mejor = null, mejorPuntaje = -1;
        candidatos.forEach(function (m) {
          if (usados[m.id]) return;
          if (m.moneda !== c.moneda || Math.abs(m.monto - c.monto) > 0.01) return;
          if ((m.tipo === 'reembolso') !== c.esCredito) return;
          if (ultimos4(m.tarjeta) !== c.tarjeta) return;
          var dd = diasEntre(m.fecha, c.fecha);
          if (dd > tol) return;
          var puntaje = (3 - dd) + parecido(m.comercio || m.descripcion, c.comercio) * 2;
          if (puntaje > mejorPuntaje) { mejor = m; mejorPuntaje = puntaje; }
        });
        if (mejor) {
          usados[mejor.id] = true;
          coinciden.push({ cargo: c, movimiento: mejor });
        } else {
          soloEstado.push({ cargo: c });
        }
      });
    });

    // En la app pero no en el estado. Si la compra fue en los últimos días antes
    // del corte, lo normal es que el banco la registre en el próximo estado.
    var soloApp = candidatos.filter(function (m) {
      if (usados[m.id]) return false;
      var f = String(m.fecha).slice(0, 10);
      return f >= periodo.inicio && f <= periodo.fin;
    }).map(function (m) {
      // En un estado "a la fecha", lo posterior a la última fecha (o casi) aún no lo registra el banco
      if (estado.parcial) {
        return { movimiento: m, proximoEstado: false, pendiente: String(m.fecha).slice(0, 10) >= restarDias(estado.hasta, 2) };
      }
      return { movimiento: m, proximoEstado: diasEntre(m.fecha, periodo.fin) < tol };
    });

    // Pagos a la tarjeta vs. transferencias registradas (p. ej. SINPE enviado)
    var pagos = [];
    estado.tarjetas.forEach(function (t) {
      t.pagos.forEach(function (p) {
        var tr = movimientos.filter(function (m) {
          return m.tipo === 'transferencia' && m.moneda === p.moneda &&
            Math.abs(m.monto - p.monto) < 0.01 && diasEntre(m.fecha, p.fecha) <= tol;
        })[0];
        pagos.push({ pago: p, tarjeta: t.tarjeta, transferencia: tr || null });
      });
    });

    function sumar(lista, fn) {
      var s = { CRC: 0, USD: 0 };
      lista.forEach(function (x) { var c = fn(x); s[c.moneda] += (c.esCredito || c.tipo === 'reembolso' ? -1 : 1) * c.monto; });
      s.CRC = redondear(s.CRC); s.USD = redondear(s.USD);
      return s;
    }

    return {
      coinciden: coinciden,
      soloEstado: soloEstado,
      soloApp: soloApp,
      pagos: pagos,
      resumen: {
        cargosEstado: sumar([].concat.apply([], estado.tarjetas.map(function (t) { return t.cargos; })), function (c) { return c; }),
        coinciden: sumar(coinciden, function (x) { return x.cargo; }),
        soloEstado: sumar(soloEstado, function (x) { return x.cargo; }),
        soloApp: sumar(soloApp, function (x) { return x.movimiento; })
      }
    };
  }

  /** Convierte cargos del estado en movimientos para el presupuesto. */
  function movimientosDesdeCargos(cargos, reglasUsuario, parcial) {
    return cargos.map(function (c) {
      var mov = {
        id: c.id,
        fecha: c.fecha + 'T12:00',
        tipo: c.esCredito ? 'reembolso' : 'gasto',
        descripcion: c.descripcion,
        comercio: c.comercio,
        monto: c.monto,
        moneda: c.moneda,
        tarjeta: 'Tarjeta ' + c.tarjeta,
        referencia: c.referencia,
        // Lo agregado desde un estado "a la fecha" se vuelve a comparar con el estado del cierre
        fuente: parcial ? 'Estado de cuenta (a la fecha)' : 'Estado de cuenta',
        nota: 'Agregado desde el estado de cuenta' + (parcial ? ' a la fecha' : '') + ' (' + c.seccion + ')'
      };
      mov.categoria = Cat.categorizar(mov, reglasUsuario);
      return mov;
    });
  }

  function siguientePeriodo(clave) {
    var anio = +clave.slice(0, 4), mes = +clave.slice(5, 7) + 1;
    if (mes > 12) { mes = 1; anio += 1; }
    return anio + '-' + pad(mes);
  }

  /**
   * Aplica la conciliación sobre una copia de los movimientos:
   *  - los que coinciden quedan asignados al periodo del estado;
   *  - los que el banco registrará en el próximo estado pasan al periodo siguiente;
   *  - se agregan los cargos del estado elegidos (idsAgregar) que faltaban.
   * @return {{movimientos:Array, agregados:number, asignados:number, movidos:number}}
   */
  function aplicarConciliacion(estado, conciliacion, movimientos, idsAgregar, reglasUsuario) {
    var clave = estado.clave;
    var porId = {};
    var copia = movimientos.map(function (m) { var c = {}; for (var k in m) c[k] = m[k]; porId[c.id] = c; return c; });
    var asignados = 0, movidos = 0;
    conciliacion.coinciden.forEach(function (x) {
      var m = porId[x.movimiento.id];
      if (m && m.periodo !== clave) { m.periodo = clave; asignados++; }
    });
    conciliacion.soloApp.forEach(function (x) {
      var m = porId[x.movimiento.id];
      if (m && x.proximoEstado && m.periodo !== siguientePeriodo(clave)) { m.periodo = siguientePeriodo(clave); movidos++; }
    });
    var elegir = {};
    (idsAgregar || []).forEach(function (id) { elegir[id] = true; });
    var nuevos = movimientosDesdeCargos(conciliacion.soloEstado
      .filter(function (x) { return elegir[x.cargo.id] && !porId[x.cargo.id]; })
      .map(function (x) { return x.cargo; }), reglasUsuario, estado.parcial);
    nuevos.forEach(function (m) { m.periodo = clave; copia.push(m); });
    return { movimientos: copia, agregados: nuevos.length, asignados: asignados, movidos: movidos };
  }

  var api = {
    aplicarConciliacion: aplicarConciliacion,
    agruparFilas: agruparFilas,
    parsearEstadoCuenta: parsearEstadoCuenta,
    parsearEstadoCuentaXlsx: parsearEstadoCuentaXlsx,
    parsearEstadoCuentaLinea: parsearEstadoCuentaLinea,
    saldosTarjetas: saldosTarjetas,
    conciliar: conciliar,
    movimientosDesdeCargos: movimientosDesdeCargos,
    fechaEC: fechaEC,
    comercioEC: comercioEC
  };

  if (enNode) {
    module.exports = api;
  } else {
    root.Presupuesto = root.Presupuesto || {};
    for (var k in api) root.Presupuesto[k] = api[k];
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
