/* Presupuesto Familiar — interfaz web (sin dependencias). */
(function () {
  'use strict';

  var P = window.Presupuesto;
  var CLAVE = 'presupuesto-familiar:v1';

  // ------------------------------------------------------------ Estado

  var estado = cargar();
  normalizarTipos();
  recalcularReglas();

  /**
   * Las reglas guardadas por versiones anteriores eran la última categoría elegida (y se aplicaban a todos los
   * movimientos del comercio). Ahora son la categoría habitual: se recalculan con los movimientos actuales.
   */
  function recalcularReglas() {
    var porClave = {};
    estado.movimientos.forEach(function (m) { var k = P.claveComercio(m.comercio); if (k && !porClave[k]) porClave[k] = m; });
    Object.keys(estado.reglas).forEach(function (k) { if (porClave[k]) actualizarHabitual(porClave[k]); });
  }

  function estadoInicial() {
    return {
      movimientos: [],
      presupuestos: P.presupuestosPredeterminados(),
      reglas: {},
      ajustes: { tipoCambio: 505, url: '', token: '', diaCorte: 0 },
      estadosCuenta: [],
      estadosBancarios: [],
      mes: ''
    };
  }

  function cargar() {
    try {
      var raw = localStorage.getItem(CLAVE);
      if (raw) {
        var e = JSON.parse(raw);
        var base = estadoInicial();
        return {
          movimientos: e.movimientos || [],
          presupuestos: e.presupuestos || base.presupuestos,
          reglas: e.reglas || {},
          ajustes: Object.assign(base.ajustes, e.ajustes || {}),
          estadosCuenta: e.estadosCuenta || [],
          estadosBancarios: e.estadosBancarios || [],
          mes: e.mes || ''
        };
      }
    } catch (err) { /* almacenamiento no disponible */ }
    return estadoInicial();
  }

  function guardar() {
    try { localStorage.setItem(CLAVE, JSON.stringify(estado)); } catch (err) {
      aviso('No se pudo guardar en este navegador. Exporte un respaldo.');
    }
  }

  // ------------------------------------------------------------ Utilidades

  var $ = function (s) { return document.querySelector(s); };
  var fmtCRC = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'CRC', maximumFractionDigits: 0 });
  var fmtUSD = new Intl.NumberFormat('es-CR', { style: 'currency', currency: 'USD' });
  function crc(n) { return fmtCRC.format(n || 0); }
  function montoOriginal(m) { return m.moneda === 'USD' ? fmtUSD.format(m.monto) : crc(m.monto); }
  function pct(n) { return n == null ? '—' : Math.round(n * 100) + '%'; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function diaCorte() { return +estado.ajustes.diaCorte || 0; }
  /** Mes calendario 'YYYY-MM' de una fecha. El Resumen y la lista de movimientos usan meses calendario. */
  function mesDeFecha(fecha) { return String(fecha || '').slice(0, 7); }
  function nombreMes(clave) { return P.etiquetaPeriodo(clave, 0); }   // "Octubre 2026"
  function hoyISO() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  /** "Oct 2026": mes de corte del movimiento (respeta el periodo asignado por un estado de cuenta). */
  function mesCorteCorto(m) {
    var clave = P.periodoMovimiento(m, diaCorte());
    if (!clave) return '';
    return P.nombreMesCorte(clave, 0).slice(0, 3) + ' ' + clave.slice(0, 4);
  }
  /** "Oct 2026": mes calendario del movimiento. */
  function mesCalendarioCorto(m) {
    var clave = mesDeFecha(m.fecha);
    return clave ? nombreMes(clave).slice(0, 3) + ' ' + clave.slice(0, 4) : '';
  }
  /** Resumen: por mes calendario. */
  function opciones() {
    return { tipoCambio: estado.ajustes.tipoCambio, presupuestos: estado.presupuestos, diaCorte: 0, tarjetasCredito: tarjetasCredito() };
  }
  /** Estado de cuenta: por periodo de corte de la tarjeta. */
  function opcionesCorte() {
    return { tipoCambio: estado.ajustes.tipoCambio, presupuestos: estado.presupuestos, diaCorte: diaCorte() };
  }
  /** Categorías de gasto: las predeterminadas más las propias que tenga el presupuesto (p. ej. de la hoja). */
  function categoriasGasto() {
    var lista = P.CATEGORIAS_GASTO.map(function (c) { return { nombre: c.nombre, icono: c.icono, esAhorro: !!c.esAhorro }; });
    var conocidas = {};
    lista.forEach(function (c) { conocidas[c.nombre] = true; });
    Object.keys(estado.presupuestos).forEach(function (k) {
      if (!conocidas[k] && k.charAt(0) !== '_' && P.CATEGORIAS_INGRESO.indexOf(k) < 0 && P.CATEGORIAS_TRANSFERENCIA.indexOf(k) < 0) {
        lista.splice(lista.length - 1, 0, { nombre: k, icono: P.iconoDe(k), esAhorro: false }); // antes de "Otros"
      }
    });
    return lista;
  }
  function categoriasPara(tipo) {
    if (tipo === 'ingreso') return P.CATEGORIAS_INGRESO;
    if (tipo === 'transferencia') return P.CATEGORIAS_TRANSFERENCIA;
    return categoriasGasto().map(function (c) { return c.nombre; });
  }
  function aviso(txt) {
    var t = $('#toast');
    t.textContent = txt;
    t.classList.add('visible');
    clearTimeout(aviso._t);
    aviso._t = setTimeout(function () { t.classList.remove('visible'); }, 3200);
  }
  function descargar(nombre, contenido, tipo) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([contenido], { type: tipo }));
    a.download = nombre;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  // ------------------------------------------------------------ Datos

  /** Agrega o actualiza movimientos por id. Respeta categorías editadas a mano. */
  function fusionar(entrantes) {
    var porId = {};
    estado.movimientos.forEach(function (m) { porId[m.id] = m; });
    var nuevos = 0;
    entrantes.forEach(function (m) {
      if (!m || !m.id || !m.fecha) return;
      var previo = porId[m.id];
      if (!previo) {
        if (!m.categoria) m.categoria = P.categorizar(m, estado.reglas);
        aplicarHabitual(m);
        porId[m.id] = m;
        nuevos++;
      } else if (!previo.editado) {
        porId[m.id] = Object.assign({}, previo, m, { excluir: previo.excluir || m.excluir });
        aplicarHabitual(porId[m.id]);
      }
    });
    estado.movimientos = Object.keys(porId).map(function (k) { return porId[k]; })
      .sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
    normalizarTipos();
    return nuevos;
  }

  /**
   * Todo SINPE o transferencia enviada es gasto, salvo que tenga una categoría de "no es gasto"
   * (pago de tarjeta, entre cuentas propias…). Pasa a gasto los SINPE que antes eran "Transferencias".
   */
  function normalizarTipos() {
    var n = 0;
    estado.movimientos.forEach(function (m) { if (P.normalizarTipo(m, estado.reglas)) n++; });
    return n;
  }

  /** "SINPE enviado" de los correos, "Sin descripción", "Cuenta 123…": no identifican un destinatario. */
  function esComercioGenerico(clave) {
    return !clave || /^(SINPE ENVIADO|SIN DESCRIPCION|CUENTA)$/.test(clave);
  }

  /** Elegir una categoría de transferencia convierte un gasto en transferencia y viceversa. */
  function tipoParaCategoria(mov, categoria) {
    return P.tipoSegunCategoria(mov.tipo, categoria);
  }

  /**
   * Recalcula la categoría por defecto (regla) del comercio de un movimiento: la que más se usa en sus
   * movimientos. No se aprenden nombres genéricos ("SINPE enviado" de los correos, "Sin descripción",
   * "Cuenta 123…"), que no identifican un destinatario.
   */
  function actualizarHabitual(mov) {
    var clave = P.claveComercio(mov.comercio);
    if (esComercioGenerico(clave)) return;
    var habitual = P.categoriaHabitual(estado.movimientos, mov);
    var auto = P.categorizar({ tipo: mov.tipo === 'ingreso' ? 'ingreso' : 'gasto', comercio: mov.comercio, descripcion: mov.descripcion });
    if (habitual && habitual !== auto) estado.reglas[clave] = habitual;
    else delete estado.reglas[clave];
  }

  /** Un movimiento nuevo (o no editado) toma la categoría habitual de su comercio, si la hay. */
  function aplicarHabitual(m) {
    if (m.editado) return;
    var clave = P.claveComercio(m.comercio);
    var regla = !esComercioGenerico(clave) && estado.reglas[clave];
    if (!regla) return;
    var esIngreso = P.CATEGORIAS_INGRESO.indexOf(regla) >= 0;
    if (esIngreso !== (m.tipo === 'ingreso')) return;
    m.categoria = regla;
    m.tipo = P.tipoSegunCategoria(m.tipo, regla);
  }

  function cambiarCategoria(id, categoria, recordar) {
    var mov = estado.movimientos.find(function (m) { return m.id === id; });
    if (!mov) return;
    // Solo cambia este movimiento. La categoría por defecto del comercio para los movimientos nuevos es la
    // que más se usa (ver actualizarHabitual), así que un cambio puntual no altera a los demás.
    mov.categoria = categoria;
    mov.tipo = tipoParaCategoria(mov, categoria);
    mov.editado = true;
    if (recordar) actualizarHabitual(mov);
    guardar();
    render();
  }

  // ------------------------------------------------------------ Render: Resumen

  function renderMeses() {
    var meses = P.mesesDisponibles(estado.movimientos, 0);
    var actual = mesDeFecha(hoyISO());
    if (meses.indexOf(actual) < 0) { meses.push(actual); meses.sort().reverse(); }
    if (!estado.mes || meses.indexOf(estado.mes) < 0) {
      estado.mes = P.mesesDisponibles(estado.movimientos, 0)[0] || actual;
    }
    $('#mes').innerHTML = meses.map(function (m) {
      return '<option value="' + m + '"' + (m === estado.mes ? ' selected' : '') + '>' + nombreMes(m) + '</option>';
    }).join('');
  }

  function renderResumen() {
    var r = P.resumenMes(estado.movimientos, estado.mes, opciones());
    $('#vacio').hidden = estado.movimientos.length > 0;

    var kpis = [
      { e: 'Ingresos', v: crc(r.ingresos), c: 'pos', s: r.porIngreso.length + ' fuente(s)' },
      { e: 'Gastos del mes', v: crc(r.gastos), c: 'neg', s: r.presupuestoTotal ? pct(r.gastos / r.presupuestoTotal) + ' del presupuesto estimado' : '' },
      { e: 'Balance del mes', v: crc(r.balance), c: r.balance >= 0 ? 'pos' : 'neg', s: 'Ingresos − gastos − ahorro' },
      { e: 'Tasa de ahorro', v: pct(r.tasaAhorro), c: (r.tasaAhorro || 0) >= 0.1 ? 'pos' : 'neg', s: 'Meta sugerida: 10–20%' },
      { e: '1. Gasto con tarjetas', v: crc(r.gastosTarjeta), c: '', s: 'Tarjetas de crédito' },
      { e: '2. Gasto desde cuentas', v: crc(r.gastosDebito), c: '', s: 'SINPE, transferencias, servicios' }
    ];
    if (r.gastosOtros) kpis.push({ e: 'Efectivo y otros', v: crc(r.gastosOtros), c: '', s: 'Movimientos agregados a mano' });
    var saldos = P.saldosTarjetas(estado.estadosCuenta, estado.movimientos, { diaCorte: diaCorte() });
    if (saldos.length) {
      var deuda = saldos.reduce(function (s, x) { return { CRC: s.CRC + x.saldo.CRC, USD: s.USD + x.saldo.USD }; }, { CRC: 0, USD: 0 });
      kpis.push({ e: 'Saldo de tarjetas hoy', v: fmtDoble(deuda), c: '', s: 'Para cancelarlas hoy (ver 1. Tarjetas)' });
    }
    if (r.ahorro) kpis.push({ e: 'Ahorro e inversión', v: crc(r.ahorro), c: '', s: 'Separado del gasto' });
    if (r.transferencias) kpis.push({ e: 'No es gasto', v: crc(r.transferencias), c: '', s: 'Pagos de tarjeta, entre cuentas propias…' });
    $('#kpis').innerHTML = kpis.map(function (k) {
      return '<div class="kpi"><div class="etiqueta">' + k.e + '</div><div class="valor ' + k.c + '">' +
        k.v + '</div><div class="sub">' + esc(k.s) + '</div></div>';
    }).join('');

    $('#alertas').innerHTML = r.alertas.map(function (a) {
      return '<div class="alerta">⚠️ ' + esc(a.mensaje) + '</div>';
    }).join('');

    var cats = r.porCategoria.filter(function (c) { return c.total !== 0 || c.presupuesto > 0; });
    $('#categorias').innerHTML = cats.length ? cats.map(function (c) {
      var ahorro = P.esCategoriaAhorro(c.categoria);
      var ref = c.presupuesto || c.total || 1;
      var ancho = Math.min(100, Math.max(0, c.total / ref * 100));
      var clase = ahorro ? 'ahorro' : (c.presupuesto && c.total > c.presupuesto ? 'exceso' : '');
      var det = c.cantidad + ' mov.' +
        (c.presupuesto ? ' · presupuesto ' + crc(c.presupuesto) + ' · ' + pct(c.usoPresupuesto) + ' usado' : ' · sin presupuesto');
      return '<div class="cat"><span class="nombre">' + c.icono + ' ' + esc(c.categoria) + '</span>' +
        '<span class="monto">' + crc(c.total) + '</span>' +
        '<div class="barra-fondo"><div class="barra-uso ' + clase + '" style="width:' + ancho + '%"></div></div>' +
        '<span class="detalle">' + det + '</span></div>';
    }).join('') : '<p class="ayuda">Sin gastos este mes.</p>';

    $('#ingresos').innerHTML = r.porIngreso.length ? r.porIngreso.map(function (i) {
      return '<div class="cat"><span class="nombre">' + P.iconoDe(i.categoria) + ' ' + esc(i.categoria) +
        '</span><span class="monto pos">' + crc(i.total) + '</span></div>';
    }).join('') : '<p class="ayuda">Sin ingresos registrados este mes.</p>';

    renderCuentas(r);
    renderMesesBalance();
    renderTendencia();
  }

  /** Cifras consolidadas por mes calendario: lo de las tarjetas (sección 1) y de las cuentas (sección 2). */
  function renderMesesBalance() {
    var serie = P.serieMensual(estado.movimientos, opciones()).reverse().slice(0, 12);
    if (!serie.length) { $('#meses').innerHTML = '<p class="ayuda">Sin movimientos todavía.</p>'; return; }
    var hayOtros = serie.some(function (s) { return s.gastosOtros; });
    $('#meses').innerHTML = '<div class="tabla-envoltura"><table class="tabla seleccionable"><thead><tr><th>Mes</th>' +
      '<th class="num">Ingresos</th><th class="num">Gasto tarjetas</th><th class="num">Gasto cuentas</th>' +
      (hayOtros ? '<th class="num">Efectivo/otros</th>' : '') + '<th class="num">Gasto total</th><th class="num">Ahorro</th>' +
      '<th class="num">Balance</th><th class="num">% ahorro</th></tr></thead><tbody>' +
      serie.map(function (s) {
        return '<tr data-mes="' + s.mes + '"' + (s.mes === estado.mes ? ' class="actual"' : '') + '><td>' + esc(nombreMes(s.mes)) +
          '</td><td class="num pos">' + crc(s.ingresos) + '</td><td class="num">' + crc(s.gastosTarjeta) + '</td><td class="num">' +
          crc(s.gastosDebito) + '</td>' + (hayOtros ? '<td class="num">' + crc(s.gastosOtros) + '</td>' : '') +
          '<td class="num neg">' + crc(s.gastos) + '</td><td class="num">' + crc(s.ahorro) + '</td><td class="num ' +
          (s.balance >= 0 ? 'pos' : 'neg') + '">' + crc(s.balance) + '</td><td class="num">' + pct(s.tasaAhorro) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="ayuda">Meses calendario. Toque un mes para ver su detalle. Los pagos de tarjeta y traslados entre cuentas ' +
      'propias no se cuentan como gasto (las compras ya están en "Gasto tarjetas").</p>';
  }

  /** Flujo de dinero del mes: transferencias por tipo y saldos de las cuentas bancarias cargadas. */
  function renderCuentas(r) {
    var html = '';
    var recibidas = r.porIngreso.filter(function (i) { return i.categoria === 'Transferencias recibidas'; })[0];
    if (r.porTransferencia.length || recibidas || r.enviadosGasto) {
      html += '<h2>Transferencias del mes</h2>';
      if (recibidas) {
        html += '<div class="cat"><span class="nombre">📥 Recibidas</span><span class="monto pos">' + crc(recibidas.total) + '</span></div>';
      }
      if (r.enviadosGasto) {
        html += '<div class="cat"><span class="nombre">📲 SINPE y transferencias enviadas</span><span class="monto neg">' +
          crc(r.enviadosGasto) + '</span><span class="detalle">Incluidas en el gasto, en su categoría</span></div>';
      }
      html += r.porTransferencia.map(function (t) {
        return '<div class="cat"><span class="nombre">' + P.iconoDe(t.categoria) + ' ' + esc(t.categoria) +
          '</span><span class="monto">' + crc(t.total) + '</span><span class="detalle">No es gasto</span></div>';
      }).join('');
      html += '<p class="ayuda">Los SINPE y transferencias enviados cuentan como gasto. Para excluir uno (p. ej. un traslado a ' +
        'otra cuenta suya), en <b>Movimientos</b> elija una categoría del grupo "No es gasto".</p>';
    }
    var cuentas = estado.estadosBancarios.filter(function (eb) { return eb.clave === estado.mes; });
    if (cuentas.length) {
      html += '<h2' + (html ? ' class="mt"' : '') + '>Cuentas bancarias</h2><div class="tabla-envoltura"><table class="tabla">' +
        '<thead><tr><th>Cuenta</th><th class="num">Entradas</th><th class="num">Salidas</th><th class="num">Saldo al corte</th></tr></thead><tbody>' +
        cuentas.map(function (eb) {
          var cre = 0, deb = 0;
          eb.lineas.forEach(function (l) { if (l.esCredito) cre += l.monto; else deb += l.monto; });
          return '<tr><td>' + (eb.moneda === 'USD' ? 'Dólares' : 'Colones') + ' ···' + esc(eb.cuenta) + '</td><td class="num pos">' +
            fmtMoneda(cre, eb.moneda) + '</td><td class="num neg">' + fmtMoneda(deb, eb.moneda) + '</td><td class="num">' +
            fmtMoneda(eb.saldoFinal, eb.moneda) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    } else if (estado.estadosBancarios.length || r.porTransferencia.length) {
      html += '<p class="ayuda">Cargue el estado de cuenta bancario de este mes en <b>2. Débitos</b> para ver las entradas y salidas de sus cuentas.</p>';
    }
    $('#cuentas').innerHTML = html;
    $('#cuentas').hidden = !html;
  }

  function renderTendencia() {
    var serie = P.serieMensual(estado.movimientos, opciones()).slice(-6);
    if (!serie.length) { $('#tendencia').innerHTML = ''; return; }
    var max = Math.max.apply(null, serie.map(function (s) { return Math.max(s.ingresos, s.gastos); })) || 1;
    $('#tendencia').innerHTML = '<div class="tendencia">' + serie.map(function (s) {
      return '<div class="mes" title="' + nombreMes(s.mes) + ': ingresos ' + crc(s.ingresos) + ', gastos ' + crc(s.gastos) + '">' +
        '<div class="barras"><div class="b i" style="height:' + (s.ingresos / max * 100) + '%"></div>' +
        '<div class="b g" style="height:' + (s.gastos / max * 100) + '%"></div></div>' +
        '<span class="lbl">' + P.etiquetaPeriodo(s.mes, 0).slice(0, 3) + '</span></div>';
    }).join('') + '</div><div class="leyenda"><span><i style="background:var(--ingreso)"></i>Ingresos</span>' +
      '<span><i style="background:var(--gasto)"></i>Gastos</span></div>';
  }

  // ------------------------------------------------------------ Render: Movimientos

  function renderFiltroCategorias() {
    var todas = categoriasPara('gasto').concat(P.CATEGORIAS_INGRESO, P.CATEGORIAS_TRANSFERENCIA);
    var sel = $('#f-categoria');
    var actual = sel.value;
    sel.innerHTML = '<option value="">Todas las categorías</option>' + todas.map(function (c) {
      return '<option' + (c === actual ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
  }

  function opcionesDe(lista, actual) {
    return lista.map(function (c) {
      return '<option' + (c === actual ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
  }
  /** Transferencias y gastos fuera de tarjeta pueden pasar de un tipo al otro. */
  function opcionesCategoria(m) {
    if (m.tipo === 'transferencia' || (m.tipo === 'gasto' && !m.tarjeta)) {
      var transf = '<optgroup label="No es gasto (excepción)">' + opcionesDe(categoriasPara('transferencia'), m.categoria) + '</optgroup>';
      var gasto = '<optgroup label="' + (m.tipo === 'gasto' ? 'Gasto' : 'Contar como gasto') + '">' +
        opcionesDe(categoriasPara('gasto'), m.categoria) + '</optgroup>';
      return m.tipo === 'gasto' ? gasto + transf : transf + gasto;
    }
    return opcionesDe(categoriasPara(m.tipo === 'reembolso' ? 'gasto' : m.tipo), m.categoria);
  }

  // Filtro de mes de la lista: 'todos', 'cal:YYYY-MM' (mes calendario) o 'corte:YYYY-MM' (mes de corte)
  var filtroMes = '';

  function renderFiltroMes() {
    var cal = P.mesesDisponibles(estado.movimientos, 0);
    var dia = diaCorte();
    var corte = dia ? P.mesesDisponibles(estado.movimientos, dia) : [];
    var valores = ['todos'].concat(cal.map(function (k) { return 'cal:' + k; }), corte.map(function (k) { return 'corte:' + k; }));
    if (!filtroMes) filtroMes = estado.mes ? 'cal:' + estado.mes : '';
    if (valores.indexOf(filtroMes) < 0) filtroMes = cal.length ? 'cal:' + cal[0] : '';
    var opcion = function (v, txt) {
      return '<option value="' + v + '"' + (v === filtroMes ? ' selected' : '') + '>' + esc(txt) + '</option>';
    };
    $('#f-mes').innerHTML = opcion('todos', 'Todos los meses') +
      '<optgroup label="Mes calendario">' + cal.map(function (k) { return opcion('cal:' + k, nombreMes(k)); }).join('') + '</optgroup>' +
      (corte.length ? '<optgroup label="Mes de corte de la tarjeta">' + corte.map(function (k) {
        return opcion('corte:' + k, 'Corte ' + P.nombreMesCorte(k, dia));
      }).join('') + '</optgroup>' : '');
  }

  function cumpleFiltroMes(m) {
    if (filtroMes.indexOf('cal:') === 0) return mesDeFecha(m.fecha) === filtroMes.slice(4);
    if (filtroMes.indexOf('corte:') === 0) return P.periodoMovimiento(m, diaCorte()) === filtroMes.slice(6);
    return true;
  }

  function renderMovimientos() {
    var texto = P.normalizarTexto($('#f-texto').value);
    var tipo = $('#f-tipo').value;
    var cat = $('#f-categoria').value;
    var lista = estado.movimientos.filter(function (m) {
      if (!cumpleFiltroMes(m)) return false;
      if (tipo && m.tipo !== tipo) return false;
      if (cat && m.categoria !== cat) return false;
      if (texto && P.normalizarTexto((m.descripcion || '') + ' ' + (m.comercio || '')).indexOf(texto) < 0) return false;
      return true;
    });

    $('#lista').innerHTML = lista.map(function (m) {
      var signo = m.tipo === 'ingreso' || m.tipo === 'reembolso' ? '+' : '−';
      var clase = m.tipo === 'ingreso' || m.tipo === 'reembolso' ? 'pos' : (m.tipo === 'transferencia' ? '' : 'neg');
      var opts = opcionesCategoria(m);
      var sub = [m.tarjeta, m.ciudad, m.cuenta ? 'Cuenta ···' + m.cuenta : '',
        m.tipo === 'transferencia' ? 'no suma al gasto' : ''].filter(Boolean).join(' · ');
      return '<tr class="' + (m.excluir ? 'excluido' : '') + '">' +
        '<td>' + esc(String(m.fecha).slice(0, 10).split('-').reverse().slice(0, filtroMes.indexOf('cal:') === 0 ? 2 : 3).join('/')) + '</td>' +
        '<td class="mes-corte">' + esc(mesCalendarioCorto(m)) + '</td>' +
        '<td class="mes-corte">' + esc(mesCorteCorto(m)) + '</td>' +
        '<td class="desc">' + esc(m.descripcion) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</td>' +
        '<td><select data-id="' + esc(m.id) + '" class="sel-cat">' + opts + '</select></td>' +
        '<td class="num ' + clase + '">' + signo + ' ' + montoOriginal(m) + '</td>' +
        '<td class="num"><button class="icono-btn" data-excluir="' + esc(m.id) + '" title="' +
        (m.excluir ? 'Incluir en el resumen' : 'Excluir del resumen') + '">' + (m.excluir ? '↩️' : '🚫') + '</button>' +
        (m.manual ? '<button class="icono-btn" data-borrar="' + esc(m.id) + '" title="Eliminar">🗑️</button>' : '') +
        '</td></tr>';
    }).join('') || '<tr><td colspan="7" class="ayuda">No hay movimientos con estos filtros.</td></tr>';

    var tc = estado.ajustes.tipoCambio;
    var total = lista.filter(function (m) { return !m.excluir; }).reduce(function (s, m) {
      var v = P.aColones(m, tc);
      return s + (m.tipo === 'ingreso' || m.tipo === 'reembolso' ? v : -v);
    }, 0);
    $('#total-filtro').textContent = lista.length + ' movimientos · neto ' + crc(total) +
      ' (US$ convertidos a ₡' + tc + ')';
  }

  // ------------------------------------------------------------ Render: Presupuesto y formularios

  function renderPresupuesto() {
    $('#lista-presupuesto').innerHTML = categoriasGasto().map(function (c) {
      return '<label>' + c.icono + ' ' + esc(c.nombre) +
        '<input type="number" min="0" step="1000" name="' + esc(c.nombre) + '" value="' +
        (estado.presupuestos[c.nombre] || 0) + '"></label>';
    }).join('');
    var total = categoriasGasto().reduce(function (s, c) {
      return s + (c.esAhorro ? 0 : (estado.presupuestos[c.nombre] || 0));
    }, 0);
    $('#total-presupuesto').textContent = 'Total de gastos presupuestados: ' + crc(total) + ' por mes.' +
      (estado.ajustes.url && estado.ajustes.token
        ? ' Con la hoja de Google conectada, el presupuesto se toma de su pestaña Presupuesto: edítelo allá.'
        : '');
  }

  function renderFormManual() {
    var f = $('#form-manual');
    f.categoria.innerHTML = categoriasPara(f.tipo.value).map(function (c) {
      return '<option>' + esc(c) + '</option>';
    }).join('');
    if (!f.fecha.value) f.fecha.value = new Date().toISOString().slice(0, 10);
  }

  function renderDatos() {
    var f = $('#form-sync');
    f.url.value = estado.ajustes.url || '';
    f.token.value = estado.ajustes.token || '';
    $('#tipo-cambio').value = estado.ajustes.tipoCambio;
    $('#dia-corte').value = diaCorte();
    renderEstadoSync();
  }

  function render() {
    renderMeses();
    renderResumen();
    renderFiltroCategorias();
    renderFiltroMes();
    renderMovimientos();
    renderEstadoCuenta();
    renderEstadoBancario();
  }

  // ------------------------------------------------------------ Eventos

  var CLAVE_PESTANA = 'presupuesto-familiar:pestana';

  /** Muestra una sección y la recuerda en este navegador para la próxima visita. */
  function activarPestana(nombre) {
    if (!$('#tab-' + nombre)) nombre = 'balance';
    document.querySelectorAll('.pestanas button').forEach(function (x) { x.setAttribute('aria-selected', x.dataset.tab === nombre); });
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('activa', t.id === 'tab-' + nombre); });
    try { localStorage.setItem(CLAVE_PESTANA, nombre); } catch (err) { /* sin almacenamiento */ }
  }

  document.querySelectorAll('.pestanas button').forEach(function (b) {
    b.addEventListener('click', function () { activarPestana(b.dataset.tab); });
  });
  try { activarPestana(localStorage.getItem(CLAVE_PESTANA) || 'balance'); } catch (err) { activarPestana('balance'); }

  $('#meses').addEventListener('click', function (e) {
    var fila = e.target.closest('[data-mes]');
    if (!fila) return;
    estado.mes = fila.dataset.mes;
    filtroMes = 'cal:' + estado.mes;
    guardar(); render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  $('#mes').addEventListener('change', function (e) {
    estado.mes = e.target.value;
    filtroMes = 'cal:' + estado.mes;   // la lista de movimientos sigue al mes del encabezado
    guardar(); render();
  });
  ['#f-texto', '#f-tipo', '#f-categoria'].forEach(function (s) {
    $(s).addEventListener('input', renderMovimientos);
  });
  $('#f-mes').addEventListener('change', function (e) { filtroMes = e.target.value; renderMovimientos(); });

  $('#lista').addEventListener('change', function (e) {
    if (!e.target.classList.contains('sel-cat')) return;
    cambiarCategoria(e.target.dataset.id, e.target.value, true);
  });
  $('#lista').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.excluir) {
      var m = estado.movimientos.find(function (x) { return x.id === b.dataset.excluir; });
      m.excluir = !m.excluir;
      m.editado = true;
    } else if (b.dataset.borrar && confirm('¿Eliminar este movimiento?')) {
      estado.movimientos = estado.movimientos.filter(function (x) { return x.id !== b.dataset.borrar; });
    } else { return; }
    guardar(); render();
  });

  $('#form-manual').tipo.addEventListener('change', renderFormManual);
  $('#form-manual').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = e.target;
    var mov = {
      id: 'manual-' + Date.now(),
      fecha: f.fecha.value + 'T12:00',
      tipo: f.tipo.value,
      descripcion: f.descripcion.value.trim(),
      comercio: f.descripcion.value.trim(),
      monto: parseFloat(f.monto.value),
      moneda: f.moneda.value,
      categoria: f.categoria.value,
      fuente: 'Manual',
      manual: true,
      editado: true
    };
    fusionar([mov]);
    estado.mes = mesDeFecha(f.fecha.value);
    guardar(); render();
    f.descripcion.value = ''; f.monto.value = '';
    aviso('Movimiento agregado.');
  });

  $('#btn-parsear').addEventListener('click', function () {
    var texto = $('#correo-texto').value;
    var mov = P.parsearCorreo({ id: '', cuerpo: texto, asunto: '' });
    if (!mov) {
      $('#correo-resultado').innerHTML = '<p class="alerta">No se reconoció una transacción en ese texto.</p>';
      return;
    }
    // id estable para no duplicar si se pega dos veces
    mov.id = 'pegado-' + [mov.fecha, mov.comercio, mov.monto, mov.autorizacion || mov.referencia].join('|');
    var nuevos = fusionar([mov]);
    estado.mes = mesDeFecha(mov.fecha);
    guardar(); render();
    $('#correo-resultado').innerHTML = '<p class="ayuda">' + (nuevos ? '✅ Agregado: ' : 'Ya existía: ') +
      esc(mov.descripcion) + ' · ' + montoOriginal(mov) + ' · ' + esc(mov.categoria) + '</p>';
    $('#correo-texto').value = '';
  });

  $('#form-presupuesto').addEventListener('submit', function (e) {
    e.preventDefault();
    categoriasGasto().forEach(function (c) {
      estado.presupuestos[c.nombre] = parseFloat(e.target.elements[c.nombre].value) || 0;
    });
    guardar(); renderPresupuesto(); render();
    aviso('Presupuesto guardado.');
  });

  $('#form-sync').addEventListener('submit', function (e) {
    e.preventDefault();
    estado.ajustes.url = e.target.url.value.trim();
    estado.ajustes.token = e.target.token.value.trim();
    guardar();
    if (!estado.ajustes.url || !estado.ajustes.token) { aviso('Ingrese la URL y el token.'); return; }
    sincronizar(false);
  });

  // ------------------------------------------------------------ Sincronización automática
  //
  // La hoja de Google lee los correos cada hora. La app trae esos datos sola:
  // al abrirse, al volver a su pestaña y cada 15 minutos mientras está abierta.

  var CADA_MS = 15 * 60 * 1000;
  var sincronizando = false;

  function sincronizar(silencioso) {
    var url = estado.ajustes.url, token = estado.ajustes.token;
    if (!url || !token || sincronizando) return Promise.resolve();
    sincronizando = true;
    if (!silencioso) $('#sync-estado').textContent = 'Sincronizando…';
    return obtenerDatosGoogle(url, token)
      .then(function (datos) {
        if (datos.error) throw new Error(datos.error);
        var n = fusionar(datos.movimientos || []);
        if (datos.tipoCambio) estado.ajustes.tipoCambio = datos.tipoCambio;
        if (datos.diaCorte > 0) estado.ajustes.diaCorte = datos.diaCorte;
        // La hoja manda en el presupuesto (incluye categorías propias como "Familia …")
        if (datos.presupuestos && Object.keys(datos.presupuestos).length) {
          estado.presupuestos = Object.assign({}, datos.presupuestos);
          renderPresupuesto();
        }
        estado.ajustes.ultimaSync = new Date().toISOString();
        estado.ajustes.errorSync = '';
        guardar(); render(); renderDatos();
        if (n && silencioso) aviso(n === 1 ? '1 movimiento nuevo del banco.' : n + ' movimientos nuevos del banco.');
        if (!silencioso) aviso(n ? n + ' movimientos nuevos.' : 'Todo al día.');
      })
      .catch(function (err) {
        estado.ajustes.errorSync = err.message || String(err);
        guardar(); renderEstadoSync();
        if (!silencioso) aviso('No se pudo sincronizar.');
      })
      .then(function () { sincronizando = false; });
  }

  function haceCuanto(iso) {
    var min = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (min < 1) return 'hace un momento';
    if (min < 60) return 'hace ' + min + ' min';
    var h = Math.round(min / 60);
    return h < 24 ? 'hace ' + h + ' h' : new Date(iso).toLocaleString('es-CR');
  }

  function renderEstadoSync() {
    var a = estado.ajustes;
    var txt = '';
    if (a.errorSync) {
      var url = esc(a.url), tok = encodeURIComponent(a.token || '');
      $('#sync-estado').innerHTML = '❌ No se pudo sincronizar: ' + esc(a.errorSync) +
        '<br>Revise: (1) la URL termina en <b>/exec</b>; (2) la implementación tiene acceso ' +
        '<b>“Cualquier persona”</b>; (3) si cambió el código, cree una <b>versión nueva</b> de la implementación. ' +
        'Prueba rápida: abra <a target="_blank" rel="noopener" href="' + url + '?token=' + tok +
        '">este enlace</a>; debería mostrar texto que empieza con {"generado".';
    } else {
      if (a.ultimaSync) txt = '✅ Sincronizado ' + haceCuanto(a.ultimaSync) + '. Se actualiza sola cada 15 minutos mientras la app está abierta.';
      else if (a.url && a.token) txt = 'Se sincroniza sola al abrir la app y cada 15 minutos.';
      $('#sync-estado').textContent = txt;
    }
    var ind = $('#sync-indicador');
    if (ind) {
      ind.hidden = !(a.url && a.token);
      ind.textContent = a.errorSync ? '⚠️ Sin sincronizar' : (a.ultimaSync ? '🔄 ' + haceCuanto(a.ultimaSync) : '🔄');
      ind.title = a.errorSync ? 'Error al sincronizar: ' + a.errorSync : 'Toque para sincronizar ahora';
    }
  }

  function sincronizarSiHaceFalta() {
    var ultima = Date.parse(estado.ajustes.ultimaSync || 0) || 0;
    if (document.visibilityState === 'visible' && Date.now() - ultima > 5 * 60 * 1000) sincronizar(true);
  }

  document.addEventListener('visibilitychange', sincronizarSiHaceFalta);
  setInterval(function () { if (document.visibilityState === 'visible') sincronizar(true); }, CADA_MS);
  setInterval(renderEstadoSync, 60 * 1000);

  /** Pide los datos a Apps Script: primero con fetch y, si el navegador lo bloquea, con JSONP. */
  function obtenerDatosGoogle(url, token) {
    var base = url + (url.indexOf('?') < 0 ? '?' : '&') + 'token=' + encodeURIComponent(token);
    return fetch(base)
      .then(function (r) { return r.json(); })
      .catch(function () { return jsonp(base); });
  }

  function jsonp(url) {
    return new Promise(function (resolve, reject) {
      var nombre = 'presupuestoCb' + Date.now();
      var s = document.createElement('script');
      var fin = function () { delete window[nombre]; s.remove(); clearTimeout(t); };
      var t = setTimeout(function () { fin(); reject(new Error('Google no respondió')); }, 20000);
      window[nombre] = function (datos) { fin(); resolve(datos); };
      s.onerror = function () {
        fin();
        reject(new Error('Google rechazó la solicitud (acceso de la implementación o código desactualizado)'));
      };
      s.src = url + '&callback=' + nombre;
      document.head.appendChild(s);
    });
  }

  $('#tipo-cambio').addEventListener('change', function (e) {
    var v = parseFloat(e.target.value);
    if (v > 0) { estado.ajustes.tipoCambio = v; guardar(); render(); aviso('Tipo de cambio actualizado.'); }
  });

  $('#dia-corte').addEventListener('change', function (e) {
    var v = parseInt(e.target.value, 10);
    if (v >= 0 && v <= 31) {
      estado.ajustes.diaCorte = v;
      guardar(); render(); aviso(v ? 'Mes de corte: del ' + (v + 1) + ' al ' + v + ' de cada mes.' : 'Sin día de corte: el mes de corte será el mes calendario.');
    }
  });

  $('#archivo').addEventListener('change', function (e) {
    var archivo = e.target.files[0];
    if (!archivo) return;
    archivo.text().then(function (txt) {
      var datos = JSON.parse(txt);
      var movs = Array.isArray(datos) ? datos : (datos.movimientos || []);
      var n = fusionar(movs);
      if (datos.presupuestos) estado.presupuestos = Object.assign(estado.presupuestos, datos.presupuestos);
      if (datos.reglas) estado.reglas = Object.assign(estado.reglas, datos.reglas);
      if (datos.tipoCambio) estado.ajustes.tipoCambio = datos.tipoCambio;
      if (datos.diaCorte != null) estado.ajustes.diaCorte = datos.diaCorte;
      if (Array.isArray(datos.estadosBancarios)) {
        datos.estadosBancarios.forEach(function (eb) { guardarEstadoBancario(eb); });
      }
      if (Array.isArray(datos.estadosCuenta)) {
        datos.estadosCuenta.forEach(function (ec) { guardarEstadoCuenta(ec); });
      }
      estado.mes = '';
      guardar(); render(); renderPresupuesto(); renderDatos();
      aviso('Importados ' + n + ' movimientos nuevos.');
    }).catch(function (err) { aviso('Archivo inválido: ' + err.message); });
    e.target.value = '';
  });

  $('#btn-exportar-json').addEventListener('click', function () {
    var respaldo = {
      exportado: new Date().toISOString(),
      movimientos: estado.movimientos,
      presupuestos: estado.presupuestos,
      reglas: estado.reglas,
      tipoCambio: estado.ajustes.tipoCambio,
      diaCorte: diaCorte(),
      estadosCuenta: estado.estadosCuenta,
      estadosBancarios: estado.estadosBancarios
    };
    descargar('presupuesto-respaldo-' + new Date().toISOString().slice(0, 10) + '.json',
      JSON.stringify(respaldo, null, 2), 'application/json');
  });

  $('#btn-exportar-csv').addEventListener('click', function () {
    var cols = ['fecha', 'mesCalendario', 'mesCorte', 'tipo', 'categoria', 'descripcion', 'monto', 'moneda', 'montoCRC', 'tarjeta', 'fuente'];
    var tc = estado.ajustes.tipoCambio;
    var filas = [cols.join(',')].concat(estado.movimientos.map(function (m) {
      var fila = Object.assign({}, m, {
        montoCRC: Math.round(P.aColones(m, tc) * 100) / 100,
        mesCorte: P.nombreMesCorte(P.periodoMovimiento(m, diaCorte()), diaCorte()),
        mesCalendario: nombreMes(mesDeFecha(m.fecha))
      });
      return cols.map(function (c) { return '"' + String(fila[c] == null ? '' : fila[c]).replace(/"/g, '""') + '"'; }).join(',');
    }));
    descargar('movimientos.csv', '﻿' + filas.join('\n'), 'text/csv');
  });

  $('#btn-borrar').addEventListener('click', function () {
    if (!confirm('Esto borra todos los movimientos, reglas y presupuesto de este navegador. ¿Continuar?')) return;
    estado = estadoInicial();
    guardar(); render(); renderPresupuesto(); renderDatos();
  });

  // ------------------------------------------------------------ Estado de cuenta (PDF)

  var pdfPendiente = null;   // archivo esperando contraseña
  var ecActual = '';         // clave del estado de cuenta mostrado

  function cargarPdfJs() {
    if (!cargarPdfJs.promesa) {
      var base = new URL('vendor/pdfjs/', document.baseURI).href;
      cargarPdfJs.promesa = import(base + 'pdf.min.mjs').then(function (pdfjs) {
        pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
        return pdfjs;
      });
    }
    return cargarPdfJs.promesa;
  }

  /** Lee el PDF y devuelve sus fragmentos de texto con su posición. */
  function leerItemsPdf(archivo, clave) {
    return Promise.all([cargarPdfJs(), archivo.arrayBuffer()]).then(function (r) {
      var pdfjs = r[0];
      return pdfjs.getDocument({ data: new Uint8Array(r[1]), password: clave || '' }).promise;
    }).then(function (doc) {
      var paginas = [];
      for (var n = 1; n <= doc.numPages; n++) paginas.push(n);
      return Promise.all(paginas.map(function (n) {
        return doc.getPage(n).then(function (p) { return p.getTextContent(); }).then(function (tc) {
          return tc.items.map(function (it) {
            return { pagina: n, str: it.str, x: it.transform[4], y: it.transform[5], ancho: it.width };
          });
        });
      }));
    }).then(function (porPagina) {
      return [].concat.apply([], porPagina);
    });
  }

  function guardarEstadoBancario(eb) {
    estado.estadosBancarios = estado.estadosBancarios.filter(function (x) {
      return !(x.clave === eb.clave && x.cuenta === eb.cuenta && x.moneda === eb.moneda);
    });
    estado.estadosBancarios.push(eb);
    estado.estadosBancarios.sort(function (a, b) { return a.clave < b.clave ? 1 : (a.clave > b.clave ? -1 : (a.moneda < b.moneda ? -1 : 1)); });
  }

  function tarjetasDe(ec) { return ec.tarjetas.map(function (t) { return t.tarjeta; }); }
  function ecClave(ec) { return ec.clave + '|' + tarjetasDe(ec).join(','); }

  /**
   * Un estado reemplaza al del mismo periodo y tarjetas. El del cierre reemplaza además a los "a la fecha"
   * de ese periodo de cualquiera de sus tarjetas (el Excel trae una tarjeta; el PDF, todas).
   */
  function guardarEstadoCuenta(ec) {
    var nuevas = tarjetasDe(ec);
    estado.estadosCuenta = estado.estadosCuenta.filter(function (x) {
      if (x.clave !== ec.clave) return true;
      if (tarjetasDe(x).join() === nuevas.join()) return false;
      return !(x.parcial && !ec.parcial && tarjetasDe(x).every(function (t) { return nuevas.indexOf(t) >= 0; }));
    });
    estado.estadosCuenta.push(ec);
    estado.estadosCuenta.sort(function (a, b) { return a.clave < b.clave ? 1 : -1; });
  }

  // Cada sección (tarjetas | debitos) tiene su botón, su mensaje y su campo de contraseña. Si se carga un archivo
  // en la sección equivocada, se guarda donde corresponde y se cambia a esa sección.
  var SECCION = {
    tarjetas: { estado: '#ec-estado', clave: '#ec-clave', envoltura: '#ec-clave-envoltura' },
    debitos: { estado: '#eb-estado', clave: '#eb-clave', envoltura: '#eb-clave-envoltura' }
  };

  function mensaje(seccion, texto) { $(SECCION[seccion].estado).textContent = texto; }

  function cerrarClave(seccion) {
    pdfPendiente = null;
    $(SECCION[seccion].envoltura).hidden = true;
    $(SECCION[seccion].clave).value = '';
  }

  function procesarPdf(archivo, clave, seccion) {
    mensaje(seccion, 'Leyendo el estado de cuenta…');
    leerItemsPdf(archivo, clave).then(function (items) {
      cerrarClave(seccion);
      var filas = P.agruparFilas(items);
      var ec = P.parsearEstadoCuenta(filas);
      if (ec.tarjetas.length && ec.fechaCorte) { registrarEstadoTarjeta(ec, seccion); return; }
      var linea = P.parsearEstadoCuentaLinea(filas, { diaCorte: diaCorte() });
      if (linea.tarjetas.length && linea.clave) { registrarEstadoTarjeta(linea, seccion); return; }
      var eb = P.parsearEstadoBancario(items);
      if (!eb.fechaCorte || !eb.lineas.length) {
        throw new Error('No se reconoció un estado de cuenta de BAC (tarjeta o cuenta bancaria) en este PDF.');
      }
      registrarEstadoBancario(eb, seccion);
    }).catch(function (err) {
      if (err && err.name === 'PasswordException') {
        pdfPendiente = { archivo: archivo, seccion: seccion };
        $(SECCION[seccion].envoltura).hidden = false;
        mensaje(seccion, clave ? '❌ Contraseña incorrecta.' : 'Este PDF tiene contraseña. Escríbala y presione Enter.');
        $(SECCION[seccion].clave).focus();
        return;
      }
      mensaje(seccion, '❌ ' + (err && err.message || err));
    });
  }

  /** Excel "a la fecha" de la tarjeta (movimientos del periodo en curso, antes del corte). */
  function procesarXlsx(archivo, seccion) {
    mensaje(seccion, 'Leyendo el Excel…');
    archivo.arrayBuffer().then(P.leerXlsx).then(function (filas) {
      var ec = P.parsearEstadoCuentaXlsx(filas, { diaCorte: diaCorte() });
      if (!ec.tarjetas.length || !ec.clave) {
        throw new Error('No se reconoció un estado de cuenta de tarjeta de BAC en este Excel.');
      }
      registrarEstadoTarjeta(ec, seccion);
    }).catch(function (err) {
      mensaje(seccion, '❌ ' + (err && err.message || err));
    });
  }

  function registrarEstadoBancario(eb, seccion) {
    eb.importado = new Date().toISOString();
    guardarEstadoBancario(eb);
    ebActual = ebClave(eb);
    guardar(); render();
    var conc = P.conciliarBanco(eb, estado.movimientos, opcionesBanco());
    mensaje('debitos', '✅ ' + eb.nombre + ' leída: ' + eb.lineas.length + ' movimientos' +
      (conc.resumen.cuadra ? ', cuadra con los totales del banco.' : '. ⚠️ No cuadra con los totales del banco: revise.') +
      (eb.parcial ? ' Es un reporte parcial: al cargar el estado de cuenta del cierre del mes, este se reemplaza.' : ''));
    if (seccion !== 'debitos') {
      mensaje(seccion, 'Ese PDF es de una cuenta bancaria: se cargó en la sección 2. Débitos.');
      activarPestana('debitos');
    }
  }

  function registrarEstadoTarjeta(ec, seccion) {
    ec.importado = new Date().toISOString();
    guardarEstadoCuenta(ec);
    ecActual = ecClave(ec);
    var msj;
    if (ec.parcial) {
      msj = '✅ Estado ' + ec.mesEstado + ' a la fecha (movimientos hasta el ' + fechaCorta(ec.hasta) + ') leído: ' +
        ec.tarjetas.map(function (t) {
          return t.cargos.length + ' cargos de la tarjeta ' + t.tarjeta +
            (t.saldoActual ? ' (saldo ' + fmtDoble(t.saldoActual) + ' al ' + fechaCorta(t.saldoActual.fecha) + ')' : '');
        }).join(', ') + '. Al cargar el estado del cierre, este se reemplaza.';
    } else {
      var dia = +ec.fechaCorte.slice(8, 10);
      msj = '✅ Estado ' + ec.mesEstado + ' leído: ' + ec.tarjetas.length + ' tarjeta(s), corte ' +
        ec.fechaCorte.split('-').reverse().join('/') + '.';
      if (diaCorte() !== dia) {
        estado.ajustes.diaCorte = dia;
        msj += ' Día de corte ajustado a ' + dia + ': el mes de corte de cada movimiento va del ' + (dia + 1) + ' al ' + dia + '.';
      }
    }
    guardar(); render(); renderDatos();
    mensaje('tarjetas', msj);
    if (seccion !== 'tarjetas') {
      mensaje(seccion, 'Ese archivo es de una tarjeta de crédito: se cargó en la sección 1. Tarjetas de crédito.');
      activarPestana('tarjetas');
    }
  }

  function fmtMoneda(n, moneda) { return moneda === 'USD' ? fmtUSD.format(n || 0) : crc(n); }
  function fmtDoble(v) {
    return crc(v.CRC) + (v.USD ? ' + ' + fmtUSD.format(v.USD) : '');
  }
  function fechaCorta(f) { return String(f).slice(0, 10).split('-').reverse().slice(0, 2).join('/'); }

  /** Saldo de cada tarjeta para cancelarla hoy (base del banco + compras de los correos − pagos registrados). */
  function renderSaldosTarjetas() {
    var saldos = P.saldosTarjetas(estado.estadosCuenta, estado.movimientos, { diaCorte: diaCorte() });
    if (!saldos.length) { $('#ec-saldos').innerHTML = ''; return; }
    var hoy = hoyISO();
    var fechaHora = function (f) { return fechaCorta(f) + (f.slice(11, 16) && f.slice(11, 16) !== '23:59' ? ' ' + f.slice(11, 16) : ''); };
    $('#ec-saldos').innerHTML = '<div class="tarjeta"><h2>Saldo actual de las tarjetas <small>para cancelarlas hoy</small></h2>' +
      '<div class="tabla-envoltura"><table class="tabla"><thead><tr><th>Tarjeta</th><th>Saldo del banco</th>' +
      '<th class="num">+ Compras después</th><th class="num">− Pagos después</th><th class="num">= Saldo hoy</th>' +
      '<th>Pago de contado</th></tr></thead><tbody>' +
      saldos.map(function (s) {
        var limite = s.fechaLimitePago ? fechaCorta(s.fechaLimitePago) + (s.fechaLimitePago < hoy ? ' <small class="ayuda">(del corte anterior)</small>' : '') : '—';
        return '<tr><td>' + esc((s.marca ? s.marca + ' ' : '') + '···' + s.tarjeta) + '</td><td>' + fmtDoble(s.base) +
          '<small class="ayuda">' + (s.base.tipo === 'banca' ? 'Banca en Línea, ' + fechaHora(s.base.fecha) : 'pago de contado al corte del ' + fechaCorta(s.base.fecha)) +
          '</small></td><td class="num">' + fmtDoble(s.compras) + '<small class="ayuda">' + s.compras.cantidad + ' de los correos</small></td>' +
          '<td class="num pos">' + fmtDoble(s.pagos) + '<small class="ayuda">' + s.pagos.cantidad + ' pago(s)</small></td>' +
          '<td class="num"><b>' + fmtDoble(s.saldo) + '</b></td><td>' + limite + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="ayuda">Para dejar la tarjeta en cero hoy, pague el saldo en colones y el de dólares (o su equivalente). Es un estimado: ' +
      'parte del saldo del banco (el de Banca en Línea o, si no hay, el pago de contado del último estado), suma las compras que ' +
      'llegaron por correo y el banco aún no había incluido, y resta los pagos registrados después (del estado bancario o de un ' +
      'estado "a la fecha"). Los cargos que no llegan por correo (peajes Compass, intereses) y los pagos que no estén registrados ' +
      'en la app pueden hacer variar el monto; para el dato exacto, cargue la página de la tarjeta de Banca en Línea en PDF.</p></div>';
  }

  /** Todos los estados de tarjeta cargados: cuánto de cada uno coincide con los correos. Un clic muestra el detalle. */
  function renderPanoramaTarjetas(lista) {
    $('#ec-panorama').innerHTML = '<div class="tarjeta"><h2>Estados de cuenta cargados <small>toque uno para ver el detalle</small></h2>' +
      '<div class="tabla-envoltura"><table class="tabla seleccionable"><thead><tr><th>Periodo</th><th>Tarjeta(s)</th>' +
      '<th class="num">Cargos</th><th class="num">Coinciden con correos</th><th class="num">Faltan en la app</th>' +
      '<th>Verificación</th></tr></thead><tbody>' +
      lista.map(function (x) {
        var c = P.conciliar(x, estado.movimientos);
        var cargos = c.coinciden.length + c.soloEstado.length;
        var correo = c.coinciden.filter(function (y) { return !/^Estado de cuenta/.test(y.movimiento.fuente || ''); }).length;
        var ok = !c.soloEstado.length;
        return '<tr data-ec="' + esc(ecClave(x)) + '"' + (ecClave(x) === ecActual ? ' class="actual"' : '') + '><td>' +
          esc(x.mesEstado) + (x.formato === 'banca' ? ' <small class="ayuda">Banca en Línea, ' + fechaCorta(x.consulta) + '</small>' : (x.parcial ? ' <small class="ayuda">a la fecha</small>' : '')) + '<small class="ayuda">' +
          esc(P.etiquetaPeriodo(x.clave, +x.fechaCorte.slice(8, 10))) + '</small></td><td>' +
          x.tarjetas.map(function (t) { return esc((t.marca ? t.marca + ' ' : '') + '···' + t.tarjeta); }).join('<br>') +
          '</td><td class="num">' + cargos + '</td><td class="num pos">' + correo + '</td><td class="num ' + (ok ? '' : 'neg') + '">' +
          c.soloEstado.length + '</td><td>' + (ok ? '✅ Todo registrado' : '⚠️ ' + c.soloEstado.length + ' por revisar') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }

  function renderEstadoCuenta() {
    var cont = $('#ec-resultado');
    var lista = estado.estadosCuenta;
    if (!lista.length) { cont.innerHTML = ''; $('#ec-panorama').innerHTML = ''; $('#ec-saldos').innerHTML = ''; return; }
    if (!ecActual || !lista.some(function (x) { return ecClave(x) === ecActual; })) ecActual = ecClave(lista[0]);
    renderPanoramaTarjetas(lista);
    renderSaldosTarjetas();

    var ec = lista.filter(function (x) { return ecClave(x) === ecActual; })[0];
    var c = P.conciliar(ec, estado.movimientos);
    var tc = estado.ajustes.tipoCambio;
    var aCRC = function (monto, moneda) { return moneda === 'USD' ? monto * tc : monto; };

    // Gasto según el estado, por categoría (usa la categoría del movimiento si ya está en la app)
    var porCat = {};
    c.coinciden.forEach(function (x) {
      var cat = x.movimiento.categoria || 'Otros';
      porCat[cat] = (porCat[cat] || 0) + (x.cargo.esCredito ? -1 : 1) * aCRC(x.cargo.monto, x.cargo.moneda);
    });
    c.soloEstado.forEach(function (x) {
      var cat = P.categorizar({ tipo: 'gasto', comercio: x.cargo.comercio, descripcion: x.cargo.descripcion }, estado.reglas);
      x.categoria = cat;
      porCat[cat] = (porCat[cat] || 0) + (x.cargo.esCredito ? -1 : 1) * aCRC(x.cargo.monto, x.cargo.moneda);
    });
    var totalEstado = Object.keys(porCat).reduce(function (s, k) { return s + porCat[k]; }, 0);
    var rApp = P.resumenMes(estado.movimientos, ec.clave, opcionesCorte());

    var html = '';

    // Tarjetas
    html += '<div class="tarjeta"><h2>' + esc(ec.mesEstado) + (ec.parcial ? ' a la fecha' : '') + ' <small>periodo ' +
      esc(P.etiquetaPeriodo(ec.clave, +ec.fechaCorte.slice(8, 10))) + '</small></h2>' +
      (ec.formato === 'banca' ? '<p class="ayuda">🏦 Página de la tarjeta en Banca en Línea, consultada el ' + fechaCorta(ec.consulta) +
        ': movimientos procesados después del último corte. El saldo que trae se usa en "Saldo actual de las tarjetas".</p>' : '') +
      (ec.parcial ? '<p class="ayuda">📅 Estado parcial con los movimientos registrados hasta el ' + fechaCorta(ec.hasta) +
        '. Todavía no hay pago de contado; al cargar el estado del cierre (PDF), este se reemplaza.</p>' : '') +
      '<div class="tabla-envoltura"><table class="tabla"><thead><tr><th>Tarjeta</th><th class="num">Compras</th>' +
      '<th class="num">Otros cargos</th><th class="num">Pago de contado</th><th>Fecha límite</th></tr></thead><tbody>' +
      ec.tarjetas.map(function (t) {
        return '<tr><td>' + esc(t.marca) + ' ' + esc(t.tarjeta) + '</td><td class="num">' + fmtDoble(t.totales.compras) +
          '</td><td class="num">' + fmtDoble(t.totales.otrosCargos) + '</td><td class="num"><b>' + (ec.parcial ? '—' : fmtDoble(t.pagoContado)) +
          '</b></td><td>' + (t.fechaLimitePago ? fechaCorta(t.fechaLimitePago) : '—') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    var intereses = ec.tarjetas.filter(function (t) { return t.totales.interesesPeriodo.CRC || t.totales.interesesPeriodo.USD; });
    if (intereses.length) {
      html += '<p class="ayuda">💡 Intereses del periodo: ' + intereses.map(function (t) {
        return t.tarjeta + ': ' + fmtDoble(t.totales.interesesPeriodo);
      }).join(' · ') + '. BAC los reversa si paga el <b>pago de contado</b> completo antes de la fecha límite.</p>';
    }
    html += '</div>';

    // KPIs de conciliación
    html += '<div class="kpis">' +
      kpi('Cargos en el estado', fmtDoble(c.resumen.cargosEstado), '', (c.coinciden.length + c.soloEstado.length) + ' cargos') +
      kpi('Coinciden con la app', fmtDoble(c.resumen.coinciden), 'pos', c.coinciden.length + ' cargos verificados') +
      kpi('Faltan en su presupuesto', fmtDoble(c.resumen.soloEstado), c.soloEstado.length ? 'neg' : 'pos', c.soloEstado.length + ' cargos sin correo') +
      kpi('Compras para el próximo estado', fmtDoble(c.resumen.soloApp), '', c.soloApp.length + ' compras con tarjeta') +
      '</div>';

    // Comparación con el presupuesto
    var filasCat = Object.keys(porCat).sort(function (a, b) { return porCat[b] - porCat[a]; });
    html += '<div class="tarjeta"><h2>Estado de cuenta vs. presupuesto <small>por categoría, en colones</small></h2>' +
      '<div class="tabla-envoltura"><table class="tabla"><thead><tr><th>Categoría</th><th class="num">Según estado</th>' +
      '<th class="num">Presupuesto</th><th class="num">Diferencia</th></tr></thead><tbody>' +
      filasCat.map(function (k) {
        var pres = estado.presupuestos[k] || 0;
        var dif = pres - porCat[k];
        return '<tr><td>' + P.iconoDe(k) + ' ' + esc(k) + '</td><td class="num">' + crc(porCat[k]) + '</td><td class="num">' +
          (pres ? crc(pres) : '—') + '</td><td class="num ' + (pres ? (dif >= 0 ? 'pos' : 'neg') : '') + '">' +
          (pres ? (dif >= 0 ? '' : '−') + crc(Math.abs(dif)) : '') + '</td></tr>';
      }).join('') +
      '<tr><td><b>Total tarjetas</b></td><td class="num"><b>' + crc(totalEstado) + '</b></td><td class="num"><b>' +
      crc(rApp.presupuestoTotal) + '</b></td><td></td></tr></tbody></table></div>' +
      '<p class="ayuda">Gastos del periodo registrados en la app (todas las fuentes): <b>' + crc(rApp.gastos) +
      '</b>. US$ a ₡' + tc + '.</p></div>';

    // Faltan en la app
    if (c.soloEstado.length) {
      html += '<div class="tarjeta"><h2>Cargos del estado que no están en su presupuesto</h2>' +
        '<p class="ayuda">Son cargos que no llegaron por correo (peajes, servicios domiciliados, IVA de servicios digitales…). ' +
        'Marque los que quiere agregar.</p><div class="tabla-envoltura"><table class="tabla"><thead><tr>' +
        '<th><input type="checkbox" id="ec-todos" checked aria-label="Seleccionar todos"></th><th>Fecha</th><th>Descripción</th>' +
        '<th>Categoría</th><th class="num">Monto</th></tr></thead><tbody>' +
        c.soloEstado.map(function (x) {
          return '<tr><td><input type="checkbox" class="ec-sel" value="' + esc(x.cargo.id) + '" checked></td><td>' +
            fechaCorta(x.cargo.fecha) + '</td><td class="desc">' + esc(x.cargo.comercio) + '<small>' + esc(x.cargo.tarjeta) +
            ' · ' + esc(x.cargo.seccion) + '</small></td><td>' + P.iconoDe(x.categoria) + ' ' + esc(x.categoria) +
            '</td><td class="num ' + (x.cargo.esCredito ? 'pos' : 'neg') + '">' + (x.cargo.esCredito ? '+ ' : '− ') +
            fmtMoneda(x.cargo.monto, x.cargo.moneda) + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';
    }

    // En la app pero no en el estado
    if (c.soloApp.length) {
      html += '<div class="tarjeta"><h2>Compras con tarjeta que no están en este estado</h2><div class="tabla-envoltura"><table class="tabla">' +
        '<thead><tr><th>Fecha</th><th>Descripción</th><th class="num">Monto</th><th>Qué significa</th></tr></thead><tbody>' +
        c.soloApp.map(function (x) {
          var m = x.movimiento;
          return '<tr><td>' + fechaCorta(m.fecha) + '</td><td class="desc">' + esc(m.comercio || m.descripcion) +
            '<small>' + esc(m.tarjeta || '') + '</small></td><td class="num">' + montoOriginal(m) + '</td><td>' +
            (x.pendiente ? '⏳ Reciente: el banco aún no la registra' :
              x.proximoEstado ? '⏭️ Compra cerca del corte: saldrá en el próximo estado' :
              '🔎 Revise: ¿se anuló, fue con otra tarjeta o es un cobro duplicado?') + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';
    }

    // Pagos
    var pagos = c.pagos;
    if (pagos.length) {
      html += '<div class="tarjeta"><h2>Pagos a la tarjeta en el periodo</h2><div class="tabla-envoltura"><table class="tabla">' +
        '<thead><tr><th>Fecha</th><th>Tarjeta</th><th class="num">Monto</th><th>Transferencia en la app</th></tr></thead><tbody>' +
        pagos.map(function (x) {
          return '<tr><td>' + fechaCorta(x.pago.fecha) + '</td><td>' + esc(x.tarjeta) + '</td><td class="num">' +
            fmtMoneda(x.pago.monto, x.pago.moneda) + '</td><td>' +
            (x.transferencia ? '✅ ' + esc(x.transferencia.descripcion) + ' del ' + fechaCorta(x.transferencia.fecha) : '—') +
            '</td></tr>';
        }).join('') + '</tbody></table></div><p class="ayuda">Los pagos a la tarjeta no son gasto: el gasto son las compras.</p></div>';
    }

    html += '<div class="tarjeta"><button id="ec-aplicar" class="primario">Aplicar conciliación</button>' +
      '<p class="ayuda">Agrega los cargos marcados y asigna cada movimiento al periodo del estado de cuenta, ' +
      'para que el resumen de ese periodo cuadre con el banco. Las compras cerca del corte pasan al periodo siguiente.</p>' +
      '<button id="ec-borrar" class="peligro">Quitar este estado de cuenta</button></div>';

    cont.innerHTML = html;
    cont._conciliacion = { ec: ec, c: c };
  }

  function kpi(etiqueta, valor, clase, sub) {
    return '<div class="kpi"><div class="etiqueta">' + etiqueta + '</div><div class="valor ' + clase + '">' + valor +
      '</div><div class="sub">' + esc(sub) + '</div></div>';
  }

  [['#ec-archivo', 'tarjetas'], ['#eb-archivo', 'debitos']].forEach(function (x) {
    $(x[0]).addEventListener('change', function (e) {
      var archivo = e.target.files[0];
      if (archivo && /\.xlsx$/i.test(archivo.name)) procesarXlsx(archivo, x[1]);
      else if (archivo) procesarPdf(archivo, '', x[1]);
      e.target.value = '';
    });
  });
  ['tarjetas', 'debitos'].forEach(function (seccion) {
    $(SECCION[seccion].clave).addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && pdfPendiente && pdfPendiente.seccion === seccion) {
        e.preventDefault();
        procesarPdf(pdfPendiente.archivo, e.target.value, seccion);
      }
    });
  });
  $('#ec-panorama').addEventListener('click', function (e) {
    var fila = e.target.closest('[data-ec]');
    if (fila) { ecActual = fila.dataset.ec; renderEstadoCuenta(); }
  });
  $('#ec-resultado').addEventListener('change', function (e) {
    if (e.target.id === 'ec-todos') {
      document.querySelectorAll('.ec-sel').forEach(function (x) { x.checked = e.target.checked; });
    }
  });
  $('#ec-resultado').addEventListener('click', function (e) {
    var datos = $('#ec-resultado')._conciliacion;
    if (!datos) return;
    if (e.target.id === 'ec-aplicar') {
      var ids = Array.prototype.map.call(document.querySelectorAll('.ec-sel:checked'), function (x) { return x.value; });
      var r = P.aplicarConciliacion(datos.ec, datos.c, estado.movimientos, ids, estado.reglas);
      estado.movimientos = r.movimientos.sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
      guardar(); render();
      aviso('Listo: ' + r.agregados + ' cargos agregados, ' + r.asignados + ' movimientos asignados al periodo' +
        (r.movidos ? ', ' + r.movidos + ' pasan al siguiente' : '') + '.');
    } else if (e.target.id === 'ec-borrar' && confirm('¿Quitar este estado de cuenta? Los movimientos ya agregados se mantienen.')) {
      estado.estadosCuenta = estado.estadosCuenta.filter(function (x) { return x !== datos.ec; });
      ecActual = '';
      guardar(); render();
    }
  });

  // ------------------------------------------------------------ Estado de cuenta bancario (PDF)

  var ebActual = '';         // clave del estado bancario mostrado: 'YYYY-MM|moneda|cuenta'
  // Elecciones antes de aplicar, por línea; sobreviven a los re-render (p. ej. la sincronización automática)
  var ebElecciones = {};     // id de línea -> categoría elegida
  var ebOmitidos = {};       // id de línea -> true si se desmarcó

  function ebClave(eb) { return eb.clave + '|' + eb.moneda + '|' + eb.cuenta; }
  /** Últimos 4 dígitos de las tarjetas de crédito conocidas (sus compras no salen de la cuenta). */
  function tarjetasCredito() {
    var t = {};
    estado.estadosCuenta.forEach(function (ec) { ec.tarjetas.forEach(function (x) { t[x.tarjeta] = true; }); });
    return Object.keys(t);
  }
  function opcionesBanco() { return { reglas: estado.reglas, tarjetasCredito: tarjetasCredito() }; }

  function renderEstadoBancario() {
    var cont = $('#eb-resultado');
    var lista = estado.estadosBancarios;
    if (!lista.length) { cont.innerHTML = ''; cont._conciliacion = null; return; }
    if (!ebActual || !lista.some(function (x) { return ebClave(x) === ebActual; })) ebActual = ebClave(lista[0]);
    var eb = lista.filter(function (x) { return ebClave(x) === ebActual; })[0];
    var c = P.conciliarBanco(eb, estado.movimientos, opcionesBanco());
    var m$ = function (n) { return fmtMoneda(n, eb.moneda); };

    var html = '<div class="tarjeta"><h2>Cuentas bancarias</h2>';
    if (lista.length > 1) {
      html += '<label class="formulario-linea">Estado mostrado <select id="eb-selector">' + lista.map(function (x) {
        return '<option value="' + esc(ebClave(x)) + '"' + (ebClave(x) === ebActual ? ' selected' : '') + '>' + esc(x.nombre) + '</option>';
      }).join('') + '</select></label>';
    }
    html += '<h2 class="mt">' + esc(eb.nombre) + ' <small>' + (eb.parcial ? 'transacciones del mes, a la fecha' :
      'corte ' + fechaCorta(eb.fechaCorte) + '/' + eb.fechaCorte.slice(0, 4)) + '</small></h2>' +
      '<div class="tabla-envoltura"><table class="tabla"><tbody>' +
      '<tr><td>Saldo anterior</td><td class="num">' + m$(eb.saldoAnterior) + '</td></tr>' +
      '<tr><td>+ Entradas (créditos)</td><td class="num pos">' + m$(c.resumen.creditos) + '</td></tr>' +
      '<tr><td>− Salidas (débitos)</td><td class="num neg">' + m$(c.resumen.debitos) + '</td></tr>' +
      '<tr><td><b>Saldo al corte</b></td><td class="num"><b>' + m$(eb.saldoFinal) + '</b></td></tr>' +
      '</tbody></table></div><p class="ayuda">' + (c.resumen.cuadra
        ? '✅ Cuadra con el cuadro resumen del banco (' + eb.lineas.length + ' movimientos).'
        : '⚠️ La suma de los movimientos no cuadra con el cuadro resumen del banco: revise el PDF.') + '</p></div>';

    html += '<div class="kpis">' +
      kpi('Entradas a la cuenta', m$(c.resumen.creditos), 'pos', 'salario, transferencias recibidas…') +
      kpi('Salidas de la cuenta', m$(c.resumen.debitos), 'neg', 'pagos de tarjeta, transferencias, servicios…') +
      kpi('Ya registrados en la app', m$(c.resumen.coincidenCreditos + c.resumen.coincidenDebitos), 'pos', c.coinciden.length + ' coinciden') +
      kpi('Faltan en su presupuesto', m$(c.resumen.soloBancoCreditos + c.resumen.soloBancoDebitos), c.soloBanco.length ? 'neg' : 'pos',
        c.soloBanco.length + ' movimientos sin correo') +
      '</div>';

    // Entradas y salidas por categoría
    var nota = { 'transferencia': 'no suma al gasto', 'gasto': 'gasto', 'ingreso': 'ingreso' };
    html += '<div class="tarjeta"><h2>Entradas y salidas por tipo</h2><div class="tabla-envoltura"><table class="tabla">' +
      '<thead><tr><th>Categoría</th><th>Cómo cuenta</th><th class="num">Mov.</th><th class="num">Entradas</th><th class="num">Salidas</th></tr></thead><tbody>' +
      c.porCategoria.map(function (x) {
        var como = P.esCategoriaAhorro(x.categoria) ? 'ahorro' : nota[x.tipo] || x.tipo;
        return '<tr><td>' + P.iconoDe(x.categoria) + ' ' + esc(x.categoria) + '</td><td class="ayuda">' + esc(como) + '</td><td class="num">' +
          x.cantidad + '</td><td class="num pos">' + (x.entrada ? m$(x.total) : '') + '</td><td class="num neg">' +
          (x.entrada ? '' : m$(x.total)) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<p class="ayuda">Los SINPE y transferencias enviados son gasto (categoría "SINPE y transferencias" si no hay una más ' +
      'precisa). Los pagos de tarjeta no lo son: el gasto son las compras de la tarjeta. En <b>Movimientos</b> puede darle ' +
      'otra categoría a un SINPE o marcarlo como "No es gasto"; los próximos de ese destinatario llegan con la categoría que más usa.</p></div>';

    if (c.duplicados.length) {
      html += c.duplicados.map(function (d) {
        return '<div class="alerta">⚠️ Posible cobro duplicado: ' + esc(d[0].concepto) + ' por ' + m$(d[0].monto) + ' el ' +
          fechaCorta(d[0].fecha) + ' y el ' + fechaCorta(d[1].fecha) + '.</div>';
      }).join('');
    }

    // Movimientos que faltan
    if (c.soloBanco.length) {
      html += '<div class="tarjeta"><h2>Movimientos de la cuenta que no están en su presupuesto</h2>' +
        '<p class="ayuda">No llegaron por correo. Antes de aplicar, elija el rubro del presupuesto de cada uno (p. ej. un SINPE ' +
        'por huevos → Supermercado) o márquelo en "No es gasto" si es a una cuenta suya. Cada elección cambia solo esa línea; ' +
        'en los próximos meses, ese destinatario llega con la categoría que más usa.</p>' +
        '<div class="tabla-envoltura"><table class="tabla"><thead><tr>' +
        '<th><input type="checkbox" id="eb-todos" checked aria-label="Seleccionar todos"></th><th>Fecha</th><th>Descripción</th>' +
        '<th>Categoría</th><th class="num">Monto</th></tr></thead><tbody>' +
        c.soloBanco.map(function (x) {
          var l = x.linea, s = x.sugerencia;
          var cat = ebElecciones[l.id] || s.categoria;
          var opts = opcionesCategoria({ tipo: P.tipoSegunCategoria(s.tipo, cat), categoria: cat });
          return '<tr><td><input type="checkbox" class="eb-sel" value="' + esc(l.id) + '"' + (ebOmitidos[l.id] ? '' : ' checked') +
            '></td><td>' + fechaCorta(l.fecha) +
            '</td><td class="desc">' + esc(s.descripcion) + '<small>' + esc(l.concepto) + ' · ref. ' + esc(l.referencia) + '</small></td><td>' +
            '<select class="eb-cat" data-id="' + esc(l.id) + '" data-clave="' + esc(P.claveComercio(s.comercio)) + '" data-entrada="' +
            (l.esCredito ? '1' : '') + '" aria-label="Categoría">' + opts + '</select>' +
            '</td><td class="num ' + (l.esCredito ? 'pos' : 'neg') + '">' + (l.esCredito ? '+ ' : '− ') + m$(l.monto) + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';
    }

    if (c.coinciden.length) {
      html += '<div class="tarjeta"><h2>Ya registrados en la app</h2>' +
        '<p class="ayuda">Llegaron por correo o se agregaron antes. Puede cambiarles la categoría aquí mismo.</p>' +
        '<div class="tabla-envoltura"><table class="tabla">' +
        '<thead><tr><th>Fecha</th><th>En el estado</th><th>En la app</th><th>Categoría</th><th class="num">Monto</th></tr></thead><tbody>' +
        c.coinciden.map(function (x) {
          var mv = x.movimiento, s = x.sugerencia;
          var cambia = !mv.editado && !mv.tarjeta && (mv.categoria === 'SINPE y transferencias' ||
            mv.categoria === P.CATEGORIA_TRANSFERENCIA_ANTERIOR) && s.categoria !== 'SINPE y transferencias' &&
            (s.tipo !== mv.tipo || s.categoria !== mv.categoria);
          return '<tr><td>' + fechaCorta(x.linea.fecha) + '</td><td class="desc">' + esc(s.descripcion) + '</td><td class="desc">✅ ' +
            esc(mv.descripcion) + (cambia ? '<small>→ ' + esc(s.categoria) + ' al aplicar</small>' : '') + '</td><td>' +
            '<select class="eb-mov-cat" data-id="' + esc(mv.id) + '" aria-label="Categoría">' + opcionesCategoria(mv) + '</select>' +
            '</td><td class="num ' + (x.linea.esCredito ? 'pos' : 'neg') + '">' +
            (x.linea.esCredito ? '+ ' : '− ') + m$(x.linea.monto) + '</td></tr>';
        }).join('') + '</tbody></table></div></div>';
    }

    html += '<div class="tarjeta"><button id="eb-aplicar" class="primario">Aplicar conciliación</button>' +
      '<p class="ayuda">Agrega los movimientos marcados con la categoría elegida y vincula los que ya estaban. Un SINPE de correo que el banco ' +
      'identifica como pago de tarjeta o traslado a ahorros toma esa categoría.</p>' +
      '<button id="eb-borrar" class="peligro">Quitar este estado de cuenta</button></div>';

    cont.innerHTML = html;
    cont._conciliacion = { eb: eb, c: c };
  }

  $('#eb-resultado').addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'eb-todos') {
      document.querySelectorAll('.eb-sel').forEach(function (x) {
        x.checked = t.checked;
        if (t.checked) delete ebOmitidos[x.value]; else ebOmitidos[x.value] = true;
      });
    } else if (t.classList.contains('eb-sel')) {
      if (t.checked) delete ebOmitidos[t.value]; else ebOmitidos[t.value] = true;
    } else if (t.classList.contains('eb-cat')) {
      // Solo esta línea; la categoría habitual del destinatario se recalcula al aplicar
      ebElecciones[t.dataset.id] = t.value;
    } else if (t.classList.contains('eb-mov-cat')) {
      cambiarCategoria(t.dataset.id, t.value, true);
    } else if (t.id === 'eb-selector') {
      ebActual = e.target.value; renderEstadoBancario();
    }
  });
  $('#eb-resultado').addEventListener('click', function (e) {
    var datos = $('#eb-resultado')._conciliacion;
    if (!datos) return;
    if (e.target.id === 'eb-aplicar') {
      var ids = Array.prototype.map.call(document.querySelectorAll('.eb-sel:checked'), function (x) { return x.value; });
      var r = P.aplicarConciliacionBanco(datos.eb, datos.c, estado.movimientos, ids, ebElecciones);
      // La categoría por defecto de cada destinatario pasa a ser la que más se usa (con lo recién agregado)
      var elegidas = r.movimientos.filter(function (m) { return ebElecciones[m.id]; });
      estado.movimientos = r.movimientos;
      elegidas.forEach(function (m) { m.editado = true; actualizarHabitual(m); });
      ebElecciones = {};
      ebOmitidos = {};
      estado.movimientos = r.movimientos.sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
      guardar(); render();
      aviso('Listo: ' + r.agregados + ' movimientos agregados, ' + r.vinculados + ' vinculados' +
        (r.reclasificados ? ', ' + r.reclasificados + ' reclasificados' : '') + '.');
    } else if (e.target.id === 'eb-borrar' && confirm('¿Quitar este estado de cuenta? Los movimientos ya agregados se mantienen.')) {
      estado.estadosBancarios = estado.estadosBancarios.filter(function (x) { return x !== datos.eb; });
      ebActual = '';
      guardar(); render();
    }
  });

  var indicador = $('#sync-indicador');
  if (indicador) indicador.addEventListener('click', function () { sincronizar(false); });

  // ------------------------------------------------------------ Inicio

  render();
  renderPresupuesto();
  renderFormManual();
  renderDatos();
  renderEstadoSync();
  sincronizar(true);
})();
