/**
 * "Transacciones del mes" de la cuenta (consulta de Banca en Línea), anonimizado, con el formato de los
 * fragmentos de pdf.js ({pagina, str, x, y, ancho}). Cada página repite el encabezado y el saldo.
 */
const items = [];
const fila = (pagina, y, celdas) => celdas.forEach(([x, str]) => items.push({ pagina, y, x, str, ancho: str.length * 4 }));
const encabezado = (p) => {
  fila(p, 668, [[43, 'Transacciones del mes']]);
  fila(p, 645, [[43, 'PERSONA DE PRUEBA']]);
  fila(p, 630, [[43, 'Cuenta:'], [146, 'CR00000000000000001234']]);
  fila(p, 615, [[43, 'Moneda:'], [146, 'CRC']]);
  fila(p, 601, [[43, 'Fecha de generación:'], [146, '20/10/2026 10:00:00']]);
  fila(p, 564, [[324, 'Fecha desde:'], [381, '01/10/2026'], [444, 'Fecha hasta:'], [499, '20/10/2026']]);
  fila(p, 542, [[43, 'Moneda'], [179, 'Saldo en libros*'], [327, 'Retenidos y diferidos'], [503, 'Saldo disponible']]);
  fila(p, 527, [[43, 'CRC'], [199, '635550.00'], [393, '0.00'], [526, '635550.00']]);
  fila(p, 498, [[36, 'Fecha'], [89, 'Referencia'], [141, 'Codigó'], [179, 'Descripción'], [355, 'Debito'], [445, 'Créditos'], [544, 'Balance']]);
};
const linea = (p, y, fecha, ref, cod, desc, deb, cred, bal) =>
  fila(p, y, [[36, fecha], [89, ref], [141, cod], [179, desc], [341, deb], [440, cred], [524, bal]]);

encabezado(1);
linea(1, 483, '01/10/2026', '406000001', 'TF', 'TEF A : 900000001', '50,000.00', '0.00', '950,000.00');
linea(1, 468, '02/10/2026', '966000002', 'TF', 'SINPE MOVIL Huevos_A', '3,750.00', '0.00', '946,250.00');
linea(1, 454, '03/10/2026', '666000003', 'MD', 'DTR:ARI-DEBITO_EN_TI', '36,000.00', '0.00', '910,250.00');
linea(1, 439, '08/10/2026', '966000004', 'TF', 'SINPE_Móvil_Pizza_Prue', '0.00', '7,400.00', '917,650.00');
linea(1, 424, '10/10/2026', '960000005', 'MC', 'CD SINPE EMPRESA PATR', '0.00', '900,000.00', '1,817,650.00');
encabezado(2);
linea(2, 483, '16/10/2026', '70099', 'PT', 'PAGO 5400-00**-****-222', '1,000,000.00', '0.00', '817,650.00');
linea(2, 468, '18/10/2026', '301000007', 'MC', 'DTR SINPE PERSONA_DE', '0.00', '200,000.00', '1,017,650.00');
linea(2, 454, '20/10/2026', '406000008', 'TF', 'TEF A : 900000002', '382,100.00', '0.00', '635,550.00');
encabezado(3);
fila(3, 465, [[65, 'Resumen de estado de cuenta']]);
fila(3, 318, [[36, 'Totales'], [290, '6'], [360, '1471850.00'], [454, '3'], [517, '1107400.00']]);

module.exports = items;
