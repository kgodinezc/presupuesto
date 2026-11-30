/**
 * Lector mínimo de archivos Excel (.xlsx) sin dependencias: lee la primera hoja y devuelve sus filas.
 *
 * Un .xlsx es un ZIP con XML adentro. Se lee el directorio central del ZIP, se descomprime cada parte
 * con DecompressionStream('deflate-raw') (navegadores actuales y Node 18+) y se interpretan
 * xl/sharedStrings.xml y la primera hoja. Basta para los reportes del banco (texto, números y fechas).
 */
(function (root) {
  'use strict';

  function u16(v, o) { return v.getUint16(o, true); }
  function u32(v, o) { return v.getUint32(o, true); }

  /** Entradas del ZIP: { nombre: {metodo, inicio, tamano} } */
  function entradasZip(buf) {
    var v = new DataView(buf);
    var fin = -1;
    for (var i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
      if (u32(v, i) === 0x06054b50) { fin = i; break; }
    }
    if (fin < 0) throw new Error('El archivo no es un Excel (.xlsx) válido.');
    var total = u16(v, fin + 10), p = u32(v, fin + 16);
    var dec = new TextDecoder();
    var entradas = {};
    for (var n = 0; n < total; n++) {
      if (u32(v, p) !== 0x02014b50) break;
      var metodo = u16(v, p + 10), comprimido = u32(v, p + 20);
      var largoNombre = u16(v, p + 28), largoExtra = u16(v, p + 30), largoComentario = u16(v, p + 32);
      var local = u32(v, p + 42);
      var nombre = dec.decode(new Uint8Array(buf, p + 46, largoNombre));
      // Encabezado local: sus largos de nombre y extra pueden diferir del directorio central
      var inicio = local + 30 + u16(v, local + 26) + u16(v, local + 28);
      entradas[nombre] = { metodo: metodo, inicio: inicio, tamano: comprimido };
      p += 46 + largoNombre + largoExtra + largoComentario;
    }
    return entradas;
  }

  function leerEntrada(buf, e) {
    var datos = new Uint8Array(buf, e.inicio, e.tamano);
    if (e.metodo === 0) return Promise.resolve(new TextDecoder().decode(datos));
    if (e.metodo !== 8) return Promise.reject(new Error('Compresión no soportada en el Excel.'));
    var flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(flujo).text();
  }

  function desescapar(s) {
    return s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, function (_, e) {
      var mapa = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
      if (mapa[e.toLowerCase()]) return mapa[e.toLowerCase()];
      return String.fromCharCode(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    });
  }

  /** Texto de un <si> o <is>: une los <t> (texto enriquecido incluido). */
  function textoDe(xml) {
    var partes = [], re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, m;
    while ((m = re.exec(xml))) partes.push(desescapar(m[1]));
    return partes.join('');
  }

  function indiceColumna(letras) {
    var n = 0;
    for (var i = 0; i < letras.length; i++) n = n * 26 + (letras.charCodeAt(i) - 64);
    return n - 1;
  }

  /** Filas de la hoja: arreglos con el valor de cada celda (texto o número) en su columna. */
  function filasDeHoja(xml, compartidos) {
    var filas = [];
    var reFila = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g, mf;
    while ((mf = reFila.exec(xml))) {
      var fila = [];
      var reCelda = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, mc;
      while ((mc = reCelda.exec(mf[1] || ''))) {
        var attrs = mc[1], cuerpo = mc[2] || '';
        var ref = (attrs.match(/\br="([A-Z]+)\d+"/) || [])[1];
        var tipo = (attrs.match(/\bt="(\w+)"/) || [])[1] || '';
        var v = (cuerpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        var valor = '';
        if (tipo === 's') valor = compartidos[+v] || '';
        else if (tipo === 'inlineStr') valor = textoDe(cuerpo);
        else if (tipo === 'str' || tipo === 'e') valor = v != null ? desescapar(v) : '';
        else if (tipo === 'b') valor = v === '1';
        else if (v != null && v !== '') valor = Number(v);
        fila[ref ? indiceColumna(ref) : fila.length] = valor;
      }
      for (var i = 0; i < fila.length; i++) if (fila[i] === undefined) fila[i] = '';
      filas.push(fila);
    }
    return filas;
  }

  /**
   * @param {ArrayBuffer} buf contenido del .xlsx
   * @return {Promise<Array<Array<string|number>>>} filas de la primera hoja
   */
  function leerXlsx(buf) {
    var entradas;
    try { entradas = entradasZip(buf); } catch (e) { return Promise.reject(e); }
    var hojas = Object.keys(entradas).filter(function (n) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(n); })
      .sort(function (a, b) { return +a.match(/(\d+)\.xml$/)[1] - +b.match(/(\d+)\.xml$/)[1]; });
    if (!hojas.length) return Promise.reject(new Error('El Excel no tiene hojas.'));
    var ss = entradas['xl/sharedStrings.xml'];
    return Promise.all([ss ? leerEntrada(buf, ss) : Promise.resolve(''), leerEntrada(buf, entradas[hojas[0]])])
      .then(function (r) {
        var compartidos = [], re = /<si>([\s\S]*?)<\/si>/g, m;
        while ((m = re.exec(r[0]))) compartidos.push(textoDe(m[1]));
        return filasDeHoja(r[1], compartidos);
      });
  }

  /** Número de serie de fecha de Excel -> "AAAA-MM-DD" (sistema 1900). */
  function fechaExcel(serie) {
    var d = new Date(Date.UTC(1899, 11, 30) + Math.round(serie) * 86400000);
    return d.toISOString().slice(0, 10);
  }

  var api = { leerXlsx: leerXlsx, fechaExcel: fechaExcel };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.Presupuesto = root.Presupuesto || {};
    for (var k in api) root.Presupuesto[k] = api[k];
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
